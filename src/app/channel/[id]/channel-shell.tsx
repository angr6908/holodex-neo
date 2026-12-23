"use client";

import Link from "@/components/common/IntentLink";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChannelImg } from "@/components/channel/ChannelImg";
import { ChannelSocials } from "@/components/channel/ChannelSocials";
import { ApiErrorMessage } from "@/components/common/ApiErrorMessage";
import { OrgLink } from "@/components/common/OrgLink";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { parsePage } from "@/components/video/GenericListLoader";
import { seedApiRequests } from "@/lib/api";
import { formatCount, getBannerImages } from "@/lib/functions";
import * as icons from "@/lib/icons";
import { ArrowDownAZ, ArrowUpAZ, Grid2x2, LayoutDashboard, LayoutGrid } from "@/lib/icons";
import { type ApiSeed, type ChannelSortOrder as SortOrder, channelTab } from "@/lib/page-requests";
import { useAppState } from "@/lib/store";
import { channelDisplayName, channelGroup } from "@/lib/video-format";
import {
  channelVideosRequest,
  channelWait,
  freshChannel,
  knownChannel,
  rememberChannel,
  requestChannel,
} from "@/lib/channel-requests";

// The channel page's header lives in the channel's layout, so it stays as it is while the tabs
// and pages of its videos change below it; the tab's content reads the channel from here.
type ChannelState = {
  // Null until the channel has loaded.
  channel: Record<string, any> | null;
  sortOrder: SortOrder;
  setSortOrder: (order: SortOrder) => void;
};
const ChannelContext = createContext<ChannelState>({
  channel: null,
  sortOrder: "desc",
  setSortOrder: () => {},
});
export const useChannel = () => use(ChannelContext);

const SECTION_CLASS =
  "mx-auto flex min-h-screen w-full max-w-[1600px] flex-col px-5 pb-10 pt-[calc(var(--nav-header-height,56px)+0.75rem)] sm:px-8 lg:px-10 xl:px-12";

// The banner is a small fixed-size thumbnail now, so always prefer the smallest variants and
// keep the larger ones only as error fallbacks. The variant a banner settled on is kept for the
// session, so a later visit to the channel shows it at once rather than going through the ones
// that failed again.
const bannerAttempts = new Map<string, number>();
function useBannerImage(banner: string | undefined) {
  const bannerKey = banner || "";
  const bannerSources = useMemo(() => {
    if (!banner) return [];
    const { thumb, mobile, tablet, tv, banner: full } = getBannerImages(banner);
    return [...new Set([thumb, mobile, tablet, full, tv, banner].filter(Boolean))];
  }, [banner]);
  // Which variant to try next, tracked per banner so a new channel starts over.
  const [fallback, setFallback] = useState({ banner: "", attempt: 0 });
  const attempt =
    fallback.banner === bannerKey ? fallback.attempt : (bannerAttempts.get(bannerKey) ?? 0);
  const image = bannerSources[attempt] || "";
  const onError = () => {
    bannerAttempts.set(bannerKey, attempt + 1);
    setFallback({ banner: bannerKey, attempt: attempt + 1 });
  };
  return { image, onError };
}

// Name (with the graduated badge), then "@handle / Org / Group" and the subscriber count. The
// second line is cut short rather than wrapped, so it's as tall as the placeholder line it
// replaces when the channel loads, and nothing below moves.
function ChannelIdentity({ channel, id }: { channel: Record<string, any>; id: string }) {
  const app = useAppState();
  const t = useTranslations();
  const channelName = channelDisplayName(channel, app.settings.useEnglishName);
  const subCount = channel.subscriber_count
    ? t("component.channelInfo.subscriberCount", {
        n: formatCount(channel.subscriber_count, app.settings.lang),
      })
    : "";
  const group = channelGroup(channel);
  const orgLabel = channel.org ? channel.org + (group ? ` / ${group}` : "") : "";
  return (
    <>
      <Link
        href={`/channel/${id}`}
        className="block truncate text-base font-semibold text-foreground no-underline sm:text-lg"
      >
        {channel.inactive ? (
          <Button
            variant="ghost"
            size="icon"
            className="mr-1 inline-flex h-4 w-4 align-baseline"
            title={t("component.channelInfo.inactiveChannel")}
          >
            <icons.GraduationCap className="size-3.5" />
          </Button>
        ) : null}
        {channelName}
      </Link>
      <div className="flex items-center gap-x-2 whitespace-nowrap text-xs text-muted-foreground sm:text-sm">
        {channel.yt_handle ? (
          <a
            href={`https://youtube.com/${channel.yt_handle[0]}`}
            target="_blank"
            rel="noreferrer"
            title={channel.yt_handle[0]}
            className="min-w-0 truncate text-muted-foreground no-underline hover:text-foreground"
          >
            {channel.yt_handle[0]}
          </a>
        ) : null}
        {channel.yt_handle && channel.org ? <span>/</span> : null}
        {channel.org ? (
          <OrgLink
            org={channel.org}
            title={orgLabel}
            className="min-w-0 truncate text-muted-foreground no-underline hover:text-foreground"
          >
            {orgLabel}
          </OrgLink>
        ) : null}
        {subCount ? <span className="shrink-0">{subCount}</span> : null}
      </div>
    </>
  );
}

