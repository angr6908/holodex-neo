import type { ChatReplayMode, DanmakuMessage } from "@/lib/chat-replay";
import { LIVE_CHAT_TICK_MS, LIVE_DELAY_MS, type LiveChatTick } from "@/lib/live-chat";
import { base64, bytes, CHAT_TYPE, messageOf, num } from "@/lib/server/chat-replay";
import { INNERTUBE_KEY, YT_CLIENT } from "@/lib/server/live-viewers";
import { processCache } from "@/lib/server/process-cache";

// A live stream's chat, followed on YouTube's InnerTube (the endpoint its chat frame polls) a tick
// at a time for those watching with danmaku on, and sent on with only what the danmaku draw: a
// busy chat's poll is 20-50KB from YouTube, the messages in it a tenth of that.

// What an answer carries: the messages of the polls this far back (its tick's and the one
// before), so a browser that missed one, or was answered by another server's polls, loses none.
const OVERLAP_MS = 2 * LIVE_CHAT_TICK_MS;
// A tick asked for this soon after the last poll (one a little early, from a clock ahead) is
// answered with it.
const MIN_POLL_MS = LIVE_CHAT_TICK_MS / 2;
// A chat nobody asked for in this long is started afresh rather than followed on.
const STALE_MS = 15_000;
// A chat started afresh starts this far back, so its first answer has what's about to fly.
const BACKFILL_MS = LIVE_DELAY_MS + LIVE_CHAT_TICK_MS;
// An ended chat, or a video with none, is asked about again after this.
const END_KEPT_MS = 30_000;

