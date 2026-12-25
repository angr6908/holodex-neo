"use client";

import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import {
  messagesUntil,
  type PreloadedImages,
  preloadMessageImages,
  type ReplayMessage,
} from "@/lib/chat-replay";
import { useAppState } from "@/lib/store";
import { useChatReplay } from "@/lib/use-chat-replay";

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
const MAX_WAIT_MS = 2000;
// A reported time this far from where playback would be is a seek: what's flying and waiting goes.
const SEEK_S = 1.5;
// Between the player's reports (every 500ms) playback runs on at its rate; with none for this long
// it's held where it was rather than run on without the video.
const HELD_AFTER_MS = 2000;
// Playback's rate is measured over at least this long (a reported time can be a few hundred ms
// old) and rounded to the player's steps of 0.25.
const RATE_SPAN_MS = 4000;
// Repeats sent within this long after a message fly with it, as one with their count (×N): a
// burst of one reaction (草, www, an emoji) took a third to half of what flew, pushing out the rest.
const MERGE_MS = 5000;

type Flying = { el: HTMLElement; anim: Animation };

// Messages flying across the player, drawn by script: up to a few dozen at once, each moved by an
// animation (Web Animations) the browser runs off the main thread, paused with the video.
class Danmaku {
  private flying = new Set<Flying>();
  // Each lane's last message, and how far into its flight it has fully come on screen (with the
  // gap after it), so the next may follow.
  private lanes: Array<{ anim: Animation; enteredMs: number } | undefined> = [];
  private playing = false;
  // The box's size and what follows from it, measured when it changes, not for each message.
  private width = 0;
  private font = 0;
  private laneHeight = 0;
  private laneCount = 0;
  private resize = new ResizeObserver(() => this.measure());

  constructor(private box: HTMLElement) {
    this.measure();
    this.resize.observe(box);
  }

  private measure() {
    const height = this.box.clientHeight;
    this.width = this.box.clientWidth;
    // The text scales with the player, from a phone's to a full screen's.
    this.font = Math.round(Math.min(30, Math.max(14, height / 22)));
    this.laneHeight = Math.round(this.font * 1.4);
    this.laneCount = height ? Math.max(1, Math.floor((height * AREA) / this.laneHeight)) : 0;
  }

  setPlaying(playing: boolean) {
    if (playing === this.playing) return;
    this.playing = playing;
    for (const { anim } of this.flying) {
      if (playing) anim.play();
      else anim.pause();
    }
  }

  clear() {
    for (const { el, anim } of this.flying) {
      anim.cancel();
      el.remove();
    }
    this.flying.clear();
    this.lanes = [];
  }

  destroy() {
    this.resize.disconnect();
    this.clear();
  }

  // How long (ms) until the lane at `i` has room.
  private laneFreeIn(i: number) {
    const lane = this.lanes[i];
    if (!lane || lane.anim.playState === "finished") return 0;
    return Math.max(0, lane.enteredMs - Number(lane.anim.currentTime ?? 0));
  }

  // How long until some lane has room.
  freeIn() {
    let soonest = Infinity;
    for (let i = 0; i < this.laneCount && soonest > 0; i++)
      soonest = Math.min(soonest, this.laneFreeIn(i));
    return soonest;
  }

  // Sends a message across (with how many sent it), in the top lane with room; false when none has.
  show(message: ReplayMessage, count: number) {
    // No box to fly across (hidden): the message is let go.
    if (!this.width || !this.laneCount) return true;
    let lane = 0;
    while (lane < this.laneCount && this.laneFreeIn(lane) > 0) lane++;
    if (lane === this.laneCount) return false;
    const el = messageElement(message, count);
    el.style.fontSize = `${this.font}px`;
    el.style.top = `${lane * this.laneHeight}px`;
    this.box.append(el);
    const w = el.offsetWidth;
    const speed = this.width / CROSS_MS;
    const anim = el.animate(
      [{ transform: `translateX(${this.width}px)` }, { transform: `translateX(${-w}px)` }],
      { duration: (this.width + w) / speed, easing: "linear" },
    );
    if (!this.playing) anim.pause();
    const flying = { el, anim };
    this.flying.add(flying);
    this.lanes[lane] = { anim, enteredMs: (w + GAP_PX) / speed };
    anim.onfinish = () => {
      el.remove();
      this.flying.delete(flying);
    };
    return true;
  }
}

