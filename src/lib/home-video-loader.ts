import { api } from "@/lib/api";
import { HOME_TABS as Tabs } from "@/lib/cookie-codec";
import { HOME_TAB_PAGE_SIZE } from "@/lib/page-requests";

export { buildHomeTabQuery } from "@/lib/page-requests";
import { dedupeVideos, extractItems, sortVideosForTab } from "@/lib/video-format";

const MAX = HOME_TAB_PAGE_SIZE;

type CacheEntry = {
  page1: Promise<any[]>;
  getCurrentItems: () => any[];
  fetchMore: () => Promise<void>;
  isReady: () => boolean;
  isExhausted: () => boolean;
  isStale: (maxAgeMs: number) => boolean;
  refresh: () => Promise<void>;
};

const dataCache = new Map<string, CacheEntry>();

export const clearHomeMultiOrgVideoCache = () => dataCache.clear();
export const getHomeMultiOrgVideoCache = (k: string) => dataCache.get(k);

type PageResult = { items: any[]; nextPage?: string };
type PageFetch = (cursor: string | undefined, limit: number) => Promise<PageResult>;

// The orgs' lists as one: without duplicates, in the tab's order.
export const mergeTabLists = (lists: any[][], archive: boolean) =>
  sortVideosForTab(dedupeVideos(lists.flat()), archive);

// A page of a merged list, or null if the list doesn't hold all of it yet. Until every org's list
// has run out the total is a guess, one page past what is loaded.
export function mergedTabPage(snap: any[], exhausted: boolean, page: number, limit: number) {
  const offset = (page - 1) * limit;
  if (!exhausted && offset + limit > snap.length) return null;
  return {
    items: snap.slice(offset, offset + limit),
    offset,
    total: exhausted ? snap.length : Math.max(snap.length + limit, offset + limit),
  };
}

// A response for one org's page: its videos, and where the next page starts if there is one.
function pageResult(data: any, offset: number, limit: number): PageResult {
  const items = extractItems(data);
  const total = Number(data?.total);
  const hasMore =
    items.length >= limit && (!Number.isFinite(total) || offset + items.length < total);
  return { items, nextPage: hasMore ? String(offset + items.length) : undefined };
}

// Whether a first page of `MAX` was the org's last.
export const firstPageExhausted = (data: any) => !pageResult(data, 0, MAX).nextPage;

