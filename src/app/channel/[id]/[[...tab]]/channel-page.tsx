"use client";

import linkifyHtml from "linkify-html";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { use, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { GenericListLoader, hasCachedPage, parsePage } from "@/components/video/GenericListLoader";
import { SkeletonCardList } from "@/components/video/SkeletonCardList";
import { VideoCardList } from "@/components/video/VideoCardList";
import { api, seedApiRequests } from "@/lib/api";
import {
  type ApiSeed,
  CHANNEL_VIDEOS_PER_PAGE,
  channelTab,
  channelVideosQuery,
} from "@/lib/page-requests";
import { useAppState } from "@/lib/store";
import { channelDisplayName, escapePlainText } from "@/lib/video-format";
import { channelVideosRequest } from "@/lib/channel-requests";
import { useChannel } from "../channel-shell";

// A page of videos the server loaded: the request and its response.
export type ServerVideos = { path: string; data: unknown };

const TAB_CLASS = "min-h-[85vh] py-3";

// The grid's columns at each grid size.
function useColumns() {
  const gs = useAppState().currentGridSize;
  return { xs: 1 + gs, sm: 2 + gs, md: 3 + gs, lg: 4 + gs, xl: 5 + gs };
}

// What shows while the server waits for the tab's videos: their place, empty until they come.
// Content that arrives into it is new content below what is shown; placeholders (a notice,
// skeleton cards) that turned into it showed for the rest of a cold wait (0.3-1.2s on the API) and
// then changed, where content that comes once doesn't.
export function ChannelTabWaiting() {
  return <div className={TAB_CLASS} />;
}

// The tab's content, below the channel's header (see ../layout). `serverVideos`: the videos the
// server loaded with the page; else `seed`, their request, if the server started it; neither on a
// client-side navigation, which waits for them (see ChannelVideos).
export function ChannelTabContent({
  seed,
  serverVideos,
  navigated = false,
}: {
  seed?: ApiSeed;
  serverVideos?: ServerVideos;
  navigated?: boolean;
}) {
  const params = useParams<{ id: string; tab?: string[] }>();
  const tab = channelTab(params.tab?.[0]);
  // A layout effect, so the seed is in place before the list's effects make its request.
  useLayoutEffect(() => {
    if (seed) seedApiRequests([seed]);
  }, [seed]);
  return (
    <div className={TAB_CLASS}>
      {tab === "about" ? (
        <ChannelAbout />
      ) : (
        <ChannelVideos tab={tab} id={params.id} serverVideos={serverVideos} navigated={navigated} />
      )}
    </div>
  );
}

// A client-side navigation waits for the first page of videos, unless the list has it at hand,
// keeping the page being left on screen meanwhile (see navigationWait).
function ChannelVideos({
  tab,
  id,
  serverVideos,
  navigated,
}: {
  tab: "videos" | "clips" | "collabs";
  id: string;
  serverVideos?: ServerVideos;
  navigated: boolean;
}) {
  const { channel, sortOrder } = useChannel();
  const app = useAppState();
  const t = useTranslations();
  const clipLangsKey = app.settings.clipLangs.join(",");
  const cols = useColumns();
  const hasCh = tab === "clips" || tab === "collabs";
  // Until the channel loads, it's taken not to be a subber's (whose lists are requested without
  // filters), so the list loads once, rather than again when the channel turns out ordinary. The
  // server, starting the first page with the page, takes it the same way.
  const isSubber = channel?.type === "subber";
  const cacheKey = `channel-videos-${id}-${tab}-${sortOrder}-${clipLangsKey}-${isSubber}`;
  const routePage = parsePage(useSearchParams().get("page"));
  const first = channelVideosRequest(id, tab, {
    clipLangs: clipLangsKey,
    isSubber,
    sortOrder,
    page: routePage,
  });
  // Only the navigation waits: once on screen, the list shows its placeholders while it loads.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
  }, []);
  // Whether it waits is decided once, as it mounts: React replays a render that waited once the
  // wait is over, and a replay that then skipped it (what it waited for at hand by then) ran its
  // later hooks as updates of a first render, which throws (React error #467).
  const [videosWaiting] = useState(() =>
    navigated && !serverVideos && !hasCachedPage(cacheKey, routePage) ? first.wait() : null,
  );
  const waited = videosWaiting && !shown.current ? use(videosWaiting) : undefined;
  // Kept, so the list keeps the same source of its first page.
  const [waitedVideos] = useState(() =>
    waited === undefined ? undefined : { path: first.path, data: waited },
  );
  const pageVideos = serverVideos ?? waitedVideos;

  const loadFn = useCallback(
    async (offset: number, limit: number) => {
      const query = channelVideosQuery({
        tab,
        clipLangs: clipLangsKey,
        isSubber,
        sortOrder,
        offset,
        limit,
      });
      const res = await api.channelVideos(id, { type: tab, query });
      return res.data;
    },
    [isSubber, clipLangsKey, id, sortOrder, tab],
  );
  // The first page the server rendered the page with, or the navigation waited for, for as long
  // as it is the one asked for (the same request), so the list shows its cards at once.
  const serverPage = useCallback(
    (_key: string, page: number) => {
      if (!pageVideos) return undefined;
      const { path } = channelVideosRequest(id, tab, {
        clipLangs: clipLangsKey,
        isSubber,
        sortOrder,
        page,
      });
      return path === pageVideos.path ? pageVideos.data : undefined;
    },
    [pageVideos, isSubber, clipLangsKey, id, sortOrder, tab],
  );

  useEffect(() => {
    const name =
      tab === "clips"
        ? t("views.channel.clips")
        : tab === "collabs"
          ? t("views.channel.collabs")
          : t("views.channel.video");
    const ch = channel && channelDisplayName(channel, app.settings.useEnglishName);
    if (ch) document.title = `${ch} - ${name} - Holodex`;
  }, [channel, tab, app.settings.useEnglishName, t]);

  return (
    <>
      <GenericListLoader
        cacheKey={cacheKey}
        paginate
        preloadAdjacent
        perPage={CHANNEL_VIDEOS_PER_PAGE}
        loadFn={loadFn}
        getCachedPage={serverPage}
      >
        {({ data, isLoading, isFetching }) => (
          <div className="relative">
            {isFetching && data.length > 0 ? (
              <div className="pointer-events-none absolute inset-0 z-10 flex min-h-32 items-start justify-center rounded-xl bg-background/60 pt-10 backdrop-blur-[1px]">
                <Spinner className="size-6 text-primary" />
              </div>
            ) : null}
            <VideoCardList
              videos={data}
              includeChannel={hasCh}
              cols={cols}
              className={isLoading && data.length === 0 ? "hidden" : undefined}
            />
            {isLoading && data.length === 0 ? (
              <SkeletonCardList cols={cols} includeChannel={hasCh} includeAvatar={false} />
            ) : null}
          </div>
        )}
      </GenericListLoader>
    </>
  );
}

