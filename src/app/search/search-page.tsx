"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo } from "react";
import { Empty, EmptyDescription, EmptyMedia } from "@/components/ui/empty";
import { GenericListLoader } from "@/components/video/GenericListLoader";
import { VideoCardList } from "@/components/video/VideoCardList";
import { api } from "@/lib/api";
import { searchTypeFromParams } from "@/lib/functions";
import { Search } from "@/lib/icons";
import { videoStartTimestamp } from "@/lib/video-format";
import { loadSearchQuery, SEARCH_PAGE_LENGTH, searchCacheKeyFor } from "@/lib/search-query";
import {
  VIDEO_SEARCH_MAX_LIMIT,
  type VideoSearchPage,
  type VideoSearchQuery,
} from "@/lib/video-search";

const pageLength = SEARCH_PAGE_LENGTH;
const ORG_SOURCE_BATCH_SIZE = VIDEO_SEARCH_MAX_LIMIT;

type OrgSource = {
  chunks: Map<number, VideoSearchPage>;
  items: any[];
  exhausted: boolean;
  unavailable: boolean;
};

// Pages of a search in several orgs. v3 would match only videos involving every listed org, so
// each org is searched on its own and the results merged, newest/oldest/longest first. Pages load
// on demand; the list loader preloads the next page.
function createOrgSearch(query: VideoSearchQuery, sort: string) {
  const orgSources = new Map<string, OrgSource>(
    (query.q.org as string[]).map((org) => [
      org,
      { chunks: new Map(), items: [], exhausted: false, unavailable: false },
    ]),
  );
  const pendingOrgRequests = new Map<string, Promise<void>>();

  const rebuildOrgSource = (source: OrgSource) => {
    const items: any[] = [];
    let expectedOffset = 0;
    let total: number | null = null;
    let exhausted = source.unavailable;
    const chunks = [...source.chunks.entries()].sort(([a], [b]) => a - b);
    for (const [offset, page] of chunks) {
      if (offset !== expectedOffset) break;
      items.push(...page.items);
      if (page.total !== null) total = page.total;
      expectedOffset += page.items.length;
      if (
        !exhausted &&
        (page.items.length === 0 ||
          (total !== null ? items.length >= total : page.items.length < ORG_SOURCE_BATCH_SIZE))
      ) {
        exhausted = true;
        break;
      }
    }
    source.items = items;
    source.exhausted = exhausted;
  };

  const startOrgBatch = (requests: Array<{ org: string; offset: number }>) => {
    const keys = requests.map(({ org, offset }) => `${org}:${offset}`);
    let tracked: Promise<void>;
    tracked = api
      .searchVideoByOrgs(query, requests, ORG_SOURCE_BATCH_SIZE)
      .then((response) => {
        for (const result of response.data?.results || []) {
          const source = orgSources.get(String(result.org || ""));
          if (!source) continue;
          if (result.failed) source.unavailable = true;
          else source.chunks.set(Math.max(0, Number(result.offset) || 0), result.data);
          rebuildOrgSource(source);
        }
      })
      .finally(() => {
        for (const key of keys) {
          if (pendingOrgRequests.get(key) === tracked) pendingOrgRequests.delete(key);
        }
      });
    for (const key of keys) pendingOrgRequests.set(key, tracked);
    return tracked;
  };

  // Loads until every org has `required` results or no more; a batch already on its way for an
  // org (say, the preloaded next page) is awaited rather than requested again.
  const ensureOrgResults = async (required: number) => {
    while (true) {
      const waiters: Promise<void>[] = [];
      const requests: Array<{ org: string; offset: number }> = [];
      for (const [org, source] of orgSources) {
        if (source.exhausted || source.items.length >= required) continue;
        const pending = pendingOrgRequests.get(`${org}:${source.items.length}`);
        if (pending) waiters.push(pending);
        else requests.push({ org, offset: source.items.length });
      }
      if (requests.length) waiters.push(startOrgBatch(requests));
      if (!waiters.length) return;
      await Promise.all(waiters);
    }
  };

  const mergeResults = () => {
    const uniqueItems: any[] = [];
    const seen = new Set<string>();
    for (const source of orgSources.values()) {
      for (const item of source.items) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        uniqueItems.push(item);
      }
    }
    return uniqueItems
      .map((item, index) => ({
        item,
        index,
        id: String(item.id),
        startTime: videoStartTimestamp(item),
      }))
      .sort((a, b) => {
        if (sort === "longest") {
          return (
            (Number(b.item.duration) || 0) - (Number(a.item.duration) || 0) ||
            b.id.localeCompare(a.id) ||
            a.index - b.index
          );
        }
        if (sort === "oldest") {
          return a.startTime - b.startTime || a.id.localeCompare(b.id) || a.index - b.index;
        }
        return b.startTime - a.startTime || b.id.localeCompare(a.id) || a.index - b.index;
      })
      .map(({ item }) => item);
  };

  return async (offset: number, limit: number) => {
    const pageEnd = offset + limit;
    let requiredPerOrg = pageEnd;
    let merged: any[] = [];
    let exhausted = false;
    do {
      await ensureOrgResults(requiredPerOrg);
      merged = mergeResults();
      exhausted = [...orgSources.values()].every((source) => source.exhausted);
      requiredPerOrg += ORG_SOURCE_BATCH_SIZE;
    } while (merged.length < pageEnd && !exhausted);
    return {
      items: merged.slice(offset, pageEnd),
      total: exhausted ? merged.length : Math.max(merged.length + limit, offset + limit * 2),
      offset,
    };
  };
}

