"use client";

import { useEffect, useImperativeHandle, useRef } from "react";
import { DanmakuFlow, type DanmakuProps, MAX_WAIT_MS } from "@/components/chat/danmaku";
import {
  type DanmakuMessage,
  messagesUntil,
  type PreloadedImages,
  preloadMessageImages,
} from "@/lib/chat-replay";
import { LiveChatFeed } from "@/lib/live-chat";
import { useAppState } from "@/lib/store";

// A live stream's chat flying across its player (danmaku): each message a moment after it was
// sent (LIVE_DELAY_MS), as the chat beside the video shows it. Nothing is asked for while the
// video is paused or the page hidden; what's kept is the few seconds of chat still to fly.
export function LiveDanmaku({ video, playing, enabled = true, ref }: DanmakuProps) {
  const { settings } = useAppState();
  const box = useRef<HTMLDivElement | null>(null);
  useImperativeHandle(ref, () => box.current as HTMLDivElement, []);
  const flow = useRef<DanmakuFlow | null>(null);
  const feed = useRef<LiveChatFeed | null>(null);
  // Whether messages fly and ticks are asked for: the video playing, once the page lets it.
  const running = useRef(false);
  const videoId: string | undefined = video.id;
  const channelId: string | undefined = video.channel?.id;
  // A members-only stream's chat needs a member's sign-in, which the server doesn't have.
  const membersOnly = video.topic_id === "membersonly";
  // Top chat or every message, as for a past stream's.
  const mode = settings.chatReplayMode;

  useEffect(() => {
    if (!box.current) return;
    const f = new DanmakuFlow(
      box.current,
      { now: () => (running.current ? performance.now() : null), rate: () => 1 },
      performance.now(),
    );
    f.setPlaying(running.current);
    flow.current = f;
    return () => {
      f.destroy();
      flow.current = null;
    };
  }, []);

  // Runs after the one above on mount too, before the flow first runs (in a frame).
  useEffect(() => {
    if (flow.current) flow.current.merging = settings.danmakuMerge;
  }, [settings.danmakuMerge]);

  useEffect(() => {
    if (!videoId || !channelId || membersOnly) return;
    let list: DanmakuMessage[] = [];
    let held: PreloadedImages = new Map();
    const f = new LiveChatFeed(videoId, channelId, mode, (fresh, deleted) => {
      const flowing = flow.current;
      if (!flowing) return;
      // Those whose turn is past are let go (a message waits for a lane at most MAX_WAIT_MS).
      list = list.slice(messagesUntil(list, performance.now() - MAX_WAIT_MS - 1)).concat(fresh);
      if (deleted.length) {
        const gone = new Set(deleted);
        list = list.filter((m) => !gone.has(m.id));
        flowing.drop(gone);
      }
      list.sort((a, b) => a.time - b.time);
      // The emoji of those to come, so each flies in whole.
      held = preloadMessageImages(
        held,
        list.slice(messagesUntil(list, flowing.shownUntil)),
        false,
      );
      flowing.setMessages(list);
    });
    feed.current = f;
    f.setActive(running.current);
    return () => {
      f.destroy();
      feed.current = null;
    };
  }, [videoId, channelId, membersOnly, mode]);

  useEffect(() => {
    running.current = enabled && playing;
    flow.current?.setPlaying(running.current);
    feed.current?.setActive(running.current);
    flow.current?.wake();
  }, [enabled, playing]);

  return (
    // Contained, so placing a message lays out and repaints only this box, not the page.
    <div
      ref={box}
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden contain-strict"
    />
  );
}
