"use client";

import {
  type TouchEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const subscribeNever = () => () => {};

// true in the browser, false on the server *and* while hydrating, so a branch on it renders the
// same markup as the server first and switches right after hydration.
export function useIsClient() {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

// The page hostname ("" on the server and while hydrating), e.g. for Twitch embeds' `parent`.
export function useHostname() {
  return useSyncExternalStore(
    subscribeNever,
    () => window.location.hostname,
    () => "",
  );
}

// The page origin, e.g. "https://holodex.net" ("" on the server and while hydrating).
export function useOrigin() {
  return useSyncExternalStore(
    subscribeNever,
    () => window.location.origin,
    () => "",
  );
}

// Whether a media query matches; false on the server and while hydrating.
export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

// Schedules callbacks for the next macrotask, after the current render and effects settle.
// Callbacks still pending when the component unmounts are dropped.
export function useDeferredCallbacks() {
  const pending = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = pending.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);
  return useCallback((callback: () => void) => {
    const id = setTimeout(() => {
      pending.current.delete(id);
      callback();
    }, 0);
    pending.current.add(id);
  }, []);
}

// Whether `value` has been true: lazily loaded UI mounts on first use and then stays mounted,
// keeping its state and its closing animations.
export function useHasBeenTrue(value: boolean) {
  const [hasBeen, setHasBeen] = useState(value);
  if (value && !hasBeen) setHasBeen(true);
  return hasBeen || value;
}

// Elements other components portal into (the nav's slots for a page's controls, a player's
// subtitle overlay), by name: each registers itself when it mounts (portalTargetRef), and the
// components portalling into it follow it (usePortalTarget), in the same commit, rather than
// searching the document whenever it changes.
const portalTargets = new Map<string, HTMLElement>();
const portalListeners = new Map<string, Set<() => void>>();
const portalRefs = new Map<string, (el: HTMLElement | null) => () => void>();

function announcePortalTarget(name: string) {
  for (const listener of portalListeners.get(name) ?? []) listener();
}

export function portalTargetRef(name: string) {
  let ref = portalRefs.get(name);
  if (!ref) {
    ref = (el) => {
      if (el) portalTargets.set(name, el);
      announcePortalTarget(name);
      return () => {
        if (portalTargets.get(name) === el) portalTargets.delete(name);
        announcePortalTarget(name);
      };
    };
    portalRefs.set(name, ref);
  }
  return ref;
}

const portalSubscribers = new Map<string, (listener: () => void) => () => void>();
const noPortalTarget = () => null;

export function usePortalTarget(name: string): HTMLElement | null {
  let subscribe = portalSubscribers.get(name);
  if (!subscribe) {
    subscribe = (listener) => {
      let listeners = portalListeners.get(name);
      if (!listeners) portalListeners.set(name, (listeners = new Set()));
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };
    portalSubscribers.set(name, subscribe);
  }
  return useSyncExternalStore(
    subscribe,
    () => (name ? (portalTargets.get(name) ?? null) : null),
    noPortalTarget,
  );
}

export function useSwipeTabs(onSwipe: (direction: -1 | 1) => void, threshold = 50) {
  const touchStartX = useRef<number | null>(null);

  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      touchStartX.current = event.changedTouches?.[0]?.clientX ?? null;
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      if (touchStartX.current === null) return;
      const endX = event.changedTouches?.[0]?.clientX ?? touchStartX.current;
      const delta = endX - touchStartX.current;
      touchStartX.current = null;
      if (Math.abs(delta) < threshold) return;
      onSwipe(delta > 0 ? -1 : 1);
    },
  };
}
