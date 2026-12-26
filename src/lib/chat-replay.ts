// A past stream's chat, replayed with the video. The server reads it from YouTube (see
// server/chat-replay.ts) in windows of the video's time, which the browser loads as playback
// reaches them; without the Holodex+ extension, which YouTube's own replay frame needed here.

// Each window is a fixed stretch of the video, so everyone watching asks for the same ones and a
// cache between can answer them. YouTube sends about 10s of chat at a time, so a window is usually
// one request to it.
export const CHAT_REPLAY_WINDOW_S = 10;
// The latest time a window may start at: past the longest archive (YouTube keeps up to 12h of a
// stream), so any other request is refused before it reaches YouTube.
export const CHAT_REPLAY_MAX_S = 48 * 3600;
// The latest messages the chat panel shows: enough to scroll back a while, few enough to draw
// each time it moves.
export const CHAT_REPLAY_SHOWN = 150;

// A message's text, piece by piece: plain text (standard emoji included), or a channel's own emoji
// as an image.
export type ReplayRun = string | { emoji: string; alt: string };

export type ReplayMessage = {
  id: string;
  // When it was sent, in ms of the video.
  time: number;
  author: string;
  photo?: string;
  owner?: true;
  moderator?: true;
  verified?: true;
  // A member's badge (an image), and what YouTube says of it ("Member (1 year)").
  member?: { badge: string; label: string };
  runs: ReplayRun[];
  kind?: "superchat" | "sticker" | "membership" | "gift";
  // A Super Chat's or sticker's price.
  amount?: string;
  // A sticker's image.
  sticker?: string;
  // What a membership or gift says above its message ("New member", "Sent 5 memberships").
  header?: string;
  // A Super Chat's colors as YouTube sends them.
  colors?: { header: string; headerText: string; body: string; bodyText: string };
};

// What the danmaku draw of a message (a past stream's, or a live one's as the server sends it).
export type DanmakuMessage = Pick<
  ReplayMessage,
  "id" | "time" | "runs" | "owner" | "kind" | "amount"
> & {
  // The pill's color (YouTube's header color): the text on it is always white.
  colors?: Pick<NonNullable<ReplayMessage["colors"]>, "header">;
};

export type ReplayWindow = {
  messages: ReplayMessage[];
  // Whether the chat goes on past this window.
  more: boolean;
  // The video has no chat replay to read (turned off, members only, not processed yet).
  unavailable?: boolean;
};

// The windows' format, in their address: browsers keep a window a day and the CDN a week, so a
// change to what the server sends (or a fix to how it reads YouTube) takes a new number, or the old
// windows would still be served.
const FORMAT = 3;

// YouTube's two replays (see the server): top chat, its default, or every message.
export type ChatReplayMode = "top" | "live";

export function chatReplayUrl(
  videoId: string,
  channelId: string,
  index: number,
  mode: ChatReplayMode,
) {
  const q = new URLSearchParams({
    v: videoId,
    c: channelId,
    t: String(index * CHAT_REPLAY_WINDOW_S),
    m: mode,
    f: String(FORMAT),
  });
  return `/api/chat-replay?${q}`;
}

// Windows loaded or loading, shared by the chat panel and the danmaku so they ask once. Few are
// kept in memory: a seek back further finds the rest in the browser's cache (a day, see the route).
const windows = new Map<string, Promise<ReplayWindow>>();
const KEPT_WINDOWS = 16;

export function loadChatReplayWindow(
  videoId: string,
  channelId: string,
  index: number,
  mode: ChatReplayMode,
): Promise<ReplayWindow> {
  const key = `${videoId}:${mode}:${index}`;
  const kept = windows.get(key);
  if (kept) return kept;
  const loading = fetch(chatReplayUrl(videoId, channelId, index, mode)).then((r) => {
    if (!r.ok) throw new Error(`chat replay ${r.status}`);
    return r.json() as Promise<ReplayWindow>;
  });
  // A failed window is asked for again the next time it is wanted.
  loading.catch(() => {
    if (windows.get(key) === loading) windows.delete(key);
  });
  windows.set(key, loading);
  if (windows.size > KEPT_WINDOWS) windows.delete(windows.keys().next().value!);
  return loading;
}

// An author's photo: YouTube's 32px, and the same address at 64px for sharper screens.
export const photoSrcSet = (url: string) => `${url} 1x, ${url.replace("=s32-", "=s64-")} 2x`;

export type PreloadedImages = Map<string, HTMLImageElement>;

// Images waiting to be fetched, soonest message first, and how many are being fetched: 48 at a
// time, so a window's hundred come in the order they're needed. YouTube's image servers took 192
// at once without refusing one, and past 48 each came no sooner (docs/performance.md).
const queued: HTMLImageElement[] = [];
const sources = new WeakMap<HTMLImageElement, { src: string; srcset?: string }>();
const MAX_FETCHING = 48;
let fetching = 0;

function fetchQueued() {
  while (fetching < MAX_FETCHING && queued.length) {
    const img = queued.shift()!;
    const source = sources.get(img);
    // Let go before its turn: its message showed, or the video moved on.
    if (!source) continue;
    sources.delete(img);
    fetching++;
    const done = () => {
      fetching--;
      fetchQueued();
    };
    img.onload = done;
    img.onerror = done;
    // The same srcset as the message's image, so the browser picks the same file for both.
    if (source.srcset) img.srcset = source.srcset;
    img.src = source.src;
  }
}

// Fetches the images of messages still to come (a window loads 10-20s before playback gets to
// it), so each message shows with its images rather than before them. Returns them, to be passed
// in the next time: those still to come are held (held, the browser gives them to the message at
// once; let go, it may fetch them again), the rest let go, as their messages now hold them. So
// what's held is about one window's, however long the chat.
export function preloadMessageImages(
  held: PreloadedImages,
  messages: Array<
    Pick<ReplayMessage, "runs"> & Partial<Pick<ReplayMessage, "photo" | "member" | "sticker">>
  >,
  // Photos, badges and stickers too (the chat panel's); else the emoji only (all the danmaku draw).
  everything: boolean,
): PreloadedImages {
  const next: PreloadedImages = new Map();
  const add = (src: string, srcset?: string) => {
    const key = srcset ?? src;
    if (next.has(key)) return;
    let img = held.get(key);
    if (!img) {
      img = new Image();
      sources.set(img, { src, srcset });
      queued.push(img);
    }
    next.set(key, img);
  };
  for (const m of messages) {
    if (everything) {
      if (m.photo) add(m.photo, photoSrcSet(m.photo));
      if (m.member) add(m.member.badge);
      if (m.sticker) add(m.sticker);
    }
    for (const run of m.runs) if (typeof run !== "string") add(run.emoji);
  }
  for (const [key, img] of held) if (!next.has(key)) sources.delete(img);
  fetchQueued();
  return next;
}

// Fetches the windows the chat opens with at `time` (s), to be there when it asks: the playing
// one and the one before, whose messages it shows first.
export function prefetchChatReplay(
  videoId: string,
  channelId: string,
  time: number,
  mode: ChatReplayMode,
) {
  const index = Math.floor(time / CHAT_REPLAY_WINDOW_S);
  for (const i of [index, index - 1])
    if (i >= 0) loadChatReplayWindow(videoId, channelId, i, mode).catch(() => {});
}

// The index of the first message sent after `ms` (messages are in time order).
export function messagesUntil(messages: Array<{ time: number }>, ms: number) {
  let lo = 0;
  let hi = messages.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (messages[mid].time <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