function ChannelTabs({ id, channelType }: { id: string; channelType?: string }) {
  const t = useTranslations();
  const pathname = usePathname();
  const isSubber = channelType === "subber";
  const tabs = [
    { path: `/channel/${id}/`, name: t("views.channel.video"), exact: true },
    { path: `/channel/${id}/clips`, name: t("views.channel.clips"), hide: isSubber },
    {
      path: `https://music.holodex.net/channel/${id}`,
      name: t("views.channel.music"),
      hide: isSubber,
    },
    { path: `/channel/${id}/collabs`, name: t("views.channel.collabs"), hide: isSubber },
    { path: `/channel/${id}/about`, name: t("views.channel.about") },
  ];
  const isActiveTab = (i: any) =>
    i.path.includes("https")
      ? false
      : i.exact
        ? pathname === `/channel/${id}` || pathname === `/channel/${id}/`
        : pathname.startsWith(i.path);
  return (
    <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
      {tabs
        .filter((i) => !i.hide)
        .map((i) => (
          <Button
            nativeButton={false}
            key={i.path}
            render={(props) =>
              i.path.includes("https") ? (
                <a {...props} href={i.path} target="_blank" rel="noreferrer" />
              ) : (
                <Link {...props} href={i.path} />
              )
            }
            variant={isActiveTab(i) ? "secondary" : "ghost"}
            size="sm"
            className="h-auto shrink-0 cursor-pointer rounded-lg whitespace-nowrap transition px-2.5 py-1.5 text-xs sm:text-sm"
          >
            {i.name}
          </Button>
        ))}
    </div>
  );
}

