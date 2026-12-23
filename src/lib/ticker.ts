"use client";

import { useSyncExternalStore } from "react";

// One clock per period for everything on the page that shows a time counting (live durations,
// countdowns), rather than a timer each: all of them update together, in one render, on the
// period's boundary (so the seconds of every badge turn at once), and none runs while the page is
// hidden. On showing again they update right away.
type Ticker = {
  now: number | null;
  listeners: Set<() => void>;
  timer?: ReturnType<typeof setTimeout>;
};

const tickers = new Map<number, Ticker>();

function tick(ticker: Ticker) {
  ticker.now = Date.now();
  for (const listener of ticker.listeners) listener();
}

function schedule(everyMs: number, ticker: Ticker) {
  clearTimeout(ticker.timer);
  if (document.hidden) return;
  ticker.timer = setTimeout(
    () => {
      tick(ticker);
      schedule(everyMs, ticker);
    },
    everyMs - (Date.now() % everyMs),
  );
}

function onVisibility() {
  for (const [everyMs, ticker] of tickers) {
    if (!document.hidden) tick(ticker);
    schedule(everyMs, ticker);
  }
}

function subscribe(everyMs: number, listener: () => void) {
  let ticker = tickers.get(everyMs);
  if (!ticker) {
    ticker = { now: null, listeners: new Set() };
    tickers.set(everyMs, ticker);
  }
  ticker.listeners.add(listener);
  if (ticker.listeners.size === 1) {
    schedule(everyMs, ticker);
    if (tickers.size === 1) document.addEventListener("visibilitychange", onVisibility);
  }
  const subscribed = ticker;
  return () => {
    subscribed.listeners.delete(listener);
    if (subscribed.listeners.size) return;
    clearTimeout(subscribed.timer);
    tickers.delete(everyMs);
    if (!tickers.size) document.removeEventListener("visibilitychange", onVisibility);
  };
}

const subscribers = new Map<number, (listener: () => void) => () => void>();
const noTick = () => null;

// The time of the latest turn of the `everyMs` clock, or null before its first.
export function useTick(everyMs: number): number | null {
  let subscribeTo = subscribers.get(everyMs);
  if (!subscribeTo) {
    subscribeTo = (listener) => subscribe(everyMs, listener);
    subscribers.set(everyMs, subscribeTo);
  }
  return useSyncExternalStore(subscribeTo, () => tickers.get(everyMs)?.now ?? null, noTick);
}
