import { CACHE_TTL_MS } from "@/lib/consts";
import { HOME_LIVE_QUERY, isLiveInWindow, liveListPath } from "@/lib/live-list";
import { API_BASE_URL, API_HEADERS } from "@/lib/server/holodex";
import {
  injectCachedViewerCounts,
  injectLiveViewerCounts,
  KEPT_COUNT_MS,
} from "@/lib/server/live-viewers";
import { markSettled, settledWith } from "@/lib/server/in-hand";
import { processCache } from "@/lib/server/process-cache";

// The page's HTML stays open until the list arrives, so a stuck request must not hold it.
const TIMEOUT_MS = 8000;

const inflight = processCache<string, Promise<any[]>>("liveList.inflight");

async function fetchLiveList(path: string): Promise<any[]> {
  const upstream = await fetch(`${API_BASE_URL}/api/v2${path}`, {
    headers: API_HEADERS,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!upstream.ok) throw new Error(`live list ${upstream.status}`);
  const data = await upstream.json();
  if (!Array.isArray(data)) throw new Error("live list: unexpected response");
  // Without the streams the client's list leaves out (see api.live), which a page rendered from
  // this one would show and then drop. Viewer counts go on as it is served (see served).
  return data.filter(isLiveInWindow);
}

// A list as served: its live streams with viewer counts up to `countsMaxAgeMs` old, looked up for
// those it lacks; at once when it has them all (see injectCachedViewerCounts).
function served(data: any[], countsMaxAgeMs: number): Promise<any[]> {
  const ready = injectCachedViewerCounts(data, countsMaxAgeMs);
  return ready ? settledWith(ready) : markSettled(injectLiveViewerCounts(data, countsMaxAgeMs));
}

// Looks up the counts a list will be served with, so it is served at once.
const warmCounts = (data: any[], maxAgeMs: number) =>
  void injectLiveViewerCounts(data, maxAgeMs).catch(() => {});

// Live lists the server loaded, by path. Pages render with a recent one rather than wait for the
// API (about 0.7s, more when viewer counts must be fetched): the client's live poll refreshes it
// within a minute. STALE_MS stays under the 2 minutes after which the home page loads its list
// again as it opens (see HomeClient), with room for the page to load, so a page served one never
// changes its list right after it paints. Kept lists load again a little before it (every 90s,
// rather than every 50s at 60s: the all-orgs list's 181KB a minute was 121KB).
const FRESH_MS = 15_000;
const STALE_MS = 100_000;
const loaded = processCache<string, { at: number; data: any[] }>("liveList.loaded");

// Every org's live list, kept ready (see instrumentation). An org's own list is the part of it
// whose channel is the org's or that mentions one of its members: the same streams, in the same
// order, as the API's own answer for the org. So any org's page (or several orgs') has its list at
// once, from one request a minute rather than one per org.
export const ALL_ORGS_PATH = liveListPath(undefined, HOME_LIVE_QUERY);
const orgOf = (path: string) => {
  const org = new URLSearchParams(path.slice(path.indexOf("?") + 1)).get("org");
  return org && path === liveListPath(org, HOME_LIVE_QUERY) ? org : null;
};
const inOrg = (org: string) => (v: any) =>
  v?.channel?.org === org || (v?.mentions ?? []).some((m: any) => m?.org === org);

// The list for `path` loaded last: its own, or its org's part of a newer all-orgs list.
function latest(path: string) {
  const own = loaded.get(path);
  const all = loaded.get(ALL_ORGS_PATH);
  const org = all && (!own || all.at > own.at) ? orgOf(path) : null;
  if (!all || !org) return own;
  const part = { at: all.at, data: all.data.filter(inOrg(org)) };
  loaded.set(path, part);
  return part;
}

function reload(path: string): Promise<any[]> {
  const pending = inflight.get(path);
  if (pending) return pending;
  const p = markSettled(
    fetchLiveList(path)
      .then((data) => {
        loaded.set(path, { at: Date.now(), data });
        return data;
      })
      .finally(() => inflight.delete(path)),
  );
  inflight.set(path, p);
  return p;
}

// A public live list (`path` from liveListPath) as the API proxy serves it: viewer counts
// injected (up to KEPT_COUNT_MS old; the page's first live poll brings newer ones) and ended
// streams dropped. One loaded in the last FRESH_MS is used as is; one loaded in the last STALE_MS
// too, while a fresh one loads for the next page. Concurrent page loads share one request.
export function loadLiveList(path: string): Promise<any[]> {
  keepWarm(path);
  const hit = latest(path);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < FRESH_MS) return served(hit.data, KEPT_COUNT_MS);
  const fresh = reload(path);
  if (!hit || age >= STALE_MS) return markSettled(fresh.then((d) => served(d, KEPT_COUNT_MS)));
  fresh.catch(() => {});
  return served(hit.data, KEPT_COUNT_MS);
}