// ===================== Continuation (protobuf, base64) =====================
// Where to read from: the video, its channel and the time to start at. A chat followed on uses the
// continuation YouTube sends with each answer instead.
function liveContinuation(
  videoId: string,
  channelId: string,
  fromMs: number,
  mode: ChatReplayMode,
) {
  const nowUs = BigInt(Date.now()) * 1000n;
  const fromUs = BigInt(fromMs) * 1000n;
  const type = CHAT_TYPE[mode];
  const target = base64([
    ...bytes(1, [
      ...bytes(3, bytes(1, videoId)),
      ...bytes(5, [...bytes(1, channelId), ...bytes(2, videoId)]),
    ]),
    ...bytes(3, bytes(48687757, bytes(1, videoId))),
    ...num(4, 1),
  ]);
  const token = base64(
    bytes(119693434, [
      ...bytes(3, target),
      ...num(5, nowUs),
      ...num(6, 0),
      ...num(7, 0),
      ...num(8, 1),
      ...bytes(9, [
        ...num(1, 0),
        ...num(2, 0),
        ...num(3, 0),
        ...num(4, 0),
        ...bytes(7, ""),
        ...num(8, 0),
        ...num(11, 3),
        ...num(10, nowUs),
        ...num(15, 0),
      ]),
      // Where the messages start.
      ...num(10, fromUs),
      ...num(11, nowUs - 600_000_000n),
      ...num(13, type),
      ...bytes(16, num(1, type)),
      ...num(17, 0),
      ...bytes(19, num(1, 0)),
      ...num(20, nowUs),
    ]),
  );
  // Read as URL-safe base64, as a replay's (server/chat-replay.ts).
  return token.replace(/\+/g, "-").replace(/\//g, "_");
}

// ============================ Requests ============================

// A refusal (403 or 429) stops every request for a while, as the replay's do; its own pause, as
// YouTube may refuse one endpoint and not another.
const PAUSE_MS = 5 * 60_000;
const pausedUntil = processCache<"until", number>("liveChat.pausedUntil");

async function requestLiveChat(continuation: string): Promise<any | null> {
  if ((pausedUntil.get("until") ?? 0) > Date.now()) throw new Error("youtube: backing off");
  const r = await fetch(
    `https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${INNERTUBE_KEY}&prettyPrint=false`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://www.youtube.com" },
      body: JSON.stringify({ context: { client: YT_CLIENT }, continuation }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (r.status === 403 || r.status === 429) pausedUntil.set("until", Date.now() + PAUSE_MS);
  if (r.status === 400 || r.status === 404) return null;
  if (!r.ok) throw new Error(`youtube ${r.status}`);
  return r.json();
}

// ============================ Following ============================

type Polled = { at: number; message: DanmakuMessage; author?: string };
type Chain = {
  // Where the next poll reads from; none once the chat ended or there's none.
  continuation?: string;
  polledAt: number;
  // What the last polls brought (OVERLAP_MS), and what they deleted.
  recent: Polled[];
  deleted: Array<{ at: number; id: string }>;
  end?: LiveChatTick["end"];
};

// The danmaku's share of a message: what they draw, and only those that fly.
function danmakuMessage(item: any, time: number): DanmakuMessage | null {
  const m = messageOf(item, time);
  if (!m) return null;
  const paid = m.kind === "superchat" ? m.colors : undefined;
  if (!paid && (m.kind || !m.runs.length)) return null;
  return {
    id: m.id,
    time,
    runs: m.runs,
    ...(m.owner ? { owner: true } : {}),
    ...(paid ? { kind: m.kind, amount: m.amount, colors: { header: paid.header } } : {}),
  };
}

async function poll(
  videoId: string,
  channelId: string,
  mode: ChatReplayMode,
  prev: Chain | undefined,
): Promise<Chain> {
  const asked = Date.now();
  const followed = prev?.continuation && asked - prev.polledAt < STALE_MS ? prev : undefined;
  const data = await requestLiveChat(
    followed?.continuation ?? liveContinuation(videoId, channelId, asked - BACKFILL_MS, mode),
  );
  // As of YouTube's answer: the page sets its clock by it (lib/live-chat.ts), and as of the request
  // every danmaku flew as much late as YouTube took to answer (~150ms).
  const now = Date.now();
  const chat = data?.continuationContents?.liveChatContinuation;
  // None to read: chat turned off, not live, members only; or, followed on, a continuation that
  // lapsed, so the next tick starts afresh (and if there's still none, it's none).
  if (!chat)
    return followed
      ? { polledAt: now, recent: followed.recent, deleted: followed.deleted }
      : { polledAt: now, recent: [], deleted: [], end: "unavailable" };
  const since = now - OVERLAP_MS;
  let recent = followed?.recent.filter((p) => p.at >= since) ?? [];
  const deleted = followed?.deleted.filter((d) => d.at >= since) ?? [];
  const gone = new Set<string>();
  const goneAuthors = new Set<string>();
  for (const action of chat.actions ?? []) {
    if (action.addChatItemAction) {
      const item = action.addChatItemAction.item;
      const r: any = item && Object.values(item)[0];
      const sent = Math.round(Number(r?.timestampUsec) / 1000);
      if (!Number.isFinite(sent)) continue;
      const message = danmakuMessage(item, sent);
      if (message) recent.push({ at: now, message, author: r.authorExternalChannelId });
    } else if (action.markChatItemAsDeletedAction)
      gone.add(action.markChatItemAsDeletedAction.targetItemId);
    else if (action.removeChatItemAction) gone.add(action.removeChatItemAction.targetItemId);
    else if (action.markChatItemsByAuthorAsDeletedAction)
      goneAuthors.add(action.markChatItemsByAuthorAsDeletedAction.externalChannelId);
  }
  if (gone.size || goneAuthors.size) {
    for (const p of recent)
      if (p.author && goneAuthors.has(p.author)) gone.add(p.message.id);
    recent = recent.filter((p) => !gone.has(p.message.id));
    for (const id of gone) deleted.push({ at: now, id });
  }
  recent.sort((a, b) => a.message.time - b.message.time);
  const next = chat.continuations?.[0];
  const continuation = next && (Object.values(next)[0] as any)?.continuation;
  return {
    continuation,
    polledAt: now,
    recent,
    deleted,
    ...(continuation ? {} : { end: "ended" as const }),
  };
}

// Each chat's state, the poll under way, and the answers given by tick, so every request for a
// tick (two regions' CDN, a browser asking twice) gets the same answer and YouTube is asked once.
const chains = processCache<string, Chain>("liveChat.chains");
const polls = processCache<string, Promise<Chain>>("liveChat.polls");
const answers = processCache<string, Promise<LiveChatTick>>("liveChat.answers");
const KEPT_CHAINS = 100;
const KEPT_ANSWERS = 300;

function freshChain(videoId: string, channelId: string, mode: ChatReplayMode) {
  const key = `${videoId}:${channelId}:${mode}`;
  const chain = chains.get(key);
  const age = chain ? Date.now() - chain.polledAt : Infinity;
  if (age < (chain?.end ? END_KEPT_MS : MIN_POLL_MS)) return Promise.resolve(chain!);
  const pending = polls.get(key);
  if (pending) return pending;
  const p = poll(videoId, channelId, mode, chain)
    .then((next) => {
      chains.delete(key);
      chains.set(key, next);
      if (chains.size > KEPT_CHAINS) chains.delete(chains.keys().next().value!);
      return next;
    })
    .finally(() => polls.delete(key));
  polls.set(key, p);
  return p;
}

export function getLiveChatTick(
  videoId: string,
  channelId: string,
  tick: number,
  mode: ChatReplayMode,
): Promise<LiveChatTick> {
  const key = `${videoId}:${channelId}:${mode}:${tick}`;
  const kept = answers.get(key);
  if (kept) return kept;
  const p = freshChain(videoId, channelId, mode).then(
    (chain): LiveChatTick => ({
      at: chain.polledAt,
      messages: chain.recent.map((r) => ({ ...r.message, time: r.message.time - chain.polledAt })),
      ...(chain.deleted.length ? { deleted: chain.deleted.map((d) => d.id) } : {}),
      ...(chain.end ? { end: chain.end } : {}),
    }),
  );
  answers.set(key, p);
  p.catch(() => {
    if (answers.get(key) === p) answers.delete(key);
  });
  if (answers.size > KEPT_ANSWERS) answers.delete(answers.keys().next().value!);
  return p;
}
