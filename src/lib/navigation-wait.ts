// A page reached by a client-side navigation can wait for the data it shows: React keeps the page
// being left on screen while the page it moves to suspends, so the new page appears whole, as a
// document load's does, rather than as placeholders filling in. The wait is capped; past it, the
// page appears with its placeholders, and the data follows.
const NAVIGATION_WAIT_MS = 1000;
// Kept a while after they settle: the suspended page renders again once one does, and must get
// the same (settled) promise back.
const SETTLED_KEPT_MS = 10_000;
const waits = new Map<string, Promise<unknown>>();

// What `load` gives within the wait (undefined if it takes longer or fails), for `use()`. Calls
// with the same key share one wait, and so one request.
export function navigationWait<T>(key: string, load: () => Promise<T>): Promise<T | undefined> {
  let wait = waits.get(key) as Promise<T | undefined> | undefined;
  if (!wait) {
    wait = Promise.race([
      load().catch(() => undefined),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), NAVIGATION_WAIT_MS)),
    ]);
    waits.set(key, wait);
    void wait.then(() => setTimeout(() => waits.delete(key), SETTLED_KEPT_MS));
  }
  return wait;
}
