import type { ApiSeed } from "@/lib/page-requests";
import { API_BASE_URL, API_HEADERS } from "@/lib/server/holodex";
import { markSettled, settledWith } from "@/lib/server/in-hand";
import { processCache } from "@/lib/server/process-cache";

// The page's HTML stays open until the response arrives, so a stuck request must not hold it.
const TIMEOUT_MS = 8000;

// Starts a request the page's client would make once it has loaded and hydrated (a path under
// /api/v2), so that the response reaches the client with the page, a round trip sooner. It
// resolves to null if it fails, and the client then makes the request itself.
//
// `freshMs`: how long a response serves the same request again (anonymous, so anyone's), for data
// that changes slowly enough, so opening the page again doesn't wait for it. `staleMs`: how long it
// still does, at once, while a new one loads for the next page; the API can take seconds for a
// request it hasn't cached. Concurrent requests share one load, and a failed one keeps the older
// response.
// `staleMs` may depend on the response (see videoStaleMs).
// `warm`: the response loads again as it stops being fresh for a while after it was last asked
// for (see keepWarm), for a popular one the API is slow to load cold.
export function startApiSeed(
  path: string,
  freshMs = 0,
  staleMs: StaleMs = freshMs,
  warm = false,
): ApiSeed {
  return { path, data: cachedApiGet(path, freshMs, staleMs, false, warm) };
}

// startApiSeed's response, for the API route to answer the browser's requests with too. `force`
// takes no stale one, for a refresh: a fresh one, else one loaded now (sharing a load already
// under way). A fresh one is shared rather than loaded again for each browser that refreshes.
export function cachedApiGet(
  path: string,
  freshMs = 0,
  staleMs: StaleMs = freshMs,
  force = false,
  warm = false,
): Promise<unknown> {
  if (!freshMs) return markSettled(fetchApi(path));
  if (warm) keepWarm(path, freshMs, staleMs);
  const hit = responses.get(path);
  const now = Date.now();
  if (hit && now - hit.at < freshMs) return settledWith(hit.value);
  const fresh = reload(path, staleMs);
  return !force && hit && now < hit.until ? settledWith(hit.value) : fresh;
}

type StaleMs = number | ((response: unknown) => number);

// Responses asked for in the last KEEP_WARM_MS load again as they stop being fresh, so the next
// page has a fresh one at once even after a quiet spell; for LINGER_MS, only just before they would
// stop being served at once (as live lists do, see loadLiveList).
const KEEP_WARM_MS = 120_000;
const LINGER_MS = 30 * 60_000;
const WARM_EARLY_MS = 5_000;
const warmed = processCache<string, { askedAt: number; freshMs: number; staleMs: StaleMs }>(
  "apiSeed.warmed",
);
const timers = processCache<"warmer", ReturnType<typeof setInterval>>("apiSeed.timers");
// Responses kept ready however quiet the server is (see pinApiResponse), by their stale time.
const pinned = processCache<string, number>("apiSeed.pinned");

function keepWarm(path: string, freshMs: number, staleMs: StaleMs) {
  warmed.set(path, { askedAt: Date.now(), freshMs, staleMs });
  startWarmer();
}

function startWarmer() {
  if (timers.has("warmer")) return;
  const warmer = setInterval(() => {
    const now = Date.now();
    const age = (key: string) => now - (responses.get(key)?.at ?? 0);
    // Due to load again before it stops being served at once.
    const expiring = (key: string) => (responses.get(key)?.until ?? 0) - now <= 2 * WARM_EARLY_MS;
    for (const [key, w] of warmed) {
      const quiet = now - w.askedAt;
      if (quiet > LINGER_MS) warmed.delete(key);
      else if (quiet <= KEEP_WARM_MS ? age(key) >= w.freshMs - WARM_EARLY_MS : expiring(key))
        void reload(key, w.staleMs);
    }
    for (const [key, staleMs] of pinned)
      if (!warmed.has(key) && expiring(key)) void reload(key, staleMs);
    if (warmed.size || pinned.size) return;
    clearInterval(warmer);
    timers.delete("warmer");
  }, WARM_EARLY_MS);
  warmer.unref?.();
  timers.set("warmer", warmer);
}

// Keeps a response ready from the server's start on (see instrumentation), for the pages most
// visits open: the first visit after a deploy or a quiet spell gets it at once rather than
// waiting seconds for a cold API. Asked for, it stays fresh (see keepWarm); else it loads again
// just before it would stop being served at once, every `staleMs` or so.
export function pinApiResponse(path: string, staleMs: number) {
  pinned.set(path, staleMs);
  void reload(path, staleMs);
  startWarmer();
}

// Drops the responses kept for paths starting with `prefix`, once their data has changed.
export function forgetApiResponses(prefix: string) {
  for (const path of responses.keys()) if (path.startsWith(prefix)) responses.delete(path);
}

function fetchApi(path: string): Promise<unknown> {
  return fetch(`${API_BASE_URL}/api/v2${path}`, {
    headers: API_HEADERS,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
}

function reload(path: string, staleMs: StaleMs): Promise<unknown> {
  const pending = loading.get(path);
  if (pending) return pending;
  const data = markSettled(fetchApi(path));
  loading.set(path, data);
  void data.then((value) => {
    loading.delete(path);
    if (value == null) return;
    const now = Date.now();
    responses.delete(path);
    const stale = typeof staleMs === "function" ? staleMs(value) : staleMs;
    responses.set(path, { at: now, until: now + stale, value });
    // Oldest first, so the ones past use, and past the limit the oldest, go from the front.
    for (const [key, entry] of responses) {
      if (entry.until > now && responses.size <= MAX_RESPONSES) break;
      responses.delete(key);
    }
  });
  return data;
}

// A video as a list the server holds has it (what its card shows), if one does: the home tabs',
// the Channels view's, a channel's tabs'. Video ids are 11 characters, channel ids 24.
export function listedVideo(id: string): Record<string, any> | null {
  const now = Date.now();
  for (const { until, value } of responses.values()) {
    if (until <= now) continue;
    const list = value as any;
    const items: any[] | null = Array.isArray(list)
      ? list
      : Array.isArray(list?.items)
        ? list.items
        : null;
    const video = items?.find((v) => v?.id === id && v.status && v.channel);
    if (video) return video;
  }
  return null;
}

// A list's response can be over 100 KB.
const MAX_RESPONSES = 300;
const responses = processCache<string, { at: number; until: number; value: unknown }>(
  "apiSeed.responses",
);
const loading = processCache<string, Promise<unknown>>("apiSeed.loading");

// How long a page's server render waits for the data it renders with, before leaving the data to
// the client.
export const SEED_WAIT_MS = 2500;

// What `promise` gives within `ms`, or undefined if it takes longer or fails.
export async function within<T>(promise: Promise<T>, ms = SEED_WAIT_MS): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
