import {
  CHAT_REPLAY_WINDOW_S,
  type ChatReplayMode,
  type ReplayMessage,
  type ReplayRun,
  type ReplayWindow,
} from "@/lib/chat-replay";
import { INNERTUBE_KEY, YT_CLIENT } from "@/lib/server/live-viewers";
import { processCache } from "@/lib/server/process-cache";

// A past stream's chat replay, read from YouTube's InnerTube (the endpoint its replay frame polls)
// a window of the video at a time, and sent on with only what the chat panel and danmaku draw: a
// window's YouTube response is 70-100KB, the messages in it 5-15KB.

const WINDOW_MS = CHAT_REPLAY_WINDOW_S * 1000;
// YouTube's chunks are 2-10s, shorter in a busy chat (a window during a Super Chat reading took 5):
// a window that needs more requests than this keeps what they brought.
const MAX_REQUESTS = 8;
// YouTube's two replays: "Top chat replay", its default, leaves out some messages (likely spam);
// "Live chat replay" has every one. The same requests either way, up to 2.6x the messages.
export const CHAT_TYPE: Record<ChatReplayMode, number> = { top: 4, live: 1 };

// ===================== Continuations (protobuf, base64) =====================
// Where to read from: the video, its channel and a time. Built here rather than read from the
// watch page (400KB) for each video. A live chat's are built the same way (server/live-chat.ts).

function varint(n: bigint): number[] {
  const out: number[] = [];
  while (n > 0x7fn) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return out;
}
const tag = (field: number, type: number) => varint((BigInt(field) << 3n) | BigInt(type));
export const num = (field: number, n: number | bigint) => [...tag(field, 0), ...varint(BigInt(n))];
export const bytes = (field: number, body: number[] | string) => {
  const b = typeof body === "string" ? [...Buffer.from(body)] : body;
  return [...tag(field, 2), ...varint(BigInt(b.length)), ...b];
};
export const base64 = (b: number[]) => Buffer.from(b).toString("base64");

