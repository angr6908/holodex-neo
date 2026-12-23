"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { ApiErrorMessage } from "@/components/common/ApiErrorMessage";
import { ConnectedVideoList, type ServerTab } from "@/components/video/ConnectedVideoList";
import { hasCachedList } from "@/components/video/GenericListLoader";
import { Button } from "@/components/ui/button";
import { api, seedApiRequests } from "@/lib/api";
import type { ApiSeed } from "@/lib/page-requests";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import { openUserMenu, readJSON } from "@/lib/browser";
import { HOME_TABS as Tabs } from "@/lib/cookie-codec";
import { useDeferredCallbacks, useSwipeTabs } from "@/lib/hooks";
import { Heart } from "@/lib/icons";
import type { ServerChannelList } from "@/components/channel/ChannelsPage";
import { CHANNELS_VIEW_KEY, type ChannelsViewState, channelsFirstPage } from "@/lib/channels-view";
import { navigationWait } from "@/lib/navigation-wait";
import { type LiveListSeed, mergeLiveLists, type ServerLiveList } from "@/lib/live-list";
import { useWarmWhenSettled } from "@/lib/lazy";
import { useAppState } from "@/lib/store";

// The channels view's code loads when it is first shown; the server renders it when the page
// opens to it, and preloads its code with the page's. The import is written out in dynamic(), as
// that's how Next sees which code to preload. The warming import is in this file too: from
// lib/lazy, Turbopack built the view into a second chunk (12KB downloaded again on the switch);
// from here the two share it, apart from next/dynamic's own 148-byte module. Check the build's
// loaders after moving either.
const ChannelsPage = dynamic(() =>
  import("@/components/channel/ChannelsPage").then((m) => m.ChannelsPage),
);
const loadChannelsPage = () => import("@/components/channel/ChannelsPage");

const PAGE_CLASS =
  "mx-auto flex min-h-screen w-full max-w-[1600px] flex-col px-5 pb-10 pt-[calc(var(--nav-header-height,56px)+0.75rem)] sm:px-8 lg:px-10 xl:px-12";

// What the page shows while the server waits for the live list (see app/page.tsx).
// A client-side navigation to home in its channels view waits for the view's first page, unless
// the session has the list, keeping the page being left on screen meanwhile (see navigationWait).
// Here rather than in the view, whose code loads apart: suspending in there would show its
// loading boundary, which is empty, rather than keep the page being left.
// The channels view, waiting as it opens for its first page when the server didn't render it: on a
// client-side navigation to home, and on a switch from the videos (a transition, see MainNav), so
// it appears whole, with the page being left (or the videos) on screen meanwhile.
function ChannelsView({
  serverView,
  serverChannels,
  navigated,
}: {
  serverView?: ChannelsViewState;
  serverChannels: ServerChannelList | null;
  navigated: boolean;
}) {
  const app = useAppState();
  const waited = useNavigationChannels(!serverChannels && (navigated || app.hydrated));
  return <ChannelsPage embedded serverView={serverView} serverList={serverChannels ?? waited} />;
}

function useNavigationChannels(wanted: boolean): ServerChannelList | null {
  const app = useAppState();
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
  }, []);
  const first =
    wanted && !shown.current
      ? channelsFirstPage(
          readJSON(CHANNELS_VIEW_KEY, undefined),
          app.selectedHomeOrgs,
          app.currentOrg.name,
          app.settings.clipLangs.join(","),
        )
      : null;
  // Whether it waits is decided once, as it mounts: React replays a render that waited once the
  // wait is over, and a replay that then skipped it (what it waited for at hand by then) ran its
  // later hooks as updates of a first render, which throws (React error #467).
  const [channelsWaiting] = useState(() =>
    first && !hasCachedList(first.key)
      ? navigationWait(first.key, () =>
          Promise.all(first.paths.map((path) => api.channelsAt(path).then((r: any) => r.data))),
        )
      : null,
  );
  const pages = first && channelsWaiting ? use(channelsWaiting) : undefined;
  // Kept, so the view keeps the same first page.
  const [waited] = useState(() =>
    first && pages?.every(Array.isArray) ? { key: first.key, pages: pages as any[][] } : null,
  );
  return waited;
}