const SECTION_CLASS =
  "mx-auto min-h-screen w-full max-w-[1600px] px-5 pb-10 pt-[calc(var(--nav-total-height,120px)+0.75rem)] sm:px-8 lg:px-10 xl:px-12";

// What shows while the server waits for the results: their place, empty until they come.
// Content that arrives into it is new content below what is shown; placeholders (a notice,
// skeleton cards) that turned into it showed for the rest of a cold wait (0.3-1.2s on the API) and
// then changed, where content that comes once doesn't.
export function SearchWaiting() {
  return <section className={SECTION_CLASS} />;
}

// `serverPage`: the page of results the URL was on, if the server loaded it with the page, under
// the key the page caches the search under (see page.tsx); the list shows it while it's that
// search's page.
export function SearchResults({
  serverPage,
}: {
  serverPage?: { key: string; number: number; page: VideoSearchPage };
}) {
  const searchParams = useSearchParams();
  const t = useTranslations();
  const executedQuery = searchParams.get("q");
  const filterSort = searchParams.get("sort") || "newest";
  const filterType = searchTypeFromParams(searchParams);
  const searchCacheKey = searchCacheKeyFor(executedQuery, filterSort, filterType);
  const firstPage = useCallback(
    (key: string, page: number, limit: number) =>
      serverPage && serverPage.key === key && serverPage.number === page
        ? { ...serverPage.page, offset: (page - 1) * limit }
        : undefined,
    [serverPage],
  );

  useEffect(() => {
    document.title = executedQuery ? "Search Results - Holodex" : "Search - Holodex";
  }, [executedQuery]);

  const searchVideo = useMemo(() => {
    if (!executedQuery || executedQuery.length < 5) return null;
    let queryPromise: ReturnType<typeof loadSearchQuery> | null = null;
    let orgSearch: ReturnType<typeof createOrgSearch> | null = null;
    return async (offset: number, limit: number) => {
      const query = await (queryPromise ??= loadSearchQuery(executedQuery, filterSort, filterType));
      if (query.q.org.length > 1) {
        orgSearch ??= createOrgSearch(query, filterSort);
        return orgSearch(offset, limit);
      }
      return { ...(await api.searchVideo(query, offset, limit)), offset };
    };
  }, [executedQuery, filterSort, filterType]);

  return (
    <section className={SECTION_CLASS}>
      {searchVideo === null ? (
        <Empty className="relative z-0 flex-none gap-2 rounded-none px-0 py-16 md:px-0 md:py-16">
          <EmptyMedia className="mb-0 text-muted-foreground">
            <Search className="h-8 w-8" />
          </EmptyMedia>
          <EmptyDescription className="leading-normal text-muted-foreground">
            {t("views.search.useSearchBar")}
          </EmptyDescription>
        </Empty>
      ) : (
        <GenericListLoader
          key={searchCacheKey}
          cacheKey={searchCacheKey}
          keepPreviousData
          paginate
          preloadAdjacent
          perPage={pageLength}
          loadFn={searchVideo}
          getCachedPage={firstPage}
        >
          {({ data, isLoading }) => (
            <div className="relative z-0 px-2">
              <VideoCardList
                videos={data}
                includeChannel
                displayStartTime
                cols={{ xs: 1, sm: 3, md: 4, lg: 5, xl: 6 }}
                className={isLoading && data.length === 0 ? "hidden" : undefined}
              />
            </div>
          )}
        </GenericListLoader>
      )}
    </section>
  );
}
