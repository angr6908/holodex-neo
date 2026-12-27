// A live stream's chat, for its danmaku. YouTube's chat frame beside the video can't be read from
// this page, so the server follows the chat (server/live-chat.ts) and the browser asks it what
// came in each tick: a fixed stretch of the clock, the same for everyone, so all watching a stream
// ask for the same addresses and the CDN answers all but the first.

import type { ChatReplayMode, DanmakuMessage } from "@/lib/chat-replay";

// How often the browser asks, and so how often the server asks YouTube for each stream with
// danmaku on, however many watch it: every second, about as often as YouTube's own chat frame
// (68 times a minute in an 11k-viewer chat, each time its push channel says there's more). A
// message waits up to a tick to be fetched.
export const LIVE_CHAT_TICK_MS = 1000;
// One that comes more than this after it was sent (held up: a slow poll, a stall) is left out:
// flown, it would crowd those on time. Messages come a median 2.2-2.3s after they were sent,
// without a stall 1% after 3.6s.
export const LIVE_LATE_MS = 5000;
// A chat that ended or has none is asked about again after this (as long as the server keeps it).
const END_RETRY_MS = 30_000;

export type LiveChatTick = {
  // When YouTube answered the server's poll (ms since 1970, by the server's clock).
  at: number;
  // In time order. A message's `time` is when it was sent, in ms before `at`. Those of the last
  // two polls: an answer missed, or one from another server, loses none (the repeats are dropped
  // by id).
  messages: DanmakuMessage[];
  // Messages deleted by the chat's moderators lately.
  deleted?: string[];
  // The chat ended, or there's none to read (turned off, not live, members only).
  end?: "ended" | "unavailable";
};

// The answers' format, in their address, as the replay windows' (lib/chat-replay.ts); the route
// answers only this one. 3: ticks of 1s, not 2s.
export const LIVE_CHAT_FORMAT = 3;

function liveChatUrl(
  videoId: string,
  channelId: string,
  tick: number,
  mode: ChatReplayMode,
) {
  const q = new URLSearchParams({
    v: videoId,
    c: channelId,
    t: String(tick),
    m: mode,
    f: String(LIVE_CHAT_FORMAT),
  });
  return `/api/live-chat?${q}`;
}

// The server's clock less this page's (performance.now()). An answer read from YouTube for this
// request says what it is, less the trip; one the CDN kept is older, so it says nothing. Until one
// says, and when every answer comes from the CDN (a busy stream), the device's own clock.
const offsets: number[] = [];
const serverOffset = () => (offsets.length ? Math.max(...offsets) : performance.timeOrigin);
function noteServerTime(at: number) {
  offsets.push(at - performance.now());
  if (offsets.length > 8) offsets.shift();
}
const currentTick = () =>
  Math.floor((performance.now() + serverOffset()) / LIVE_CHAT_TICK_MS);

// A tick the server's clock isn't near: this page's clock is off, and now set by the answer.
class ClockError extends Error {}

// Ticks loaded or loading, so the watch page's early request (prefetchLiveChat) is the danmaku's.
const ticks = new Map<string, Promise<LiveChatTick>>();
const KEPT_TICKS = 4;
const tickKey = (videoId: string, mode: ChatReplayMode, tick: number) =>
  `${videoId}:${mode}:${tick}`;

function loadTick(videoId: string, channelId: string, tick: number, mode: ChatReplayMode) {
  const key = tickKey(videoId, mode, tick);
  const kept = ticks.get(key);
  if (kept) return kept;
  const loading = fetch(liveChatUrl(videoId, channelId, tick, mode)).then(async (r) => {
    const data = await r.json().catch(() => null);
    if (typeof data?.at === "number" && r.headers.get("x-vercel-cache") !== "HIT")
      noteServerTime(data.at);
    if (r.status === 400 && typeof data?.at === "number") throw new ClockError();
    if (!r.ok || !data) throw new Error(`live chat ${r.status}`);
    return data as LiveChatTick;
  });
  // A failed tick isn't kept: the next is asked for anyway.
  loading.catch(() => {
    if (ticks.get(key) === loading) ticks.delete(key);
  });
  ticks.set(key, loading);
  if (ticks.size > KEPT_TICKS) ticks.delete(ticks.keys().next().value!);
  return loading;
}

// Asks for the tick the danmaku start with while the player starts, so they fly as the video does.
export function prefetchLiveChat(videoId: string, channelId: string, mode: ChatReplayMode) {
  loadTick(videoId, channelId, currentTick(), mode).catch(() => {});
}