// Nothing until the channel has loaded: its details are all there is to show.
function ChannelAbout() {
  const { channel } = useChannel();
  const t = useTranslations();
  const app = useAppState();
  useEffect(() => {
    const ch = channel && channelDisplayName(channel, app.settings.useEnglishName);
    if (ch) document.title = `${ch} - ${t("views.channel.about")} - Holodex`;
  }, [app.settings.useEnglishName, channel, t]);
  if (!channel) return null;
  return (
    <div className="mx-auto w-full">
      <div className="flex flex-wrap gap-6">
        <div className="w-full text-sm text-muted-foreground md:w-[calc(25%-1.5rem)]">
          <strong className="text-foreground">{t("component.channelInfo.stats")}</strong>
          <Separator className="my-3" />
          {t("component.channelInfo.videoCount", { arg0: channel.video_count })}
          <Separator className="my-3" />
          {channel.clip_count} {t("component.channelInfo.clipCount", { n: channel.clip_count })}
          <Separator className="my-3" />
          {channel.view_count} {t("component.channelInfo.totalViews")}
          <Separator className="my-3" />
        </div>
        <div className="w-full flex-1 whitespace-pre-wrap text-sm text-muted-foreground">
          <strong className="text-foreground">{t("component.videoDescription.description")}</strong>
          <br />
          {/* The description is plain text: escape it so only linkify's links become markup. */}
          <div
            dangerouslySetInnerHTML={{ __html: linkifyHtml(escapePlainText(channel.description)) }}
          />
        </div>
      </div>
    </div>
  );
}