// What shows while the server waits for the list: its place, empty until it comes.
// Content that arrives into it is new content below what is shown; placeholders (a notice,
// skeleton cards) that turned into it showed for the rest of a cold wait (0.3-1.2s on the API) and
// then changed, where content that comes once doesn't.
export function HomeWaiting() {
  return <section className={PAGE_CLASS} />;
}

const serverLists = new WeakMap<LiveListSeed[], any[]>();

// The live list the server rendered the page with, from the seeds it loaded it into: they have
// resolved by the time the page renders with it.
function serverLiveVideos(seeds: LiveListSeed[]) {
  let videos = serverLists.get(seeds);
  if (!videos) {
    const lists: any[][] = [];
    for (const seed of seeds) lists.push(use(seed.data));
    videos = mergeLiveLists(lists);
    serverLists.set(seeds, videos);
  }
  return videos;
}

export function HomeClient({
  liveSeeds,
  tabSeeds,
  serverLive = null,
  serverTab = null,
  channelsView,
  serverChannels = null,
  navigated = false,
}: {
  liveSeeds?: LiveListSeed[] | null;
  // The first requests of the archive or clips tab the page opens to, if the server started them.
  tabSeeds?: ApiSeed[];
  serverLive?: ServerLiveList | null;
  // Those requests, loaded, when the server renders the tab's cards with them.
  serverTab?: ServerTab | null;
  // The channels view's saved choices, and its first page, if the server loaded it.
  channelsView?: ChannelsViewState;
  serverChannels?: ServerChannelList | null;
  // Whether the page was reached by a client-side navigation.
  navigated?: boolean;
}) {
  const app = useAppState();
  const t = useTranslations();
  const defer = useDeferredCallbacks();
  const { viewMode, isFavPage, tab } = app.homeNav as {
    viewMode: "streams" | "channels";
    isFavPage: boolean;
    tab: number;
  };
  // The Channels tab is in this page's nav: its view opens at once when chosen.
  useWarmWhenSettled(loadChannelsPage, viewMode !== "channels");
  const prevNav = useRef({ viewMode, isFavPage, tab });
  const lastLogoTrigger = useRef<number | null>(null);

  const hasError = isFavPage ? app.favoritesError : app.homeError;

  function init(updateFavs = false, favOverride = isFavPage) {
    if (favOverride) {
      if (updateFavs) app.fetchFavorites();
      if (app.favoriteChannelIDs.size > 0 && app.isLoggedIn)
        app.fetchFavoritesLive({ force: updateFavs || app.favoritesLive.length === 0, minutes: 2 });
    }
    // The home list refreshes once it is two minutes old, or has nothing yet; one the server
    // rendered the page with counts as loaded when the server loaded it (see adoptHomeLive).
    else app.fetchHomeLive({ force: app.homeLive.length === 0, minutes: 2 });
  }

  function setTab(next: number) {
    if (next !== tab) app.setHomeNav({ tab: next });
  }

  const swipeTabs = useSwipeTabs((d) => setTab(Math.max(0, Math.min(2, tab + d))));
  const switchToChannels = () => app.setHomeNav({ viewMode: "channels" });

  // Store reads/actions used by the effects below; they should not re-run the effects.
  const refresh = useEffectEvent((updateFavs: boolean, favOverride?: boolean) =>
    init(updateFavs, favOverride),
  );
  const showArchiveTab = useEffectEvent(() => setTab(Tabs.ARCHIVE));

  // The live list the server started loading with the page answers the first request for it.
  // A layout effect, so it is in place before the effects below make that request.
  useLayoutEffect(() => {
    seedApiRequests(liveSeeds);
    seedApiRequests(tabSeeds);
  }, [liveSeeds, tabSeeds]);

  // The list the server rendered the cards from becomes the store's, if it is newer; until then
  // the list shows it (see ConnectedVideoList).
  const serverVideos = serverLive && liveSeeds ? serverLiveVideos(liveSeeds) : null;
  const adoptServerLive = useEffectEvent(() => {
    if (serverVideos && serverLive) app.adoptHomeLive(serverVideos, serverLive);
  });
  useEffect(() => adoptServerLive(), [serverVideos]);

  // (Users who open to multiview are redirected by the server page before this renders.)
  useEffect(() => {
    if (app.hydrated) refresh(true);
  }, [app.hydrated]);

  // React to nav-state changes (from the nav bar or the local controls): scroll back to the
  // top, and refetch when the favorites/home context flips.
  useEffect(() => {
    const prev = prevNav.current;
    prevNav.current = { viewMode, isFavPage, tab };
    if (prev.viewMode === viewMode && prev.isFavPage === isFavPage && prev.tab === tab) return;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    if (prev.isFavPage !== isFavPage) defer(() => refresh(true, isFavPage));
  }, [viewMode, isFavPage, tab, defer]);

  useEffect(() => {
    document.title = isFavPage ? `${t("component.mainNav.favorites")} - Holodex` : "Holodex";
  }, [isFavPage, t]);
  // Refresh the favorites list when the set of favorite channels changes.
  const refreshFavorites = useEffectEvent(() => {
    if (isFavPage) init(false);
  });
  const favoriteCount = app.favoriteChannelIDs.size;
  useEffect(() => {
    refreshFavorites();
  }, [favoriteCount]);
  useEffect(() => {
    if (app.settings.hideLive && app.settings.hideUpcoming && tab === Tabs.LIVE_UPCOMING)
      showArchiveTab();
  }, [app.settings.hideLive, app.settings.hideUpcoming, tab]);

  const handleLogoTrigger = useEffectEvent((tr: NonNullable<typeof app.reloadTrigger>) => {
    lastLogoTrigger.current = tr.timestamp;
    void app.reloadCurrentPage({ ...tr, consumed: true });
    const fav = tr.defaultOpen === "favorites";
    app.setHomeNav({ viewMode: "streams", isFavPage: fav, tab: Tabs.LIVE_UPCOMING });
    // Scroll and refetch once the nav change has rendered.
    defer(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      if (fav) {
        app.fetchFavorites();
        if (app.favoriteChannelIDs.size > 0 && app.isLoggedIn)
          app.fetchFavoritesLive({ force: true, minutes: 2 });
      } else app.fetchHomeLive({ force: true, fresh: true, minutes: 2 });
    });
  });
  useEffect(() => {
    const tr = app.reloadTrigger;
    if (!tr || tr.consumed || tr.source !== "logo-home" || lastLogoTrigger.current === tr.timestamp)
      return;
    handleLogoTrigger(tr);
  }, [app.reloadTrigger]);

  return (
    <section
      className={PAGE_CLASS}
      onTouchStart={swipeTabs.onTouchStart}
      onTouchEnd={swipeTabs.onTouchEnd}
    >
      {viewMode === "streams" ? (
        <>
          {isFavPage && !(app.isLoggedIn && app.favoriteChannelIDs.size > 0) ? (
            <Empty className="py-24">
              <EmptyMedia variant="icon">
                <Heart className="h-6 w-6" />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyDescription>
                  <span
                    dangerouslySetInnerHTML={{ __html: t.raw("views.favorites.promptForAction") }}
                  />
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  onClick={() => (app.isLoggedIn ? switchToChannels() : openUserMenu())}
                >
                  {app.isLoggedIn
                    ? t("views.favorites.manageFavorites")
                    : t("component.mainNav.login")}
                </Button>
              </EmptyContent>
            </Empty>
          ) : null}
          {hasError ? <ApiErrorMessage /> : null}
          <ConnectedVideoList
            isFavPage={isFavPage}
            tab={tab}
            isActive
            serverVideos={serverVideos}
            serverLive={serverLive}
            serverTab={serverTab}
          />
        </>
      ) : (
        <ChannelsView
          serverView={channelsView}
          serverChannels={serverChannels}
          navigated={navigated}
        />
      )}
    </section>
  );
}