// Sorts the channel's videos and sets the grid size, in the header's tab row.
function ChannelVideoControls() {
  const { sortOrder, setSortOrder: onSortOrder } = useChannel();
  const app = useAppState();
  const t = useTranslations();
  const gs = app.currentGridSize;
  const GridIcon = [Grid2x2, LayoutDashboard, LayoutGrid][gs] ?? Grid2x2;
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        title={
          sortOrder === "desc"
            ? t("views.channels.sort.newestFirst")
            : t("views.channels.sort.oldestFirst")
        }
        onClick={() => onSortOrder(sortOrder === "desc" ? "asc" : "desc")}
      >
        {sortOrder === "desc" ? (
          <ArrowUpAZ className="size-5" />
        ) : (
          <ArrowDownAZ className="size-5" />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        title={t("views.settings.gridSizeLabel")}
        onClick={() => app.setCurrentGridSize((gs + 1) % 3)}
      >
        <GridIcon className="size-5" />
      </Button>
    </div>
  );
}

// The header, with placeholders where the channel's details go until it has loaded; as tall as
// it is once they have, so nothing below moves when they arrive.
function ChannelHeader({ id, channel }: { id: string; channel: Record<string, any> | null }) {
  const params = useParams<{ tab?: string[] }>();
  const tab = channelTab(params.tab?.[0]);
  const banner = useBannerImage(channel?.banner);
  return (
    // Same panel scheme as the watch page sections: card body + muted strip.
    <div className="mt-2 overflow-hidden rounded-xl border border-border/60 bg-card/50">
      <div className="flex items-center gap-3 px-3 py-2.5 sm:gap-4 sm:px-4">
        {/* 48px below 960px wide: by media query, as the server can't know the width. */}
        <ChannelImg
          size={56}
          channel={channel ?? {}}
          noLink
          className="size-12 shrink-0 min-[960px]:size-14"
        />
        <div className="min-w-0 flex-1">
          {channel ? (
            <ChannelIdentity channel={channel} id={id} />
          ) : (
            <>
              <div className="flex h-6 items-center sm:h-7">
                <Skeleton className="h-5 w-44 max-w-full" />
              </div>
              <div className="flex h-4 items-center sm:h-5">
                <Skeleton className="h-3.5 w-64 max-w-full" />
              </div>
            </>
          )}
          {/* Phones show the links under the name. The row is there while the channel loads
              (with only the block button), at a link's height. */}
          <ChannelSocials
            channel={channel ?? {}}
            showDelete
            className="mt-1.5 flex min-h-8 sm:hidden"
          />
        </div>
        <ChannelSocials
          channel={channel ?? {}}
          showDelete
          className="hidden min-h-8 shrink-0 sm:flex"
        />
        {/* The banner's slot is there while the channel loads, so the row doesn't reflow when
            it arrives, and stays if no variant of the image loads (it was taken away then, and
            the row moved up 8px after the page was drawn); only bannerless channels settle the
            layout once. */}
        {!channel || channel.banner ? (
          <div className="hidden h-14 w-[280px] shrink-0 overflow-hidden rounded-lg border border-border/60 md:block lg:h-16 lg:w-[320px]">
            {banner.image ? (
              <img
                key={banner.image}
                src={banner.image}
                className="h-full w-full object-cover"
                alt=""
                ref={(el) => {
                  // The server's image can fail before React attaches onError.
                  if (el?.complete && el.naturalWidth === 0) banner.onError();
                }}
                onError={banner.onError}
              />
            ) : channel ? (
              <div className="h-full w-full bg-muted/40" />
            ) : (
              <Skeleton className="h-full w-full rounded-none" />
            )}
          </div>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-2 py-1.5 sm:px-3">
        <ChannelTabs id={id} channelType={channel?.type} />
        {tab !== "about" ? <ChannelVideoControls /> : null}
      </div>
    </div>
  );
}

// What shows while the server waits for the channel: the page's place, empty until it comes.
// Content that arrives into it is new content below what is shown; placeholders (a notice,
// skeleton cards) that turned into it showed for the rest of a cold wait (0.3-1.2s on the API) and
// then changed, where content that comes once doesn't.
export function ChannelWaiting() {
  return <section className={SECTION_CLASS} />;
}

// `initialChannel`: the channel, if the server loaded it with the page; else `seed`, its request,
// if the server started it. Neither on a client-side navigation, which waits for the channel here
// unless it has been shown before, keeping the page being left on screen meanwhile (see
// navigationWait); the tab's videos load alongside, and its content waits for them in turn.
export function ChannelShell({
  initialChannel,
  seed,
  navigated = false,
  children,
}: {
  initialChannel?: Record<string, any>;
  seed?: ApiSeed;
  navigated?: boolean;
  children: ReactNode;
}) {
  // A new channel mounts a new layout, so `id` is this one's for as long as it is mounted.
  const params = useParams<{ id: string; tab?: string[] }>();
  const id = params.id;
  const searchParams = useSearchParams();
  const app = useAppState();
  // Only the navigation waits: once on screen, the header shows its placeholders while it loads.
  const shown = useRef(false);
  // Whether it waits is decided once, as it mounts: React replays a render that waited once the
  // wait is over, and a replay that then skipped it (what it waited for at hand by then) ran its
  // later hooks as updates of a first render, which throws (React error #467).
  const [channelWaiting] = useState(() =>
    navigated && !knownChannel(id) ? channelWait(id) : null,
  );
  let waited: Record<string, any> | undefined;
  if (channelWaiting && !shown.current) {
    const tab = channelTab(params.tab?.[0]);
    if (tab !== "about")
      void channelVideosRequest(id, tab, {
        clipLangs: app.settings.clipLangs.join(","),
        isSubber: false,
        sortOrder: "desc",
        page: parsePage(searchParams.get("page")),
      }).wait();
    waited = use(channelWaiting);
  }
  const [channel, setChannel] = useState(
    () => initialChannel ?? knownChannel(id) ?? waited ?? null,
  );
  const [hasError, setHasError] = useState(false);
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");

  // A layout effect, so the seed is in place before the effect below makes its request.
  useLayoutEffect(() => {
    if (seed) seedApiRequests([seed]);
  }, [seed]);

  const setPageTitle = useEffectEvent((data: any) => {
    document.title = `${channelDisplayName(data, app.settings.useEnglishName)} - Holodex`;
  });
  const shownChannel = useEffectEvent(() => channel);
  useEffect(() => {
    shown.current = true;
    if (initialChannel) {
      rememberChannel(id, initialChannel);
      return;
    }
    if (freshChannel(id)) return;
    let current = true;
    requestChannel(id)
      .then((data) => {
        if (!current) return;
        setChannel(data);
        setPageTitle(data);
      })
      .catch((e) => {
        console.error(e);
        // A channel already shown (from earlier this session) stays.
        if (current && !shownChannel()) setHasError(true);
      });
    return () => {
      current = false;
    };
  }, [id, initialChannel]);

  const state = useMemo(() => ({ channel, sortOrder, setSortOrder }), [channel, sortOrder]);
  if (hasError)
    return (
      <div className="mx-auto flex min-h-screen w-full max-w-[1600px] items-center justify-center px-5 pb-10 pt-[calc(var(--nav-header-height,56px)+0.75rem)] sm:px-8 lg:px-10 xl:px-12">
        <ApiErrorMessage />
      </div>
    );
  return (
    <ChannelContext value={state}>
      <section className={SECTION_CLASS}>
        <ChannelHeader id={id} channel={channel} />
        {children}
      </section>
    </ChannelContext>
  );
}
