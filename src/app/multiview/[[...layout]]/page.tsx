import { headers } from "next/headers";
import { ALL_VTUBERS_ORG, DEFAULT_ORG } from "@/lib/consts";
import { HOME_LIVE_QUERY, liveListOrgs, liveListPath } from "@/lib/live-list";
import { cellVideoPaths, decodeLayout } from "@/lib/mv-utils";
import { MULTIVIEW_LIVE_QUERY, VIDEO_FRESH_MS, VIDEO_STALE_MS } from "@/lib/page-requests";
import { startApiSeed } from "@/lib/server/api-seed";
import { readBootState } from "@/lib/server/boot-state";
import { cachedLiveList, loadLiveList } from "@/lib/server/live-list";
import { MultiViewPage } from "./multiview-page";

// iPhones, which their user agent names, are the browsers without the fullscreen API (see
// useCanFullscreen). Opening the page renders the live bar with the server's live lists, if it
// has them for the orgs the bar opens to (see VideoSelector's useSelectedOrg): home's ask for the
// same videos. Otherwise the page starts the bar's requests, which it would only make once it had
// loaded and hydrated; and, for a layout in the URL, its videos' data, which names the cells'
// channels.
export default async function Page({ params }: { params: Promise<{ layout?: string[] }> }) {
  const [requestHeaders, { layout }, { boot, isDocumentRequest }] = await Promise.all([
    headers(),
    params,
    readBootState(),
  ]);
  const userAgent = requestHeaders.get("user-agent") || "";
  let seeds;
  let initialLive;
  if (isDocumentRequest) {
    const orgs = boot.selectedHomeOrgs?.filter(Boolean) ?? [DEFAULT_ORG];
    // Cached lists are taken as they are, as home does (its are for the same videos); loading the
    // bar's own refreshes it, from the server's live-list cache, which the page's own requests
    // (through the API proxy, with viewer counts) would get too.
    const lists = liveListOrgs(orgs.length ? orgs : [ALL_VTUBERS_ORG]).map((org) => {
      const path = liveListPath(org, MULTIVIEW_LIVE_QUERY);
      const cached = cachedLiveList(path) ?? cachedLiveList(liveListPath(org, HOME_LIVE_QUERY));
      return { path, cached, data: loadLiveList(path).catch(() => null) };
    });
    // The bar leaves out the videos in the layout, which the server doesn't know for a stored one
    // (the URL's it does), and the videos the visitor's filters hide, which the boot cookie
    // doesn't carry.
    const rendersBar = !boot.multiviewLayout && !boot.filtersVideos && lists.every((l) => l.cached);
    if (rendersBar) initialLive = lists.flatMap((l) => l.cached!);
    else seeds = lists.map(({ path, data }) => ({ path, data }));
    // A stored layout makes the page ask before it takes the URL's, which waits for an answer.
    if (layout?.length && !boot.multiviewLayout)
      (seeds ??= []).push(
        ...routeLayoutPaths(layout).map((path) =>
          startApiSeed(path, VIDEO_FRESH_MS, VIDEO_STALE_MS),
        ),
      );
  }
  return (
    <MultiViewPage
      fullscreen={!/iPhone|iPod/.test(userAgent)}
      seeds={seeds}
      storedLayout={!!boot.multiviewLayout}
      initialLive={initialLive}
    />
  );
}

// The video data requests for the layout in the URL, as the page decodes it.
function routeLayoutPaths(parts: string[]) {
  try {
    let raw = parts.join("/");
    try {
      raw = decodeURIComponent(raw);
    } catch {}
    return cellVideoPaths(decodeLayout(raw).content).map((batch) => batch.path);
  } catch {
    return [];
  }
}