// Asks for each tick as it starts, while active and the page is shown, and gives on the messages
// it hasn't given yet with their `time` the moment (performance.now()) each is to fly.
export class LiveChatFeed {
  private timer = 0;
  private active = false;
  private asking = false;
  private done = false;
  private failures = 0;
  // The chat said it ended or has none: asked again only after END_RETRY_MS, in case it wasn't so.
  private ended = false;
  private asked = -1;
  // The tick whose answer was last taken, so one after a gap is known.
  private taken = -1;
  // Messages given (id, when sent by the server's clock): each comes in two answers.
  private seen = new Map<string, number>();
  private onVisibility = () => this.poke();

  constructor(
    private videoId: string,
    private channelId: string,
    private mode: ChatReplayMode,
    private give: (messages: DanmakuMessage[], deleted: string[]) => void,
  ) {
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  setActive(active: boolean) {
    this.active = active;
    if (active) this.poke();
    else {
      clearTimeout(this.timer);
      this.timer = 0;
    }
  }

  destroy() {
    this.done = true;
    clearTimeout(this.timer);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  private poke() {
    if (this.active && !this.done && !this.timer && !this.asking && !document.hidden) this.ask();
  }

  private async ask() {
    this.timer = 0;
    const tick = currentTick();
    // Woken again within a tick (a pause, a tab switch): its answer was given.
    if (tick === this.asked) return this.later();
    const first = this.asked < 0;
    this.asked = tick;
    this.asking = true;
    let clockOff = false;
    try {
      // The one the watch page asked for while the player started, if this tick is past it.
      const early = first ? ticks.get(tickKey(this.videoId, this.mode, tick - 1)) : undefined;
      if (early) this.take(await early.catch(() => null), tick - 1);
      if (this.done) return;
      const data = await loadTick(this.videoId, this.channelId, tick, this.mode);
      this.failures = 0;
      // Nothing to ask for soon: the page sees the stream end with the video's status, and the
      // server keeps that answer as long.
      this.ended = !!data.end;
      this.take(data, tick);
    } catch (e) {
      if (e instanceof ClockError) {
        clockOff = true;
        this.asked = -1;
      } else this.failures++;
    } finally {
      this.asking = false;
    }
    this.later(clockOff);
  }

  private later(now = false) {
    if (!this.active || this.done || document.hidden) return;
    // At the next tick's start (a little after, so it has started on the server too), or after a
    // failure later each time, up to a minute.
    const wait = now
      ? 0
      : this.ended
        ? END_RETRY_MS
        : this.failures
          ? Math.min(60_000, LIVE_CHAT_TICK_MS * 2 ** this.failures)
          : LIVE_CHAT_TICK_MS -
            ((performance.now() + serverOffset()) % LIVE_CHAT_TICK_MS) +
            50;
    this.timer = window.setTimeout(() => this.ask(), wait);
  }

  // An answer's new messages fly as it comes, as far apart as they were sent (squeezed into a tick,
  // so they're done by the next answer): as the chat beside the video shows them, which spreads
  // each batch too (docs/performance.md). Held to fly when 95% had come, they were 0.4-0.5s behind.
  private take(data: LiveChatTick | null, tick: number) {
    if (!data || this.done || data.end) return;
    // The first answer, or the first after a pause or a failure, holds seconds of messages the chat
    // beside the video showed already: only its newest tick's worth flies, not all at once.
    const following = this.taken === tick - 1;
    this.taken = tick;
    const now = performance.now();
    const serverNow = now + serverOffset();
    const fresh: DanmakuMessage[] = [];
    for (const m of data.messages) {
      if (this.seen.has(m.id)) continue;
      const sent = data.at + m.time;
      this.seen.set(m.id, sent);
      if (serverNow - sent <= LIVE_LATE_MS) fresh.push(m);
    }
    if (this.seen.size > 600)
      for (const [id, sent] of this.seen) if (sent < data.at - 30_000) this.seen.delete(id);
    const newest = fresh.at(-1)?.time ?? 0;
    const batch = following ? fresh : fresh.filter((m) => m.time >= newest - LIVE_CHAT_TICK_MS);
    const first = batch[0]?.time ?? 0;
    const squeeze = newest - first > LIVE_CHAT_TICK_MS ? LIVE_CHAT_TICK_MS / (newest - first) : 1;
    const flying = batch.map((m) => ({ ...m, time: now + (m.time - first) * squeeze }));
    if (flying.length || data.deleted?.length) this.give(flying, data.deleted ?? []);
  }
}
