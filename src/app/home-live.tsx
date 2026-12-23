import { Fragment } from "react";
import { CARD_AVATAR_SIZE } from "@/components/channel/avatar-size";
import type { ServerChannelList } from "@/components/channel/ChannelsPage";
import {
  CHANNEL_LIST_FRESH_MS,
  CHANNEL_LIST_STALE_MS,
  channelsFirstPage,
} from "@/lib/channels-view";
import { ALL_VTUBERS_ORG, DEFAULT_ORG } from "@/lib/consts";
import { type AppBootState, HOME_TABS, type HomeUiState } from "@/lib/cookie-codec";
import { makeVideoFilter } from "@/lib/filter-videos";
import {
  getChannelPhoto,
  getChannelPhotoSrcSet,
  getLiveViewerCount,
  videoTemporalComparator,
} from "@/lib/functions";
import {
  HOME_LIVE_QUERY,
  homeLiveTargets,
  isLiveInWindow,
  type LiveListSeed,
  liveListOrgs,
  liveListPath,
} from "@/lib/live-list";
import {
  type ApiSeed,
  clipLangsOf,
  HOME_TAB_FRESH_MS,
  HOME_TAB_STALE_MS,
  homeTabVideosPath,
} from "@/lib/page-requests";
import { startApiSeed } from "@/lib/server/api-seed";
import { loadLiveList } from "@/lib/server/live-list";
import { getBreakpoint } from "@/lib/utils";
import { dedupeVideos, gridImageSizes, videoImageSet } from "@/lib/video-format";

// The home page's first screen is its live list, which the client could only request once its
// JavaScript had loaded and hydrated. A document request for the home page starts loading the
// list right away instead: the client uses it for its first request (see seedApiRequests), and
// the first rows' thumbnails are preloaded while the page's scripts are still loading.

// Rows of cards a first screen shows (or partly shows), for preloading their images.
const GRID_ROWS = 4;
const LIST_ROWS = 8;
// What the server knows of the viewer: nothing blocked, hidden or favorited.
const NO_VIEWER_STATE = {
  blockedChannelIDs: new Set<string>(),
  favoriteChannelIDs: new Set<string>(),
  ignoredTopicsSet: new Set<string>(),
  settings: { hiddenGroups: {} },
};

export type HomeLiveStart = {
  seeds: LiveListSeed[];
  // Whether the server renders the list's cards: the page opens to it and nothing the server
  // can't know (blocked channels, ignored topics, hidden groups) filters it.
  rendersCards: boolean;
  // Whether the first screen shows the list's thumbnails.
  showsThumbnails: boolean;
  targets: string[];
};

// Starts loading the first page of the archive or clips tab, when the page opens to one, for each
// org it shows (see home-video-loader): the client's first requests for the tab use them.
export function startHomeTab(boot: AppBootState, homeState: HomeUiState | null): ApiSeed[] {
  if (!homeState || homeState.isFavPage || homeState.viewMode !== "streams") return [];
  if (homeState.tab !== HOME_TABS.ARCHIVE && homeState.tab !== HOME_TABS.CLIPS) return [];
  // As the store has them: no orgs saved is the default org, and an empty selection all of them.
  const orgs = boot.selectedHomeOrgs?.filter(Boolean) ?? [DEFAULT_ORG];
  return (orgs.length ? orgs : [ALL_VTUBERS_ORG]).map((org) =>
    startApiSeed(
      homeTabVideosPath(homeState.tab, clipLangsOf(boot), org),
      HOME_TAB_FRESH_MS,
      HOME_TAB_STALE_MS,
      true,
    ),
  );
}

// Starts loading the first page of the channels view the home page opens to (as ChannelsPage
// would request it), or returns null when it opens to another view, or to favorite or blocked
// channels, which are listed from the browser's own state.
export function startHomeChannels(
  boot: AppBootState,
  homeState: HomeUiState | null,
): ServerChannelList | null {
  if (homeState?.viewMode !== "channels") return null;
  // Orgs as the store has them (see buildBootState).
  const first = channelsFirstPage(
    boot.channelsView,
    boot.selectedHomeOrgs?.filter(Boolean) ?? [DEFAULT_ORG],
    boot.currentOrg?.name || DEFAULT_ORG,
    clipLangsOf(boot).join(","),
  );
  if (!first) return null;
  return {
    key: first.key,
    seeds: first.paths.map((path) =>
      startApiSeed(path, CHANNEL_LIST_FRESH_MS, CHANNEL_LIST_STALE_MS),
    ),
  };
}

