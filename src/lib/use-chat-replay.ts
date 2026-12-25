"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CHAT_REPLAY_SHOWN,
  CHAT_REPLAY_WINDOW_S,
  type ChatReplayMode,
  loadChatReplayWindow,
  type ReplayMessage,
  type ReplayWindow,
} from "@/lib/chat-replay";

export type ChatReplayStatus = "loading" | "ready" | "unavailable" | "error";

// The windows behind the playing one are kept for the chat panel's history: as many as hold the
// messages it shows (one in a busy chat), and at most this many (two minutes of a quiet one).
const KEPT_BEHIND = 12;
// A failed window is asked for again after this, doubling with each failure in a row up to a
// minute (a server refusing for a while isn't asked every few seconds).
const RETRY_MS = 2000;
const MAX_RETRY_MS = 60_000;

type Loaded = {
  // The video and replay (top or live chat) these are of.
  of: string;
  windows: Map<number, ReplayWindow>;
  failed: Set<number>;
  // Failed loads in a row, which space out the retries.
  failures: number;
  // The window the chat ends in, once one has said so.
  last: number;
  unavailable: boolean;
};

const fresh = (of: string): Loaded => ({
  of,
  windows: new Map(),
  failed: new Set(),
  failures: 0,
  last: Infinity,
  unavailable: false,
});

function withWindow(s: Loaded, index: number, w: ReplayWindow, playing: number): Loaded {
  if (w.unavailable) return { ...s, unavailable: true };
  const windows = new Map(s.windows);
  windows.set(index, w);
  let behind = 0;
  let oldest = playing - KEPT_BEHIND;
  for (let i = playing - 1; i >= oldest; i--) {
    behind += windows.get(i)?.messages.length ?? 0;
    if (behind >= CHAT_REPLAY_SHOWN) oldest = i;
  }
  for (const i of windows.keys()) if (i < oldest || i > playing + 2) windows.delete(i);
  const failed = new Set(s.failed);
  failed.delete(index);
  return { ...s, windows, failed, failures: 0, last: w.more ? s.last : Math.min(s.last, index) };
}

// The chat of a past stream around `currentTime` (seconds): the window playing, the one before
// (for the chat's history after a seek) and the next (so it's there when playback gets to it).
// `enabled` holds the requests back (while the page's player starts, see the watch page).
export function useChatReplay(
  video: Record<string, any> | null | undefined,
  currentTime: number,
  enabled: boolean,
  mode: ChatReplayMode,
) {
  const videoId: string | undefined = video?.id;
  const channelId: string | undefined = video?.channel?.id;
  // A members-only stream's replay needs a member's sign-in, which the server doesn't have.
  const membersOnly = video?.topic_id === "membersonly";
  const lastIndex =
    video?.duration > 0 ? Math.floor(video.duration / CHAT_REPLAY_WINDOW_S) : Infinity;
  const index = Math.min(Math.max(0, Math.floor(currentTime / CHAT_REPLAY_WINDOW_S)), lastIndex);
  const of = `${videoId}:${mode}`;
  const [state, setState] = useState<Loaded>(() => fresh(of));
  const [attempt, setAttempt] = useState(0);
  // Another video or replay starts empty (adjusted during render, so nothing of the last shows).
  if (state.of !== of) setState(fresh(of));
  const usable = enabled && !!videoId && !!channelId && !membersOnly && !state.unavailable;
  const last = Math.min(lastIndex, state.last);

  useEffect(() => {
    if (!usable || !videoId || !channelId) return;
    let current = true;
    for (const i of [index, index + 1, index - 1]) {
      if (i < 0 || i > last || state.windows.has(i)) continue;
      loadChatReplayWindow(videoId, channelId, i, mode).then(
        (w) => {
          if (current) setState((s) => (s.of === of ? withWindow(s, i, w, index) : s));
        },
        () => {
          if (current)
            setState((s) =>
              s.of === of
                ? { ...s, failed: new Set(s.failed).add(i), failures: s.failures + 1 }
                : s,
            );
        },
      );
    }
    return () => {
      current = false;
    };
    // The windows already loaded are read as of the playing window: a load finishing changes
    // nothing to ask for.
  }, [usable, videoId, channelId, mode, index, last, attempt]);

  const playingFailed = state.failed.has(index);
  useEffect(() => {
    if (!usable || !playingFailed) return;
    const timer = setTimeout(
      () => setAttempt((a) => a + 1),
      Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** Math.max(0, state.failures - 1)),
    );
    return () => clearTimeout(timer);
  }, [usable, playingFailed, state.failures]);

  // The playing window's messages, those of the loaded windows before it without a gap and the
  // next's: after a seek, those left behind don't show while the new ones load. Past the chat's
  // end, the end's.
  const anchor = Math.min(index, last);
  const messages = useMemo(() => {
    const { windows } = state;
    if (!windows.has(anchor)) return [];
    let first = anchor;
    while (windows.has(first - 1)) first--;
    const out: ReplayMessage[] = [];
    for (let i = first; i <= anchor + 1 && windows.has(i); i++)
      out.push(...windows.get(i)!.messages);
    return out;
  }, [state.windows, anchor]);

  const status: ChatReplayStatus =
    membersOnly || state.unavailable
      ? "unavailable"
      : playingFailed
        ? "error"
        : state.windows.has(index) || index > last
          ? "ready"
          : "loading";
  return { status, messages, retry: () => setAttempt((a) => a + 1) };
}
