import { ALL_VTUBERS_ORG } from "@/lib/consts";
import type { VideoSearchQuery } from "@/lib/video-search";

// The search page's query (`?q=`, a CSV of filters), as a v3 video search: shared by the page and
// the server, which loads its first page with the page.

// The v3 sort for each sort the search filters offer.
const SEARCH_SORTS: Record<string, string> = {
  newest: "latest",
  oldest: "oldest",
  longest: "longest",
};

type SearchFilterItem = { type: string; value: string; text: string };

// The v3 search for the filters in the URL. Text matches titles only (the "title & desc" type
// is kept so existing search links still work), channel filters match VTuber channels only, and
// "All VTubers" among the orgs means no org filter.
function buildSearchQuery(items: SearchFilterItem[], sort: string, type: string): VideoSearchQuery {
  const titles: string[] = [];
  const q = {
    type: type === "all" ? ["stream", "clip"] : [type],
    vtuber: [] as string[],
    topic: [] as string[],
    org: [] as string[],
  };
  for (const item of items) {
    const text = String(item.text ?? "").trim();
    if (item.type === "title & desc" && text) titles.push(text);
    else if (item.type === "channel") q.vtuber.push(item.value);
    else if (item.type === "topic") q.topic.push(item.value);
    else if (item.type === "org" && !q.org.includes(item.value)) q.org.push(item.value);
  }
  if (q.org.includes(ALL_VTUBERS_ORG)) q.org = [];
  return {
    q: titles.length ? { ...q, search: titles.join(" ") } : q,
    sort: SEARCH_SORTS[sort] ?? SEARCH_SORTS.newest,
  };
}

export async function loadSearchQuery(query: string, sort: string, type: string) {
  const { csv2json } = await import("json-2-csv");
  return buildSearchQuery((await csv2json(query)) as SearchFilterItem[], sort, type);
}

// How many results a page of the search shows.
export const SEARCH_PAGE_LENGTH = 30;

// The key the page caches a search under, if `q` is long enough to search for.
export const searchCacheKeyFor = (q: string | null, sort: string, type: string) =>
  q && q.length >= 5 ? `search:v9:${type}:${sort}:${q}` : "";