function messageElement(message: ReplayMessage, count: number) {
  const el = document.createElement("div");
  el.className = "danmaku-item";
  if (message.owner) el.classList.add("danmaku-owner");
  if (message.kind === "superchat" && message.colors) {
    el.classList.add("danmaku-paid");
    el.style.setProperty("--danmaku-paid", message.colors.header);
    el.style.setProperty("--danmaku-paid-text", message.colors.headerText);
    const amount = document.createElement("b");
    amount.textContent = message.runs.length ? `${message.amount} ` : (message.amount ?? "");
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
const flies = (m: ReplayMessage) =>
  (!m.kind && m.runs.length > 0) || (m.kind === "superchat" && !!m.colors);

const repeatKeys = new WeakMap<ReplayMessage, string>();
// What repeats of a message share: its words and emoji, whatever the case, width (full or half),
// spacing, punctuation and symbols (メリクリ！ and メリクリ〜♪ are one, unless that's all there is),
// and however many times a character or emoji comes in a row (www and wwww are one). Super Chats
// and the channel owner's messages are never merged.
function repeatKey(m: ReplayMessage) {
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
function repeatsOf(list: ReplayMessage[], m: ReplayMessage, merged: Map<string, number>) {
  const key = repeatKey(m);
  if (key === undefined) return [];
  const repeats: ReplayMessage[] = [];
  const end = messagesUntil(list, m.time + MERGE_MS);
  for (let i = messagesUntil(list, m.time - 1); i < end; i++) {
    const r = list[i];
    if (r.id === m.id || r.time < m.time || merged.has(r.id) || !flies(r)) continue;
    if (repeatKey(r) === key) repeats.push(r);
  }
  return repeats;
}

// Playback as of the player's last report: its time (s), when that came (performance.now()), its
// rate, and since when (time and moment) the rate is being measured.
type Clock = {
  time: number;
  at: number;
  rate: number;
  playing: boolean;
  from: { time: number; at: number };
};

const playbackAt = (c: Clock, now: number) =>
  c.playing ? c.time + (Math.min(now - c.at, HELD_AFTER_MS) / 1000) * c.rate : c.time;

// A past stream's chat flying across its player (danmaku), in time with the video. `playing` is
// the player's own state (paused, buffering and ended aren't), so the danmaku stop and go with the
// video at once; `currentTime` is its last report. Goes inside the player's box, over the video.
export function ArchiveDanmaku({
  video,
  currentTime,
  playing,
  enabled = true,
  ref,
}: {
  video: Record<string, any>;
  currentTime: number;
  playing: boolean;
  enabled?: boolean;
  ref?: Ref<HTMLDivElement | null>;
}) {
  const { settings } = useAppState();
  // The replay the chat panel shows (top chat or every message), so the two match.
  const { messages } = useChatReplay(video, currentTime, enabled, settings.chatReplayMode);
  const box = useRef<HTMLDivElement | null>(null);
  useImperativeHandle(ref, () => box.current as HTMLDivElement, []);
  const engine = useRef<{ danmaku: Danmaku; wake: () => void } | null>(null);
  const latest = useRef(messages);
  const clock = useRef<Clock>({
    time: currentTime,
    at: 0,
    rate: 1,
    playing: false,
    from: { time: currentTime, at: 0 },
  });
  // The video time (ms) up to which messages have had their turn, and those waiting for a lane.
  const shownUntil = useRef(currentTime * 1000);
  const waiting = useRef<ReplayMessage[]>([]);
  // Repeats merged into a message that flew (by id, with when they were sent), so they don't fly.
  const merged = useRef(new Map<string, number>());
  const merging = useRef(settings.danmakuMerge);
  const preloaded = useRef<PreloadedImages>(new Map());

  // Woken by the player (a report, playing or not) and by new messages; otherwise only when the
  // next message is due or a lane frees for one waiting. Nothing runs while paused or hidden, and
  // no frame loop: the flying is all the browser's.
  useEffect(() => {
    if (!box.current) return;
    const danmaku = new Danmaku(box.current);
    danmaku.setPlaying(clock.current.playing);
    let timer = 0;
    const run = () => {
      timer = 0;
      const c = clock.current;
      if (!c.playing || document.hidden) return;
      const nowMs = playbackAt(c, performance.now()) * 1000;
      const list = latest.current;
      const queue = waiting.current;
      const counted = merged.current;
      const due = messagesUntil(list, nowMs);
      const from = messagesUntil(list, Math.max(shownUntil.current, nowMs - MAX_WAIT_MS));
      for (let i = from; i < due; i++)
        if (flies(list[i]) && !counted.has(list[i].id)) queue.push(list[i]);
      shownUntil.current = Math.max(shownUntil.current, nowMs);
      let k = 0;
      while (k < queue.length && queue[k].time < nowMs - MAX_WAIT_MS) k++;
      for (; k < queue.length; k++) {
        const message = queue[k];
        // Flown already, counted with an earlier one.
        if (counted.has(message.id)) continue;
        const repeats = merging.current ? repeatsOf(list, message, counted) : [];
        if (!danmaku.show(message, 1 + repeats.length)) break;
        for (const r of repeats) counted.set(r.id, r.time);
      }
      queue.splice(0, k);
      // Repeats still waiting went with the one they repeat.
      if (queue.some((m) => counted.has(m.id)))
        waiting.current = queue.filter((m) => !counted.has(m.id));
      // Repeats too old to come due again are let go (a seek starts afresh).
      if (counted.size > 500)
        for (const [id, sent] of counted) if (sent < nowMs - MAX_WAIT_MS) counted.delete(id);
      const wait = waiting.current.length
        ? danmaku.freeIn()
        : due < list.length
          ? (list[due].time - nowMs) / c.rate
          : Infinity;
      if (wait < Infinity) timer = window.setTimeout(run, Math.min(1000, Math.max(16, wait)));
    };
    const wake = () => {
      clearTimeout(timer);
      run();
    };
    const onVisibility = () => {
      if (!document.hidden) wake();
    };
    document.addEventListener("visibilitychange", onVisibility);
    engine.current = { danmaku, wake };
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      danmaku.destroy();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    merging.current = settings.danmakuMerge;
  }, [settings.danmakuMerge]);

  useEffect(() => {
    latest.current = messages;
    // The emoji of those to come, so each flies in whole (a window loads before playback gets
    // to it).
    const upcoming = messages.slice(messagesUntil(messages, shownUntil.current));
    preloaded.current = preloadMessageImages(preloaded.current, upcoming, false);
    engine.current?.wake();
  }, [messages]);

  useEffect(() => {
    const c = clock.current;
    const now = performance.now();
    const expected = playbackAt(c, now);
    if (Math.abs(currentTime - expected) > SEEK_S) {
      engine.current?.danmaku.clear();
      waiting.current = [];
      merged.current.clear();
      shownUntil.current = currentTime * 1000;
      c.time = currentTime;
      c.from = { time: currentTime, at: now };
    } else if (c.playing) {
      // Halfway to the report: a reported time can be a little old, and smaller steps keep the
      // flow even.
      c.time = expected + (currentTime - expected) / 2;
      const span = now - c.from.at;
      if (span >= RATE_SPAN_MS) {
        const rate = Math.round(((currentTime - c.from.time) / (span / 1000)) * 4) / 4;
        c.rate = Math.min(2, Math.max(0.25, rate));
        c.from = { time: currentTime, at: now };
      }
    } else c.time = currentTime;
    c.at = now;
    engine.current?.wake();
  }, [currentTime]);

  useEffect(() => {
    const c = clock.current;
    const now = performance.now();
    // From where playback has got to, so stopping or going on moves nothing.
    c.time = playbackAt(c, now);
    c.at = now;
    c.playing = playing;
    c.from = { time: c.time, at: now };
    engine.current?.danmaku.setPlaying(playing);
    engine.current?.wake();
  }, [playing]);

  return (
    // Contained, so placing a message lays out and repaints only this box, not the page.
    <div
      ref={box}
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden contain-strict"
    />
  );
}
