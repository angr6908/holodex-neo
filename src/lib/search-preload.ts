import { api } from "@/lib/api";
import { searchTypeFromParams } from "@/lib/functions";
import { loadSearchQuery, SEARCH_PAGE_LENGTH } from "@/lib/search-query";

// Starts the request for the first page of results a search's URL (from buildSearchUrl) shows, as
// the search page makes it (see SearchResults), so that it runs alongside the navigation rather
// than after the page has arrived: the page's own request then shares it (api.searchVideo). A
// search in several orgs goes through another route, left to the page.
export function preloadSearch(url: string) {
  const params = new URL(url, location.origin).searchParams;
  const q = params.get("q");
  if (!q || q.length < 5 || Number(params.get("page") || 1) !== 1) return;
  void loadSearchQuery(q, params.get("sort") || "newest", searchTypeFromParams(params))
    .then((query) =>
      query.q.org.length > 1 ? null : api.searchVideo(query, 0, SEARCH_PAGE_LENGTH),
    )
    .catch(() => {});
}