// Lists asked for in the last KEEP_WARM_MS load again as they stop being fresh, so the next page
// (and the open page's poll) has a fresh one at once. A busy list loads again on its own requests;
// this is for the others. After that, a list the all-orgs list doesn't hold lingers for LINGER_MS
// since last asked for, loading again only just before it would stop being served at once, so it
// shows at once if opened again.
const KEEP_WARM_MS = 120_000;
const LINGER_MS = 30 * 60_000;
const askedFor = processCache<string, number>("liveList.askedFor");
const timers = processCache<"warmer", ReturnType<typeof setInterval>>("liveList.timers");
// Lists kept ready however quiet the server is (see pinLiveList).
const pinned = processCache<string, true>("liveList.pinned");

function keepWarm(path: string) {
  askedFor.set(path, Date.now());
  startWarmer();
}

// A pinned list loads again, with the counts it will be served with: for the all-orgs list, every
// live stream's (each looked up once in KEPT_COUNT_MS, and a new stream's at once), so any org's
// first page is served at once. Counted only as an org was opened, a first open waited for its
// streams' (0.3-0.65s).
type BunGc = { gc(sync: boolean): void };
function reloadPinned(path: string) {
  reload(path)
    .then((data) => {
      warmCounts(data, KEPT_COUNT_MS);
      // The all-orgs list it replaced (some 600KB of JSON) is collected now, as the server is
      // otherwise idle, rather than whenever the collector gets to it: with no visitors, memory
      // was 64-73MB (heap 17.0MB), and with this 58-61MB (heap 15.3MB), for 13ms more CPU a
      // minute. Only in Bun, which the site runs on; a list kept warm for visitors (every 10s)
      // is left to the collector.
      if (path === ALL_ORGS_PATH) (globalThis as { Bun?: BunGc }).Bun?.gc(true);
    })
    .catch(() => {});
}

function startWarmer() {
  if (timers.has("warmer")) return;
  const warmer = setInterval(() => {
    const now = Date.now();
    const age = (key: string) => now - (latest(key)?.at ?? 0);
    for (const [key, at] of askedFor) {
      const quiet = now - at;
      // Loads again this long after it last loaded: before it stops being fresh, or lingering,
      // before it stops being served at once.
      const due = (quiet <= KEEP_WARM_MS ? FRESH_MS : STALE_MS - WARM_EARLY_MS) - WARM_EARLY_MS;
      const inAllOrgs = orgOf(key) !== null && pinned.has(ALL_ORGS_PATH);
      if (quiet > (inAllOrgs ? KEEP_WARM_MS : LINGER_MS)) askedFor.delete(key);
      // Kept warm, with counts as fresh as the browser keeps its own (CACHE_TTL_MS): a reload
      // every 10s needn't ask YouTube and Twitch each time. Lingering, nobody is looking.
      else if (age(key) >= due)
        reload(key)
          .then((data) => warmCounts(data, quiet > KEEP_WARM_MS ? KEPT_COUNT_MS : CACHE_TTL_MS))
          .catch(() => {});
    }
    // Pinned lists not otherwise kept warm load again just before they would stop being served
    // at once.
    for (const key of pinned.keys())
      if (!askedFor.has(key) && age(key) >= STALE_MS - 2 * WARM_EARLY_MS) reloadPinned(key);
    if (askedFor.size || pinned.size) return;
    clearInterval(warmer);
    timers.delete("warmer");
  }, WARM_EARLY_MS);
  warmer.unref?.();
  timers.set("warmer", warmer);
}
// How long before a list stops being fresh it loads again, and how often the warmer looks.
const WARM_EARLY_MS = 5_000;

// Keeps a list ready from the server's start on, as pinApiResponse does for a response: asked
// for, it stays fresh; else it loads again just before it would stop being served at once, with
// viewer counts up to KEPT_COUNT_MS old.
export function pinLiveList(path: string) {
  pinned.set(path, true);
  reloadPinned(path);
  startWarmer();
}

// A list for a refresh (the browser's poll, or one the user asked for): never a stale one, but one
// loaded in the last FRESH_MS is shared rather than loaded again for each browser that asks.
export function loadFreshLiveList(path: string): Promise<any[]> {
  keepWarm(path);
  const hit = latest(path);
  if (hit && Date.now() - hit.at < FRESH_MS) return served(hit.data, CACHE_TTL_MS);
  return markSettled(reload(path).then((d) => served(d, CACHE_TTL_MS)));
}

// Drops the lists loaded, once what they show has changed (a placeholder added, say).
export function forgetLiveLists() {
  loaded.clear();
}

// The list loadLiveList would give for `path` without waiting, if it has one.
export function cachedLiveList(path: string): any[] | null {
  const hit = latest(path);
  return hit && Date.now() - hit.at < STALE_MS
    ? injectCachedViewerCounts(hit.data, KEPT_COUNT_MS, true)
    : null;
}

// A live or upcoming stream as the all-orgs list has it (what its card shows), if it does.
export function listedLiveVideo(id: string): Record<string, any> | null {
  const all = latest(ALL_ORGS_PATH);
  if (!all || Date.now() - all.at >= STALE_MS) return null;
  return all.data.find((video) => video?.id === id) ?? null;
}

// When the list loadLiveList gives for `path` was loaded.
export const liveListLoadedAt = (path: string) => latest(path)?.at ?? Date.now();