// The token is read as URL-safe base64: one with a "+" or "/" (which the time's bytes can make) is
// refused. The video's and channel's part never has either (its ids' characters can't make them).
function replayContinuation(
  videoId: string,
  channelId: string,
  startMs: number,
  mode: ChatReplayMode,
) {
  const target = base64([
    ...bytes(1, bytes(5, [...bytes(1, channelId), ...bytes(2, videoId)])),
    ...bytes(3, bytes(48687757, bytes(1, videoId))),
    ...num(4, 1),
  ]);
  const token = base64(
    bytes(156074452, [
      ...bytes(3, target),
      ...num(5, BigInt(startMs) * 1000n),
      ...num(8, 0),
      ...num(9, 3),
      ...bytes(14, [...num(1, CHAT_TYPE[mode]), ...num(3, 1)]),
      ...num(15, 0),
    ]),
  );
  return token.replace(/\+/g, "-").replace(/\//g, "_");
}

// The time (ms) a continuation YouTube sent reads from: field 5, in µs, of its one message.
function continuationStartMs(token: string): number | null {
  try {
    const b = Buffer.from(decodeURIComponent(token), "base64");
    let i = 0;
    const read = () => {
      let n = 0n;
      let shift = 0n;
      for (;;) {
        const c = b[i++];
        if (c === undefined) throw new Error("truncated");
        n |= BigInt(c & 0x7f) << shift;
        if (!(c & 0x80)) return n;
        shift += 7n;
      }
    };
    read(); // the outer message's tag
    const end = Number(read()) + i;
    while (i < end) {
      const key = read();
      const field = Number(key >> 3n);
      const type = Number(key & 7n);
      if (type === 0) {
        const value = read();
        if (field === 5) return Number(value / 1000n);
      } else if (type === 2) {
        // Read first: `i += read()` would add to `i` as it was before the length was read.
        const length = Number(read());
        i += length;
      } else if (type === 5) {
        i += 4;
      } else if (type === 1) {
        i += 8;
      } else {
        return null;
      }
    }
  } catch {}
  return null;
}

// ============================ Messages ============================

const textOf = (t: any): string =>
  t?.simpleText ?? (t?.runs ?? []).map((r: any) => r.text ?? r.emoji?.emojiId ?? "").join("");

const lastThumb = (image: any): string | undefined => {
  const thumbs = image?.thumbnails ?? [];
  return thumbs[thumbs.length - 1]?.url;
};

function runsOf(text: any): ReplayRun[] {
  if (!text) return [];
  if (text.simpleText != null) return [text.simpleText];
  const out: ReplayRun[] = [];
  const pushText = (s: string) => {
    if (typeof out[out.length - 1] === "string") out[out.length - 1] += s;
    else out.push(s);
  };
  for (const run of text.runs ?? []) {
    if (run.text != null) pushText(run.text);
    else if (run.emoji) {
      const e = run.emoji;
      // A standard emoji's id is the character itself; a channel's own is an image.
      if (!e.isCustomEmoji && e.emojiId) pushText(e.emojiId);
      else {
        const url = lastThumb(e.image);
        if (url) out.push({ emoji: url, alt: e.shortcuts?.[0] ?? "" });
      }
    }
  }
  return out;
}

// YouTube's colors are ARGB numbers.
function cssColor(n: unknown) {
  if (typeof n !== "number") return "";
  const alpha = (((n >>> 24) & 255) / 255).toFixed(3);
  return `rgba(${(n >>> 16) & 255},${(n >>> 8) & 255},${n & 255},${alpha})`;
}

function authorOf(r: any) {
  const out: Pick<
    ReplayMessage,
    "author" | "photo" | "owner" | "moderator" | "verified" | "member"
  > = { author: textOf(r.authorName), photo: r.authorPhoto?.thumbnails?.[0]?.url };
  for (const { liveChatAuthorBadgeRenderer: badge } of r.authorBadges ?? []) {
    const icon = badge?.icon?.iconType;
    if (icon === "OWNER") out.owner = true;
    else if (icon === "MODERATOR") out.moderator = true;
    else if (icon === "VERIFIED") out.verified = true;
    else if (badge?.customThumbnail) {
      const url = lastThumb(badge.customThumbnail);
      if (url) out.member = { badge: url, label: badge.tooltip ?? "" };
    }
  }
  return out;
}

export function messageOf(item: any, time: number): ReplayMessage | null {
  const [kind, r] = (Object.entries(item ?? {})[0] ?? []) as [string, any];
  if (!r?.id) return null;
  const base = { id: r.id as string, time };
  switch (kind) {
    case "liveChatTextMessageRenderer":
      return { ...base, ...authorOf(r), runs: runsOf(r.message) };
    case "liveChatPaidMessageRenderer":
      return {
        ...base,
        ...authorOf(r),
        runs: runsOf(r.message),
        kind: "superchat",
        amount: textOf(r.purchaseAmountText),
        colors: {
          header: cssColor(r.headerBackgroundColor),
          headerText: cssColor(r.headerTextColor),
          body: cssColor(r.bodyBackgroundColor),
          bodyText: cssColor(r.bodyTextColor),
        },
      };
    case "liveChatPaidStickerRenderer":
      return {
        ...base,
        ...authorOf(r),
        runs: [],
        kind: "sticker",
        amount: textOf(r.purchaseAmountText),
        sticker: lastThumb(r.sticker),
        colors: {
          header: cssColor(r.backgroundColor),
          headerText: cssColor(r.authorNameTextColor ?? r.moneyChipTextColor),
          body: cssColor(r.backgroundColor),
          bodyText: cssColor(r.moneyChipTextColor),
        },
      };
    case "liveChatMembershipItemRenderer": {
      // A milestone has its months above and the member's message; a new member, only a welcome.
      const primary = textOf(r.headerPrimaryText);
      const sub = textOf(r.headerSubtext);
      return {
        ...base,
        ...authorOf(r),
        kind: "membership",
        header: primary || sub,
        runs: primary ? runsOf(r.message) : [],
      };
    }
    case "liveChatSponsorshipsGiftPurchaseAnnouncementRenderer": {
      const h = r.header?.liveChatSponsorshipsHeaderRenderer ?? {};
      return { ...base, ...authorOf(h), kind: "gift", header: textOf(h.primaryText), runs: [] };
    }
    // Left out: each gifted membership's "received a gift membership" line, after the gift's
    // own (above), says it again for every member it went to.
    default:
      return null;
  }
}

// ============================ Requests ============================

// A refusal (403 or 429: YouTube limiting this server) stops every request for a while rather than
// keep it refusing. Its own, not the viewer counts' (live-viewers.ts): YouTube refuses one of its
// endpoints and not the other (from one machine, updated_metadata refused, this one answering).
const PAUSE_MS = 5 * 60_000;
const pausedUntil = processCache<"until", number>("chatReplay.pausedUntil");

async function requestReplay(continuation: string): Promise<any | null> {
  if ((pausedUntil.get("until") ?? 0) > Date.now()) throw new Error("youtube: backing off");
  const r = await fetch(
    `https://www.youtube.com/youtubei/v1/live_chat/get_live_chat_replay?key=${INNERTUBE_KEY}&prettyPrint=false`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://www.youtube.com" },
      body: JSON.stringify({ context: { client: YT_CLIENT }, continuation }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    },
  );
  if (r.status === 403 || r.status === 429) pausedUntil.set("until", Date.now() + PAUSE_MS);
  // YouTube's answer to a video and channel that don't go together, or a video it doesn't have.
  if (r.status === 400 || r.status === 404) return null;
  if (!r.ok) throw new Error(`youtube ${r.status}`);
  return r.json();
}

async function fetchWindow(
  videoId: string,
  channelId: string,
  startMs: number,
  mode: ChatReplayMode,
) {
  const endMs = startMs + WINDOW_MS;
  const messages: ReplayMessage[] = [];
  const deleted = new Set<string>();
  const deletedAuthors = new Set<string>();
  const authorOfId = new Map<string, string>();
  let continuation = replayContinuation(videoId, channelId, startMs, mode);
  let from = startMs;
  let more = true;
  for (let request = 0; request < MAX_REQUESTS; request++) {
    const data = await requestReplay(continuation);
    const chat = data?.continuationContents?.liveChatContinuation;
    // In place of a chat: "Chat is disabled for this live stream", or nothing at all.
    if (!chat) {
      if (request === 0) return { messages: [], more: false, unavailable: true } as ReplayWindow;
      break;
    }
    for (const action of chat.actions ?? []) {
      const replay = action.replayChatItemAction;
      const time = Number(replay?.videoOffsetTimeMsec);
      if (!replay || !Number.isFinite(time) || time < startMs || time >= endMs) continue;
      for (const inner of replay.actions ?? []) {
        if (inner.markChatItemAsDeletedAction)
          deleted.add(inner.markChatItemAsDeletedAction.targetItemId);
        else if (inner.removeChatItemAction) deleted.add(inner.removeChatItemAction.targetItemId);
        else if (inner.markChatItemsByAuthorAsDeletedAction)
          deletedAuthors.add(inner.markChatItemsByAuthorAsDeletedAction.externalChannelId);
        else if (inner.addChatItemAction) {
          const item = inner.addChatItemAction.item;
          const message = messageOf(item, time);
          if (!message) continue;
          messages.push(message);
          const r: any = Object.values(item)[0];
          if (r?.authorExternalChannelId) authorOfId.set(message.id, r.authorExternalChannelId);
        }
      }
    }
    const next = chat.continuations?.find((c: any) => c.liveChatReplayContinuationData)
      ?.liveChatReplayContinuationData?.continuation;
    // No next chunk: the chat ends here.
    if (!next) {
      more = false;
      break;
    }
    const nextFrom = continuationStartMs(next);
    if (nextFrom == null || nextFrom >= endMs || nextFrom <= from) break;
    from = nextFrom;
    continuation = next;
  }
  const kept =
    deleted.size || deletedAuthors.size
      ? messages.filter(
          (m) => !deleted.has(m.id) && !deletedAuthors.has(authorOfId.get(m.id) ?? ""),
        )
      : messages;
  kept.sort((a, b) => a.time - b.time);
  return { messages: kept, more } satisfies ReplayWindow;
}

// What the server read lately, so concurrent and repeated requests (two tabs, a CDN miss in each
// region) ask YouTube once. A chat replay doesn't change; one not there yet may come soon (YouTube
// processes it after the stream), so that answer is kept briefly.
const KEPT_MS = 60 * 60_000;
const KEPT_UNAVAILABLE_MS = 5 * 60_000;
const KEPT_WINDOWS = 300;
const kept = processCache<string, { at: number; data: ReplayWindow }>("chatReplay.windows");
const inflight = processCache<string, Promise<ReplayWindow>>("chatReplay.inflight");

export function getChatReplayWindow(
  videoId: string,
  channelId: string,
  startS: number,
  mode: ChatReplayMode,
): Promise<ReplayWindow> {
  const key = `${videoId}:${channelId}:${startS}:${mode}`;
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < (hit.data.unavailable ? KEPT_UNAVAILABLE_MS : KEPT_MS))
    return Promise.resolve(hit.data);
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = fetchWindow(videoId, channelId, startS * 1000, mode)
    .then((data) => {
      kept.delete(key);
      kept.set(key, { at: Date.now(), data });
      if (kept.size > KEPT_WINDOWS) kept.delete(kept.keys().next().value!);
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