// `initial`: the orgs' first pages, if they're already loaded (the server's, see
// primeHomeMultiOrgVideoCache); the entry then starts ready.
function createCacheEntry(
  sources: PageFetch[],
  archive: boolean,
  initial?: PageResult[],
): CacheEntry {
  const items: any[][] = sources.map(() => []);
  const cursors: (string | undefined)[] = sources.map(() => undefined);
  const exhausted: boolean[] = sources.map(() => false);
  let inflight: Promise<void> | null = null;
  let current: any[] = [];
  let ready = false;
  let lastLoaded = Date.now();

  const merge = () => {
    current = mergeTabLists(items, archive);
    lastLoaded = Date.now();
  };
  const takeFirstPage = (i: number, { items: v, nextPage }: PageResult) => {
    items[i] = v;
    cursors[i] = nextPage;
    if (!nextPage || v.length < MAX) exhausted[i] = true;
    return v;
  };

  let page1: Promise<any[]>;
  if (initial) {
    initial.forEach((result, i) => takeFirstPage(i, result));
    merge();
    ready = true;
    page1 = Promise.resolve(current);
  } else {
    const page1Promises = sources.map((fetchPage, i) =>
      fetchPage(undefined, MAX)
        .then((result) => takeFirstPage(i, result))
        .catch(() => {
          exhausted[i] = true;
          items[i] = [];
          return items[i];
        }),
    );
    page1 = Promise.all(page1Promises).then(() => {
      merge();
      ready = true;
      return current;
    });
  }

  const fetchMore = (): Promise<void> => {
    if (inflight) return inflight;
    if (exhausted.every(Boolean)) return Promise.resolve();
    inflight = Promise.all(
      sources.map(async (fetchPage, i) => {
        if (exhausted[i]) return;
        try {
          const { items: v, nextPage } = await fetchPage(cursors[i], MAX);
          items[i] = [...items[i], ...v];
          cursors[i] = nextPage;
          if (!nextPage || v.length < MAX) exhausted[i] = true;
        } catch {
          exhausted[i] = true;
        }
      }),
    ).then(() => {
      merge();
      inflight = null;
    });
    return inflight;
  };

  let refreshing: Promise<void> | null = null;
  const refresh = (): Promise<void> => {
    if (refreshing) return refreshing;
    refreshing = page1
      .then(() =>
        Promise.all(
          sources.map(async (fetchPage, i) => {
            const depth = Math.max(items[i].length, MAX);
            const fresh: any[] = [];
            let cursor: string | undefined;
            let done = false;
            while (fresh.length < depth && !done) {
              try {
                const { items: v, nextPage } = await fetchPage(cursor, MAX);
                fresh.push(...v);
                cursor = nextPage;
                if (!nextPage || v.length < MAX) done = true;
              } catch {
                done = true;
                break;
              }
            }
            if (fresh.length === 0) return;
            items[i] = fresh;
            cursors[i] = cursor;
            exhausted[i] = done;
          }),
        ),
      )
      .then(() => {
        merge();
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  };

  return {
    page1,
    getCurrentItems: () => current,
    fetchMore,
    isReady: () => ready,
    isExhausted: () => exhausted.every(Boolean),
    isStale: (maxAgeMs: number) => Date.now() - lastLoaded > maxAgeMs,
    refresh,
  };
}

// The v3 videos index is not currently kept in sync with newly-ingested past
// streams. Use the v2 endpoint here, which has the complete current archive,
// and adapt its offset pagination to the cache's cursor interface.
const fetchVideoPage =
  (query: Record<string, any>): PageFetch =>
  (cursor, limit) => {
    const offset = cursor ? Number(cursor) : 0;
    return api
      .videos({ ...query, paginated: false, limit, offset })
      .then((res: any) => pageResult(res.data, offset, limit));
  };

// The cache for a list the server loaded the first pages of with the page (`bodies`, by org as
// `targets`), so the list goes on from them rather than loading them again.
export function primeHomeMultiOrgVideoCache(
  key: string,
  query: Record<string, any>,
  targets: string[],
  tab: number,
  bodies: any[],
) {
  if (dataCache.has(key)) return;
  const sources: PageFetch[] = targets.map((org) => fetchVideoPage({ ...query, org }));
  const initial = bodies.map((body) => pageResult(body, 0, MAX));
  dataCache.set(key, createCacheEntry(sources, tab === Tabs.ARCHIVE, initial));
}

export function ensureHomeMultiOrgVideoFetch(
  key: string,
  query: Record<string, any>,
  targets: string[],
  tab: number = Tabs.ARCHIVE,
) {
  if (dataCache.has(key)) return;
  const sources: PageFetch[] = targets.map((org) => fetchVideoPage({ ...query, org }));
  dataCache.set(key, createCacheEntry(sources, tab === Tabs.ARCHIVE));
}

export function ensureFavoritesVideoFetch(
  key: string,
  query: Record<string, any>,
  jwt: string,
  tab: number = Tabs.ARCHIVE,
) {
  if (dataCache.has(key) || !jwt) return;
  const source: PageFetch = (cursor, limit) => {
    const offset = cursor ? Number(cursor) : 0;
    return api
      .favoritesVideos(jwt, { ...query, paginated: false, limit, offset })
      .then((res: any) => {
        const items = extractItems(res.data);
        return { items, nextPage: items.length < limit ? undefined : String(offset + limit) };
      });
  };
  dataCache.set(key, createCacheEntry([source], tab === Tabs.ARCHIVE));
}
