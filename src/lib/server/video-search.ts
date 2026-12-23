import { API_HEADERS, SEARCH_URL } from "@/lib/server/holodex";
import { markSettled, settledWith } from "@/lib/server/in-hand";
import { processCache } from "@/lib/server/process-cache";

const FRESH_MS = 60_000;
// After FRESH_MS, a result serves the same search at once for up to STALE_MS while a new one loads
// for the next: searched again after a quiet spell, it doesn't wait the API's 1.5-2s.
const STALE_MS = 10 * 60_000;
const MAX_SEARCHES = 200;
// Results by request body, for the search page's server render and the browser's own searches
// through the API route alike: the same search again (a reload, going back to it, another
// visitor's) is answered at once rather than waiting seconds for the API; concurrent ones share
// one request. Both build the body with videoSearchBody, so the same search is the same text.
const searches = processCache<string, { at: number; value: unknown }>("videoSearch.results");
const loading = processCache<string, Promise<unknown>>("videoSearch.loading");

// The API's response to a video search (`body`, as JSON), or null if it failed.
export function cachedVideoSearch(body: string): Promise<unknown> {
  const hit = searches.get(body);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < FRESH_MS) return settledWith(hit.value);
  const fresh = load(body);
  return hit && age < STALE_MS ? settledWith(hit.value) : fresh;
}

function load(body: string): Promise<unknown> {
  const pending = loading.get(body);
  if (pending) return pending;
  const result = markSettled(
    fetch(SEARCH_URL, {
      method: "POST",
      headers: { ...API_HEADERS, "content-type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null),
  );
  loading.set(body, result);
  void result.then((value) => {
    loading.delete(body);
    // A failed search keeps the older result.
    if (value == null) return;
    const now = Date.now();
    searches.delete(body);
    searches.set(body, { at: now, value });
    // Oldest first: the expired ones, and any past the cap.
    for (const [key, entry] of searches) {
      if (searches.size <= MAX_SEARCHES && now - entry.at < STALE_MS) break;
      searches.delete(key);
    }
  });
  return result;
}
