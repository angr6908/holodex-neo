"use client";

import { useSyncExternalStore } from "react";

// The home list's sort and date (see ConnectedVideoList), shared with the nav, which shows their
// controls (see MainNav): rendered where they sit, they hydrate in place, where a portal from the
// list could only put them there after hydration, in place of a stand-in. Back to the defaults
// when the list goes, as when they were its own state.
export type HomeListControls = { sortBy: string; toDate: string | null };
export const DEFAULT_HOME_LIST_CONTROLS: HomeListControls = { sortBy: "viewers", toDate: null };

let current = DEFAULT_HOME_LIST_CONTROLS;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useHomeListControls = () =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => DEFAULT_HOME_LIST_CONTROLS,
  );

export function setHomeListControls(patch: Partial<HomeListControls>) {
  current = { ...current, ...patch };
  for (const listener of listeners) listener();
}

export function resetHomeListControls() {
  if (current === DEFAULT_HOME_LIST_CONTROLS) return;
  current = DEFAULT_HOME_LIST_CONTROLS;
  for (const listener of listeners) listener();
}
