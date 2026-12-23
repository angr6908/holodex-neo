"use client";

import { createContext, use, useState, useSyncExternalStore } from "react";

// The moment and time zone the page's times are shown for. The server renders with the request's
// time and the visitor's zone as far as it knows it (see readBootState); the browser hydrates that
// HTML with the same, so the text matches. Right after, each time switches to the browser's own
// clock and zone, which only shows where the server's zone was wrong or a minute has turned.
// useSyncExternalStore hands a component the server's values exactly while it hydrates, content
// streamed in after the rest of the page included.
export type Clock = { now: () => number; timeZone: string };

const ServerClock = createContext<Clock | null>(null);

let browserClock: Clock | undefined;
const getBrowserClock = () =>
  (browserClock ??= {
    now: () => Date.now(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  });
const noSubscribe = () => () => {};

export function ClockProvider({
  now,
  timeZone,
  children,
}: {
  now: number;
  timeZone: string;
  children: React.ReactNode;
}) {
  const [clock] = useState<Clock>(() => ({ now: () => now, timeZone }));
  return <ServerClock value={clock}>{children}</ServerClock>;
}

export function useClock(): Clock {
  const server = use(ServerClock);
  return useSyncExternalStore(noSubscribe, getBrowserClock, () => server ?? getBrowserClock());
}
