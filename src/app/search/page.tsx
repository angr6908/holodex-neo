import { searchTypeFromParams } from "@/lib/functions";
import { loadSearchQuery, SEARCH_PAGE_LENGTH, searchCacheKeyFor } from "@/lib/search-query";
import { within } from "@/lib/server/api-seed";
import { Awaiting, markSettled, settledWith } from "@/lib/server/in-hand";
import { readBootState } from "@/lib/server/boot-state";
import { cachedVideoSearch } from "@/lib/server/video-search";
import { type VideoSearchPage, videoSearchBody, videoSearchPage } from "@/lib/video-search";
import { SearchResults, SearchWaiting } from "./search-page";

// Opening a search loads the page of results the URL is on with the page, which goes out once it has, so the first
// paint shows the results. (A search in several orgs merges one search per org, which the page
// does itself; so does a client-side navigation, which renders at once.)
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, { isDocumentRequest }] = await Promise.all([searchParams, readBootState()]);
  const get = (name: string) => {
    const value = params[name];
    return (Array.isArray(value) ? value[0] : value) ?? null;
  };
  const q = get("q");
  const sort = get("sort") || "newest";
  const type = searchTypeFromParams({ get });
  const key = searchCacheKeyFor(q, sort, type);
  if (!isDocumentRequest || !key) return <SearchResults />;
  // As the list's parsePage has it.
  const pageNumber = Math.max(1, Number.parseInt(get("page") || "1", 10) || 1);
  const page = keptPage(`${key}|${pageNumber}`, () => loadPage(q!, sort, type, pageNumber));
  return (
    <Awaiting data={[page]} fallback={<SearchWaiting />}>
      <LoadedSearch searchKey={key} pageNumber={pageNumber} page={page} />
    </Awaiting>
  );
}

async function LoadedSearch({
  searchKey,
  pageNumber,
  page,
}: {
  searchKey: string;
  pageNumber: number;
  page: Promise<VideoSearchPage | null>;
}) {
  const loaded = await within(page);
  return (
    <SearchResults
      serverPage={loaded ? { key: searchKey, number: pageNumber, page: loaded } : undefined}
    />
  );
}

// Pages of results the server loaded, by search and page, to render the same page again (a reload,
// opening it again, a link to it) at once; concurrent requests share one load.
const PAGE_FRESH_MS = 60_000;
const MAX_PAGES = 200;
const pages = new Map<string, { at: number; page: Promise<VideoSearchPage | null> }>();

function keptPage(key: string, load: () => Promise<VideoSearchPage | null>) {
  const hit = pages.get(key);
  if (hit && Date.now() - hit.at < PAGE_FRESH_MS) return hit.page;
  const page = markSettled(load());
  pages.delete(key);
  pages.set(key, { at: Date.now(), page });
  void page.then((value) => {
    if (value == null) pages.delete(key);
    else pages.set(key, { at: Date.now(), page: settledWith(value) });
  });
  if (pages.size > MAX_PAGES) pages.delete(pages.keys().next().value!);
  return page;
}

// A page of the search's results, as the list would request it, or null if the search is in
// several orgs or fails.
async function loadPage(q: string, sort: string, type: string, pageNumber: number) {
  try {
    const query = await loadSearchQuery(q, sort, type);
    if (query.q.org.length > 1) return null;
    const offset = (pageNumber - 1) * SEARCH_PAGE_LENGTH;
    const body = videoSearchBody(query, offset, SEARCH_PAGE_LENGTH);
    if (!body) return null;
    const data = await cachedVideoSearch(JSON.stringify(body));
    return data == null ? null : videoSearchPage(data);
  } catch {
    return null;
  }
}
