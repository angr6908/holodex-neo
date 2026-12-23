"use client";

import { useTranslations } from "next-intl";
import { use, useCallback, useEffect, useMemo } from "react";
import { ChannelList } from "@/components/channel/ChannelList";
import { ChannelsSortControls, useChannelsView } from "@/components/channel/ChannelsControls";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { GenericListLoader } from "@/components/video/GenericListLoader";
import { api } from "@/lib/api";
import {
  CHANNELS_TABS,
  type ChannelsViewState,
  DEFAULT_CHANNEL_SORT,
  channelListPaths,
  channelsCacheKey,
  channelsPerPage,
  combineChannelPages,
} from "@/lib/channels-view";
import { localSortChannels } from "@/lib/functions";
import { useSwipeTabs } from "@/lib/hooks";
import { Heart, UserMinus } from "@/lib/icons";
import type { ApiSeed } from "@/lib/page-requests";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";

const Tabs = CHANNELS_TABS;

function ChannelsEmpty({ favorites }: { favorites: boolean }) {
  const t = useTranslations();
  return (
    <Empty className="py-24">
      <EmptyMedia variant="icon">
        {favorites ? <Heart className="h-6 w-6" /> : <UserMinus className="h-6 w-6" />}
      </EmptyMedia>
      <EmptyHeader>
        <EmptyDescription>
          {t(favorites ? "views.channels.favoritesAreEmpty" : "views.channels.blockedAreEmpty")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function emptyLocalList(
  category: number,
  favorites: any[] | undefined,
  blocked: any[] | undefined,
) {
  if (category === Tabs.FAVORITES && !favorites?.length) return "favorites";
  if (category === Tabs.BLOCKED && !blocked?.length) return "blocked";
  return null;
}

const NO_CHANNELS: any[] = [];

// Favorites and Blocked are listed from local state rather than loaded page by page.
function localChannels(category: number, favorites: any[], blocked: any[] | undefined) {
  if (category === Tabs.FAVORITES) return favorites;
  if (category === Tabs.BLOCKED) return blocked || [];
  return [];
}

// The first page of the list, for the list it was loaded for: as the server loaded it with the
// page (see app/page.tsx), or as a navigation to the page waited for it (see HomeClient).
export type ServerChannelList = { key: string } & (
  { seeds: ApiSeed[]; pages?: undefined } | { pages: any[][]; seeds?: undefined }
);

// `serverView`: the saved choices the server rendered with (the boot cookie's copy), which the
// first render uses so it matches the server's.
export function ChannelsPage({
  embedded = false,
  serverView,
  serverList,
}: {
  embedded?: boolean;
  serverView?: ChannelsViewState;
  serverList?: ServerChannelList | null;
}) {
  const app = useAppState();
  const t = useTranslations();
  // The view's choices: its category tabs are the nav's (see ChannelsNavControls), its sort and
  // layout controls over the list.
  const view = useChannelsView(serverView);
  const { scope, category, cardView, currentSort, setCategory } = view;
  const { selectedOrgs, singleOrg } = scope;
  const langsKey = app.settings.clipLangs.join(",");
  const groupKey = singleOrg ? "group" : "org";

  useEffect(() => {
    document.title = `${t("component.mainNav.channels")} - Holodex`;
  }, [t]);

  const swipeTabs = useSwipeTabs((d) => setCategory(Math.max(0, Math.min(3, category + d))));

  const { isLoggedIn, fetchFavorites } = app;
  useEffect(() => {
    if (category === Tabs.FAVORITES && isLoggedIn) fetchFavorites();
  }, [category, isLoggedIn, fetchFavorites]);

  const loadFn = useCallback(
    async (offset: number, limit: number) => {
      const sortQuery = currentSort!.query_value;
      const paths = channelListPaths(category, sortQuery, selectedOrgs, langsKey, offset, limit);
      if (!paths.length) return [];
      const pages = await Promise.all(
        paths.map((path) => api.channelsAt(path).then((r: any) => r.data)),
      );
      return combineChannelPages(sortQuery, pages);
    },
    [category, currentSort, langsKey, selectedOrgs],
  );

  const perPage = channelsPerPage(category);
  const cacheKey = channelsCacheKey(
    category,
    currentSort?.value || DEFAULT_CHANNEL_SORT,
    app.currentOrg.name,
    selectedOrgs,
    langsKey,
  );
  const serverPage = useServerChannelPage(serverList, cacheKey, currentSort?.query_value);
  const getServerPage = useCallback(
    (key: string, page: number) => (key === cacheKey && page === 1 ? serverPage : null),
    [cacheKey, serverPage],
  );
  const sortedFavs = useMemo(
    () => localSortChannels([...(app.favorites || [])], currentSort!.query_value),
    [app.favorites, currentSort],
  );
  const channelList = localChannels(category, sortedFavs, app.settings.blockedChannels);
  const grouped = currentSort?.value === "group" || currentSort?.value === "org";

  // Favorites and Blocked are the browser's own, so neither they nor the note that they're empty
  // are rendered before the page has read them (on the server and while hydrating).
  const localReady = app.hydrated;
  const empty = localReady
    ? emptyLocalList(category, app.favorites, app.settings.blockedChannels)
    : null;

  return (
    <section
      className={cn(
        "flex min-h-[70vh] flex-col",
        !embedded &&
          "mx-auto min-h-screen w-full max-w-[1600px] px-3 pb-10 pt-(--nav-total-height,120px) sm:px-5",
      )}
      onTouchStart={swipeTabs.onTouchStart}
      onTouchEnd={swipeTabs.onTouchEnd}
      data-embedded={embedded ? "true" : undefined}
    >
      {category !== Tabs.BLOCKED ? (
        <div className="mb-3 flex justify-end">
          <ChannelsSortControls
            sortValue={view.sortValue}
            sortOptions={view.sortOptions}
            ascending={currentSort?.query_value.order === "asc"}
            onSort={view.setSort}
            cardView={cardView}
            onCardView={view.setCardView}
          />
        </div>
      ) : null}
      <div>
        {category === Tabs.BLOCKED || category === Tabs.FAVORITES ? (
          <ChannelList
            channels={localReady ? channelList : NO_CHANNELS}
            windowKey={`local-${category}`}
            includeVideoCount
            grouped={grouped}
            groupKey={groupKey}
            cardView={cardView}
          />
        ) : (
          <GenericListLoader
            cacheKey={cacheKey}
            infiniteLoad
            perPage={perPage}
            loadFn={loadFn}
            getCachedPage={serverPage ? getServerPage : undefined}
          >
            {({ data, isLoading: lod }) => (
              <ChannelList
                channels={data}
                windowKey={cacheKey}
                loading={lod && !data.length}
                includeVideoCount
                grouped={grouped}
                groupKey={groupKey}
                cardView={cardView}
              />
            )}
          </GenericListLoader>
        )}
      </div>
      {empty ? <ChannelsEmpty favorites={empty === "favorites"} /> : null}
    </section>
  );
}

// The given first page for the list on screen, if it's of that list. The server's requests resolved
// before it rendered with them (see app/page.tsx), so reading them doesn't suspend.
function useServerChannelPage(
  serverList: ServerChannelList | null | undefined,
  cacheKey: string,
  sortQuery: Record<string, any> | undefined,
) {
  const matches = !!serverList && serverList.key === cacheKey && !!sortQuery;
  const pages = !matches
    ? null
    : (serverList.pages ?? serverList.seeds.map((seed) => use(seed.data) as any[] | null));
  // Combined once per server list: its seeds' data never changes.
  const shown = matches ? serverList : null;
  return useMemo(
    () =>
      shown && pages && sortQuery && pages.every(Array.isArray)
        ? combineChannelPages(sortQuery, pages as any[][])
        : null,
    [shown],
  );
}