// Starts loading the live list the home page will show (as the store's fetchHomeLive would
// request it), or returns null when the page opens to favorites, which need the user's token.
export function startHomeLive(
  boot: AppBootState,
  homeState: HomeUiState | null,
): HomeLiveStart | null {
  const settings = boot.settings ?? {};
  if (homeState?.isFavPage ?? settings.defaultOpen === "favorites") return null;
  const targets = homeLiveTargets(boot.selectedHomeOrgs?.filter(Boolean) ?? [DEFAULT_ORG]);
  const seeds = liveListOrgs(targets).map((org) => {
    const path = liveListPath(org, HOME_LIVE_QUERY);
    return { path, data: loadLiveList(path) };
  });
  const showsList =
    (homeState?.viewMode ?? "streams") === "streams" &&
    (homeState?.tab ?? HOME_TABS.LIVE_UPCOMING) === HOME_TABS.LIVE_UPCOMING;
  return {
    seeds,
    rendersCards: showsList && !boot.filtersVideos,
    showsThumbnails: showsList && settings.homeViewMode !== "denseList",
    targets,
  };
}

// The cards the first screen shows: live streams by viewers, then upcoming ones, which the grid
// starts on a new row.
function firstScreenVideos(live: any[], upcoming: any[], columns: number, grid: boolean) {
  if (!grid) return [...live, ...upcoming].slice(0, LIST_ROWS);
  const liveRows = Math.ceil(live.length / columns);
  return [
    ...live.slice(0, GRID_ROWS * columns),
    ...upcoming.slice(0, Math.max(0, GRID_ROWS - liveRows) * columns),
  ];
}

// Once the list has loaded, preloads the thumbnails and channel avatars of the cards the first
// screen shows, filtered and laid out as ConnectedVideoList does.
export async function PreloadHomeLiveThumbnails({
  live,
  boot,
}: {
  live: HomeLiveStart;
  boot: AppBootState;
}) {
  let videos: any[];
  try {
    videos = (await Promise.all(live.seeds.map((s) => s.data))).flat();
  } catch {
    return null;
  }
  const settings = boot.settings ?? {};
  const gridSize = boot.currentGridSize ?? 1;
  const horizontal = settings.homeViewMode === "list";
  // Dense rows draw no thumbnails.
  const dense = settings.homeViewMode === "denseList";
  const breakpoint = getBreakpoint(boot.windowWidth ?? 1440);
  const columns = horizontal ? 1 : { xs: 1, sm: 2, md: 3, lg: 4, xl: 5 }[breakpoint] + gridSize;
  // The grid's columns at each width, as useListGeometry gives them to the cards.
  const sizes =
    horizontal || dense
      ? undefined
      : gridImageSizes({
          xs: 1 + gridSize,
          sm: 2 + gridSize,
          md: 3 + gridSize,
          lg: 4 + gridSize,
          xl: 5 + gridSize,
        });
  // As useListGeometry: cards get too narrow for an avatar in dense grids.
  const avatars = !(
    (breakpoint === "md" && gridSize > 1) ||
    ((breakpoint === "sm" || breakpoint === "xs") && gridSize > 0)
  );
  const shown = makeVideoFilter(NO_VIEWER_STATE, {
    forOrgs: live.targets,
    hideGroups: true,
    hideLive: settings.hideLive,
    hideUpcoming: settings.hideUpcoming,
  });
  const listed = dedupeVideos(videos).filter((v) => isLiveInWindow(v) && shown(v));
  const first = firstScreenVideos(
    listed
      .filter((v) => v.status === "live")
      .sort((a, b) => getLiveViewerCount(b) - getLiveViewerCount(a)),
    listed.filter((v) => v.status === "upcoming").sort(videoTemporalComparator),
    columns,
    !horizontal,
  );
  // Rendered as <link> elements rather than react-dom's preload(): hints issued after the
  // page's shell only reach the client in the RSC payload, too late for its scripts to matter.
  // Each preload mirrors its <img> (VideoThumbnail, ChannelImg) so the image is reused.
  return first.map((video) => {
    const { href, imageSrcSet, imageSizes } = videoImageSet(video, {
      horizontal,
      colSize: columns,
      sizes,
    });
    const channelId = avatars ? video.channel?.id : null;
    return (
      <Fragment key={video.id}>
        {href && !dense ? (
          <link
            rel="preload"
            as="image"
            href={href}
            imageSrcSet={imageSrcSet}
            imageSizes={imageSizes}
            fetchPriority="high"
          />
        ) : null}
        {channelId ? (
          <link
            rel="preload"
            as="image"
            href={getChannelPhoto(channelId)}
            imageSrcSet={getChannelPhotoSrcSet(channelId)}
            imageSizes={`${CARD_AVATAR_SIZE}px`}
          />
        ) : null}
      </Fragment>
    );
  });
}
