import type { Ref } from "react";
import { type DanmakuMessage, messagesUntil } from "@/lib/chat-replay";

// What a past stream's danmaku (ArchiveDanmaku) and a live one's (LiveDanmaku) share: the lanes,
// the flying and the merging of repeats. Each brings its own clock: a past stream's is the video's
// time, a live one's the moment its messages were sent.

// How long a message takes to cross the player: all move at one speed (the player's width in this
// time), so none catches up with the one ahead of it in its lane.
const CROSS_MS = 8000;
// The share of the player's height the lanes fill, from the top: its bottom (captions, controls)
// stays clear.
const AREA = 0.8;
// Space between one message and the next in a lane.
const GAP_PX = 24;
// A message whose turn comes while every lane is full waits for one, in order, up to this long;
// then it's left out, so the danmaku keep time with the video. Left out at once, a burst came as a
// wave: it filled every lane, they emptied together, and what came meanwhile was lost.
export const MAX_WAIT_MS = 2000;
// Messages due within this long of each other are placed together, in one frame: each placing is
// a frame of the page's, and a message up to this late doesn't show.
const BATCH_MS = 100;
// Repeats sent within this long after a message fly with it, as one with their count (×N): a
// burst of one reaction (草, www, an emoji) took a third to half of what flew, pushing out the rest.
const MERGE_MS = 5000;

// What the watch page gives either danmaku. `playing` is the player's own state (paused,
// buffering and ended aren't), so the danmaku stop and go with the video at once; `currentTime`
// is its last report. Goes inside the player's box, over the video.
export type DanmakuProps = {
  video: Record<string, any>;
  currentTime: number;
  playing: boolean;
  enabled?: boolean;
  ref?: Ref<HTMLDivElement | null>;
};

// How far past the right edge a message is placed: it's drawn a frame or two later, and the
// conveyor has moved on meanwhile, so placed at the edge it would appear a few px in.
const ENTRY_PX = 12;
// How far the conveyor goes before it's set back to its start, its messages moved back with it:
// the GPU keeps transforms in float32, which past ~1e6px steps in whole px.
const REBASE_MS = 5 * 60_000;
// A lane whose last message hasn't been measured yet (it was placed in this run) has no room for
// this long, after which the next run measures it.
const UNMEASURED_MS = 50;

// A message on the conveyor: where it starts (px, the conveyor's) and its width once measured.
type Placed = { el: HTMLElement; x: number; w: number | null };

// Messages flying across the player, drawn by script. All move at one speed, so they ride one
// element (the conveyor) that a single animation moves, off the main thread: a message is placed
// on it past the right edge and taken off once it has gone past the left. An animation per
// message cost each one ~5 main-thread frames (placed, started, finished, removed), each of which
// restyled every message flying (Chrome updates each running animation's element in a frame), and
// its width read at once forced a layout: 11.7ms per message at 4x CPU, now 2–4ms
// (docs/performance.md).
class Lanes {
  private conveyor: HTMLElement;
  private anim: Animation | null = null;
  // Px per ms: the box's width in CROSS_MS.
  private speed = 0;
  // In the order placed, and so (at one speed) leaving in that order.
  private placed: Placed[] = [];
  private unmeasured: Placed[] = [];
  // Each lane's last message.
  private lanes: Array<Placed | undefined> = [];
  // Whether this run has taken off those gone.
  private swept = false;
  private playing = false;
  // The box's size and what follows from it, measured when it changes, not for each message.
  private width = 0;
  private font = 0;
  private laneHeight = 0;
  private laneCount = 0;
  private resize = new ResizeObserver(() => this.measure());

  constructor(private box: HTMLElement) {
    this.conveyor = document.createElement("div");
    this.conveyor.className = "danmaku-conveyor";
    box.append(this.conveyor);
    this.measure();
    this.resize.observe(box);
  }

  private measure() {
    const height = this.box.clientHeight;
    const width = this.box.clientWidth;
    // The text scales with the player, from a phone's to a full screen's.
    this.font = Math.round(Math.min(30, Math.max(14, height / 22)));
    this.laneHeight = Math.round(this.font * 1.4);
    this.laneCount = height ? Math.max(1, Math.floor((height * AREA) / this.laneHeight)) : 0;
    if (width !== this.width) {
      this.width = width;
      this.restart();
    }
  }

  // How far (px) the conveyor has moved.
  private offset() {
    return this.anim ? this.speed * Number(this.anim.currentTime ?? 0) : 0;
  }

  // Sets the conveyor back to its start at the box's speed, its messages moved back by as much,
  // so none moves on screen: at first, after REBASE_MS, and when the box's width changes.
  private restart() {
    const offset = this.offset();
    this.anim?.cancel();
    if (offset)
      for (const p of this.placed) {
        p.x -= offset;
        p.el.style.left = `${p.x}px`;
      }
    this.speed = this.width / CROSS_MS;
    const length = 2 * REBASE_MS;
    this.anim = this.conveyor.animate(
      [{ transform: "translateX(0)" }, { transform: `translateX(${-this.speed * length}px)` }],
      { duration: length, easing: "linear", fill: "forwards" },
    );
    if (!this.playing) this.anim.pause();
  }

