"use client";

import { useEffect, useImperativeHandle, useRef } from "react";
import { DanmakuFlow, type DanmakuProps } from "@/components/chat/danmaku";
import { messagesUntil, type PreloadedImages, preloadMessageImages } from "@/lib/chat-replay";
import { useAppState } from "@/lib/store";
import { useChatReplay } from "@/lib/use-chat-replay";

// A reported time this far from where playback would be is a seek: what's flying and waiting goes.
const SEEK_S = 1.5;
// Between the player's reports (every 500ms) playback runs on at its rate; with none for this long
// it's held where it was rather than run on without the video.
const HELD_AFTER_MS = 2000;
// Playback's rate is measured over at least this long (a reported time can be a few hundred ms
// old) and rounded to the player's steps of 0.25.
const RATE_SPAN_MS = 4000;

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

// A past stream's chat flying across its player (danmaku), in time with the video: each message
// at the moment of the video it was sent at.
export function ArchiveDanmaku({
  video,
  currentTime,
  playing,
  enabled = true,
  ref,
}: DanmakuProps) {
  const { settings } = useAppState();
  // The replay the chat panel shows (top chat or every message), so the two match.
  const { messages } = useChatReplay(video, currentTime, enabled, settings.chatReplayMode);
  const box = useRef<HTMLDivElement | null>(null);
  useImperativeHandle(ref, () => box.current as HTMLDivElement, []);
  const flow = useRef<DanmakuFlow | null>(null);
  const clock = useRef<Clock>({
    time: currentTime,
    at: 0,
    rate: 1,
    playing: false,
    from: { time: currentTime, at: 0 },
  });
  const preloaded = useRef<PreloadedImages>(new Map());

  useEffect(() => {
    if (!box.current) return;
    const c = clock.current;
    const f = new DanmakuFlow(
      box.current,
      {
        now: () => (c.playing ? playbackAt(c, performance.now()) * 1000 : null),
        rate: () => c.rate,
      },
      c.time * 1000,
    );
    f.setPlaying(c.playing);
    flow.current = f;
    return () => {
      f.destroy();
      flow.current = null;
    };
  }, []);

  // These run after the one above on mount too: the flow gets its settings and messages before it
  // first runs (in a frame).
  useEffect(() => {
    if (flow.current) flow.current.merging = settings.danmakuMerge;
  }, [settings.danmakuMerge]);

  useEffect(() => {
    // The emoji of those to come, so each flies in whole (a window loads before playback gets
    // to it).
    const from = flow.current?.shownUntil ?? clock.current.time * 1000;
    const upcoming = messages.slice(messagesUntil(messages, from));
    preloaded.current = preloadMessageImages(preloaded.current, upcoming, false);
    flow.current?.setMessages(messages);
  }, [messages]);

  useEffect(() => {
    const c = clock.current;
    const now = performance.now();
    const expected = playbackAt(c, now);
    if (Math.abs(currentTime - expected) > SEEK_S) {
      flow.current?.restart(currentTime * 1000);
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
    flow.current?.wake();
  }, [currentTime]);

  useEffect(() => {
    const c = clock.current;
    const now = performance.now();
    // From where playback has got to, so stopping or going on moves nothing.
    c.time = playbackAt(c, now);
    c.at = now;
    c.playing = playing;
    c.from = { time: c.time, at: now };
    flow.current?.setPlaying(playing);
    flow.current?.wake();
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