  // Before placing more: the widths of those placed since the last time, read now that the page
  // has been laid out, so no layout is forced.
  settle() {
    for (const p of this.unmeasured) p.w = p.el.offsetWidth;
    this.unmeasured = [];
    this.swept = false;
    if (this.offset() > this.speed * REBASE_MS) this.restart();
    // Many gone and nothing placed for a while (a quiet chat): taken off without waiting.
    else if (this.placed.length > 60) this.sweep();
  }

  // Takes off those gone past the left edge. Out of sight (the box clips them), they stay until
  // a message is placed, in its frame: taken off apart, each took a frame of its own.
  private sweep() {
    this.swept = true;
    const offset = this.offset();
    let gone = 0;
    while (gone < this.placed.length) {
      const p = this.placed[gone];
      if (p.w == null || p.x + p.w > offset) break;
      p.el.remove();
      gone++;
    }
    if (gone) this.placed.splice(0, gone);
  }

  setPlaying(playing: boolean) {
    if (playing === this.playing) return;
    this.playing = playing;
    if (playing) this.anim?.play();
    else this.anim?.pause();
  }

  clear() {
    for (const p of this.placed) p.el.remove();
    this.placed = [];
    this.unmeasured = [];
    this.lanes = [];
  }

  destroy() {
    this.resize.disconnect();
    this.anim?.cancel();
    this.conveyor.remove();
  }

  // How long (ms) until the lane at `i` has room: its last message fully on screen, and the gap
  // after it.
  private laneFreeIn(i: number) {
    const last = this.lanes[i];
    if (!last || !this.speed) return 0;
    if (last.w == null) return UNMEASURED_MS;
    const toCome = last.x + last.w + GAP_PX - (this.offset() + this.width);
    return Math.max(0, toCome / this.speed);
  }

  // How long until some lane has room.
  freeIn() {
    let soonest = Infinity;
    for (let i = 0; i < this.laneCount && soonest > 0; i++)
      soonest = Math.min(soonest, this.laneFreeIn(i));
    return soonest;
  }

  // Sends a message across (with how many sent it), in the top lane with room; false when none has.
  show(message: DanmakuMessage, count: number) {
    // No box to fly across (hidden): the message is let go.
    if (!this.width || !this.laneCount) return true;
    let lane = 0;
    while (lane < this.laneCount && this.laneFreeIn(lane) > 0) lane++;
    if (lane === this.laneCount) return false;
    if (!this.swept) this.sweep();
    const el = messageElement(message, count);
    const x = this.offset() + this.width + ENTRY_PX;
    el.style.fontSize = `${this.font}px`;
    el.style.top = `${lane * this.laneHeight}px`;
    el.style.left = `${x}px`;
    this.conveyor.append(el);
    const p: Placed = { el, x, w: null };
    this.placed.push(p);
    this.unmeasured.push(p);
    this.lanes[lane] = p;
    return true;
  }
}

function messageElement(message: DanmakuMessage, count: number) {
  const el = document.createElement("div");
  el.className = "danmaku-item";
  if (message.owner) el.classList.add("danmaku-owner");
  if (message.kind === "superchat" && message.colors) {
    el.classList.add("danmaku-paid");
    el.style.setProperty("--danmaku-paid", message.colors.header);
    const amount = document.createElement("b");
    amount.textContent = message.amount ?? "";
    if (message.runs.length) amount.className = "danmaku-amount";
    el.append(amount);
  }
  for (const run of message.runs) {
    if (typeof run === "string") el.append(run);
    else {
      // Fetched and decoded ahead (preloadMessageImages), so it draws with its message.
      const img = document.createElement("img");
      img.src = run.emoji;
      img.alt = run.alt;
      el.append(img);
    }
  }
  if (count > 1) {
    const repeats = document.createElement("span");
    repeats.className = "danmaku-count";
    repeats.textContent = `×${count}`;
    el.append(repeats);
  }
  return el;
}

// Chat messages and Super Chats fly; memberships, gifts and stickers stay in the chat panel.
const flies = (m: DanmakuMessage) =>
  (!m.kind && m.runs.length > 0) || (m.kind === "superchat" && !!m.colors);

const repeatKeys = new WeakMap<DanmakuMessage, string>();
// What repeats of a message share: its words and emoji, whatever the case, width (full or half),
// spacing, punctuation and symbols (メリクリ！ and メリクリ〜♪ are one, unless that's all there is),
// and however many times a character or emoji comes in a row (www and wwww are one). Super Chats
// and the channel owner's messages are never merged.
function repeatKey(m: DanmakuMessage) {
  if (m.kind || m.owner) return undefined;
  let key = repeatKeys.get(m);
  if (key === undefined) {
    const text = m.runs
      .map((r) => (typeof r === "string" ? r : `\uE000${r.alt || r.emoji}\uE001`))
      .join("")
      .normalize("NFKC")
      .toLowerCase();
    const bare = text.replace(/[\p{P}\p{S}\s]/gu, "") || text.replace(/\s+/g, "");
    key = bare.replace(/(\uE000[^\uE001]*\uE001|.)\1+/gu, "$1");
    repeatKeys.set(m, key);
  }
  return key;
}

// The repeats of `m` sent within MERGE_MS after it that haven't flown with another.
function repeatsOf(list: DanmakuMessage[], m: DanmakuMessage, merged: Map<string, number>) {
  const key = repeatKey(m);
  if (key === undefined) return [];
  const repeats: DanmakuMessage[] = [];
  const end = messagesUntil(list, m.time + MERGE_MS);
  for (let i = messagesUntil(list, m.time - 1); i < end; i++) {
    const r = list[i];
    if (r.id === m.id || r.time < m.time || merged.has(r.id) || !flies(r)) continue;
    if (repeatKey(r) === key) repeats.push(r);
  }
  return repeats;
}

// Where the messages' time is now (ms, as their `time`), or null while it stands (paused); and how
// fast it runs against the clock (a past stream's playback rate).
export type FlowClock = { now: () => number | null; rate: () => number };

// Gives each message its turn as the clock reaches its time. Woken by its owner (a player's
// report, new messages) and otherwise only when the next message is due or a lane frees for one
// waiting. Nothing runs while the clock stands or the page is hidden, and no frame loop: the
// flying is all the browser's.
export class DanmakuFlow {
  private lanes: Lanes;
  private list: DanmakuMessage[] = [];
  // The time up to which messages have had their turn, and those waiting for a lane.
  shownUntil: number;
  private waiting: DanmakuMessage[] = [];
  // Repeats merged into a message that flew (by id, with when they were sent), so they don't fly.
  private merged = new Map<string, number>();
  merging = true;
  private timer = 0;
  private frame = 0;
  private onVisibility = () => {
    if (!document.hidden) this.wake();
  };

  constructor(
    box: HTMLElement,
    private clock: FlowClock,
    from: number,
  ) {
    this.lanes = new Lanes(box);
    this.shownUntil = from;
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  // The messages (in time order) from which those due are taken.
  setMessages(list: DanmakuMessage[]) {
    this.list = list;
    this.wake();
  }

  // Leaves out those waiting that are in `ids` (deleted by the chat's moderators).
  drop(ids: Set<string>) {
    this.waiting = this.waiting.filter((m) => !ids.has(m.id));
  }

  setPlaying(playing: boolean) {
    this.lanes.setPlaying(playing);
  }

  // Starts afresh from `from` (a seek): what's flying and waiting goes.
  restart(from: number) {
    this.lanes.clear();
    this.waiting = [];
    this.merged.clear();
    this.shownUntil = from;
  }

  wake() {
    this.schedule(0);
  }

  destroy() {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.lanes.destroy();
  }

  // Runs in `delay` ms, in a frame (requestAnimationFrame), before the browser lays the page out
  // for it: what's placed is laid out with the frame. Placed between frames, it was laid out by the
  // next script to read the page (the chat replay's scrolling, in each scroll event and step of its
  // glide), out of the frame: on a past stream's page, more than the danmaku's own cost.
  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = 0;
    if (delay > 0) this.timer = window.setTimeout(this.toFrame, delay);
    else this.toFrame();
  }

  private toFrame = () => {
    this.timer = 0;
    this.frame ||= requestAnimationFrame(this.onFrame);
  };

  private onFrame = () => {
    this.frame = 0;
    this.run();
  };

  private run() {
    const nowMs = this.clock.now();
    if (nowMs == null || document.hidden) return;
    this.lanes.settle();
    const list = this.list;
    const queue = this.waiting;
    const counted = this.merged;
    const due = messagesUntil(list, nowMs);
    const from = messagesUntil(list, Math.max(this.shownUntil, nowMs - MAX_WAIT_MS));
    for (let i = from; i < due; i++)
      if (flies(list[i]) && !counted.has(list[i].id)) queue.push(list[i]);
    this.shownUntil = Math.max(this.shownUntil, nowMs);
    let k = 0;
    while (k < queue.length && queue[k].time < nowMs - MAX_WAIT_MS) k++;
    for (; k < queue.length; k++) {
      const message = queue[k];
      // Flown already, counted with an earlier one.
      if (counted.has(message.id)) continue;
      const repeats = this.merging ? repeatsOf(list, message, counted) : [];
      if (!this.lanes.show(message, 1 + repeats.length)) break;
      for (const r of repeats) counted.set(r.id, r.time);
    }
    queue.splice(0, k);
    // Repeats still waiting went with the one they repeat.
    if (queue.some((m) => counted.has(m.id)))
      this.waiting = queue.filter((m) => !counted.has(m.id));
    // Repeats too old to come due again are let go (a seek starts afresh).
    if (counted.size > 500)
      for (const [id, sent] of counted) if (sent < nowMs - MAX_WAIT_MS) counted.delete(id);
    const wait = this.waiting.length
      ? this.lanes.freeIn()
      : due < list.length
        ? (list[due].time - nowMs) / this.clock.rate()
        : Infinity;
    if (wait < Infinity) this.schedule(Math.min(1000, Math.max(BATCH_MS, wait)));
  }
}
