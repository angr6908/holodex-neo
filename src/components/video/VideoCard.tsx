"use client";

import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  memo,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CARD_AVATAR_SIZE } from "@/components/channel/avatar-size";
import { ChannelImg } from "@/components/channel/ChannelImg";
import { channelIntent } from "@/lib/channel-requests";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { hasWatchedSync, hasWatched as hasWatchedVideo } from "@/lib/browser";
import { type Clock as PageClock, useClock } from "@/lib/clock";
import * as icons from "@/lib/icons";
import {
  AlarmClock,
  type AnyIcon,
  BroadcastIcon,
  Calendar,
  Check,
  Clock,
  Music,
  Plus,
  Radio,
  TwitchIcon,
  TwitterIcon,
  YoutubeIcon,
} from "@/lib/icons";
import { preloadImage } from "@/lib/image-preload";
import { loadReportDialog, loadVideoCardMenu, preload, useWarmWhenSettled } from "@/lib/lazy";
import { useOptionalMultiviewStore } from "@/lib/multiview-context";
import { useAppSelector, useAppState } from "@/lib/store";
import { useTick } from "@/lib/ticker";
import { cn } from "@/lib/utils";
import {
  absoluteTime,
  channelDisplayName,
  compactVideoTime,
  formattedDuration,
  videoImage,
  videoImageSet,
  videoTitle,
  viewerCountText,
} from "@/lib/video-format";
import { preloadWatchPlayer, preloadWatchVideo, warmWatchPageWhenIdle } from "@/lib/watch-preload";

// The context menu's content loads with the menu.
const VideoCardMenu = dynamic(() => loadVideoCardMenu().then((m) => m.VideoCardMenu), {
  ssr: false,
});

function externalHref(link = "") {
  if (!link) return "";
  return /^https?:\/\//i.test(link) ? link : `https://${link.replace(/^\/+/, "")}`;
}

// The time from the page's clock (see lib/clock), then from a ticker every `everyMs`.
// A card's controls and badges are plain elements with the classes that apply to them, rather
// than the shared Button and Badge: a list renders hundreds, and those carry long class lists and
// states (variants, invalid, disabled) that cards don't use.
const CARD_CONTROL =
  "select-none outline-none transition-all focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px";
// The channel's name and avatar step forward together on hover: each on its own or, side by side,
// both on either's (both open the channel). The name goes halfway to the text color, so it gains
// contrast in light and dark mode alike (brightening grey text fades it into a light background).
// The photo gets richer, not brighter: brightening bleached it and, in light mode, faded it into
// the card. Stronger saturation turns skin and red hair neon; stronger contrast makes hair heavy.
const CHANNEL_NAME_HOVER = "hover:text-foreground/80 group-hover/channel:text-foreground/80";
const CHANNEL_AVATAR_HOVER =
  "hover:contrast-115 hover:saturate-130 group-hover/channel:contrast-115 group-hover/channel:saturate-130";
const CARD_BADGE_BASE =
  "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium [&>svg]:pointer-events-none [&>svg]:size-3!";
const CARD_BADGE = `${CARD_BADGE_BASE} bg-secondary text-secondary-foreground`;

function useTickingNow(everyMs: number) {
  const clock = useClock();
  const tick = useTick(everyMs);
  return { now: tick ?? clock.now(), timeZone: clock.timeZone };
}

// Renders the live elapsed-duration badge text with its own 1s ticker so the rest
// of the card never re-renders as the clock advances.
function TickingDuration({ video, t }: { video: any; t: any }) {
  const { now } = useTickingNow(1000);
  return <>{formattedDuration(video, t, now)}</>;
}

// Renders the upcoming-stream countdown with its own ticker so the rest of the
// card never re-renders (and never flickers) as the time updates.
function TickingCompactTime({ video, lang }: { video: any; lang: string }) {
  const { now, timeZone } = useTickingNow(30_000);
  const text = compactVideoTime(video, lang, now, false, timeZone);
  // Once an upcoming stream is overdue, compactVideoTime yields "soon"; accent it
  // so the imminent state reads at a glance, coherent with how live draws the eye.
  if (text === "soon") return <span className="font-medium text-primary">{text}</span>;
  return <>{text}</>;
}

// Where a click / open-in-new-tab goes. "Open on Holodex" on (redirectMode off) sends
// youtube videos and twitch streams to the Holodex watch page; off sends them to their
// source (youtu.be / twitch.tv). Other placeholders only ever have their external source.
function videoCardLinks(data: any, redirectMode: boolean, parentPlaylistId: string | null) {
  const isPlaceholder = data?.type === "placeholder";
  const watchLink = `/watch/${data?.id || ""}${parentPlaylistId ? `?playlist=${parentPlaylistId}` : ""}`;
  const isTwitch = data?.type === "twitch" || (data?.link || "").includes("twitch");
  const externalUrl =
    isPlaceholder || isTwitch
      ? externalHref(data?.link || (isTwitch ? `twitch.tv/${data?.id}` : ""))
      : `https://youtu.be/${data?.id}`;
  const watchableOnHolodex = !isPlaceholder || isTwitch;
  const openExternal = redirectMode || !watchableOnHolodex;
  return {
    watchLink,
    externalUrl,
    openExternal,
    titleHref: openExternal ? externalUrl : watchLink,
  };
}

// Hover title for the channel name: its name, English name, org and group on separate lines.
function channelTooltip(channel: any, channelName: string) {
  if (!channel) return channelName;
  return `${channel.name || ""}${channel.english_name ? `\nEN: ${channel.english_name}` : ""}${channel.org ? `\n> ${channel.org}` : ""}${channel.group ? `\n> ${channel.group}` : ""}`;
}

// Count only clips in the user's selected clip languages (same filter as the watch page's
// clips tab); some endpoints return clips in every language.
function clipsInLangCount(data: any, clipLangs: string[]) {
  if (data.type === "placeholder" || !Array.isArray(data.clips)) return 0;
  const langs = new Set<string>(clipLangs);
  return data.clips.filter((clip: any) => clip.status !== "missing" && langs.has(clip.lang)).length;
}

// Past streams with TLs in the user's language, or live/upcoming ones with recent TLs.
function hasTlsFor(data: any, tlLang: string) {
  return (
    (data?.status === "past" && data?.live_tl_count?.[tlLang]) ||
    data?.recent_live_tls?.includes?.(tlLang)
  );
}

// Time, viewer and duration texts shared by the thumbnail badges and the meta row, as of the
// page's clock.
function videoCardTimes(
  data: any,
  lang: string,
  t: any,
  displayStartTime: boolean,
  clock: PageClock,
) {
  const viewerCount = viewerCountText(data, lang);
  const now = clock.now();
  let absoluteTimeText: string | undefined;
  return {
    durationText: formattedDuration(data, t, now),
    compactTimeText: compactVideoTime(data, lang, now, displayStartTime, clock.timeZone),
    // Only the time metric's tooltip (not shown for live streams) reads it, and formatting it in
    // two time zones is costly, so it's formatted on first read.
    get absoluteTimeText() {
      absoluteTimeText ??= absoluteTime(data, lang, displayStartTime, clock.timeZone, now);
      return absoluteTimeText;
    },
    viewerCount,
    viewerLabel: viewerCount ? t("component.videoCard.watching", { arg0: viewerCount }) : "",
  };
}

type VideoCardTimes = ReturnType<typeof videoCardTimes>;

const placeholderIconMap: Record<string, AnyIcon> = {
  event: Calendar,
  "scheduled-yt-stream": YoutubeIcon,
  "external-stream": Radio,
};

function placeholderIcon(data: any) {
  if (data.link?.includes("twitch.tv")) return TwitchIcon;
  if (data.link?.includes("/i/spaces/")) return TwitterIcon;
  return placeholderIconMap[data.placeholderType];
}

// Placeholders flag whether their time is confirmed.
function isCertainVideo(data: any) {
  return data.type !== "placeholder" || data.certainty === "certain";
}

// Videos already in the multiview layout are greyed out in its selector.
function inMultiviewLayout(activeVideos: any[] | undefined, id: string | undefined) {
  return !!activeVideos?.some((video: any) => video.id === id);
}

// A click on selected text keeps the selection instead of navigating.
function shouldIgnoreTextClick(event: any) {
  const selection = window.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.toString().trim()) return false;
  const currentTarget = event?.currentTarget;
  if (!(currentTarget instanceof Element) || selection.rangeCount === 0) return true;
  const commonAncestor = selection.getRangeAt(0).commonAncestorContainer;
  const selectionRoot =
    commonAncestor.nodeType === Node.TEXT_NODE ? commonAncestor.parentElement : commonAncestor;
  return !selectionRoot || currentTarget.contains(selectionRoot);
}

// Dragging from the text or the item actions selects text instead of moving the card.
function shouldSuppressDrag(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return !!target.closest(".video-card-text, .video-card-item-actions");
}

function articleClassFor({
  fluid,
  active,
  dragging,
  horizontal,
  denseList,
}: {
  fluid: boolean;
  active: boolean;
  dragging: boolean;
  horizontal: boolean;
  denseList: boolean;
}) {
  return cn(
    "group relative flex cursor-pointer [&_a]:cursor-pointer [&_button]:cursor-pointer",
    fluid && "w-full",
    active && "outline outline-ring",
    dragging && "opacity-70",
    horizontal && "flex-row",
    denseList && "min-h-12 flex-row",
    !(horizontal || denseList) && "flex-col",
  );
}

const noSubscribe = () => () => {};

// Watched videos dim their title (.watched-title). The stored flag is read synchronously, then
// confirmed from the async store. A card the server rendered can't know it: it hydrates as not
// watched, its title already dimmed by the boot script's style for watched videos, and is
// rendered again with the stored flag right after.
function useHasWatched(id: string | undefined) {
  const stored = useSyncExternalStore(
    noSubscribe,
    () => hasWatchedSync(id),
    () => false,
  );
  const [confirmed, setConfirmed] = useState<string | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    if (id && !hasWatchedSync(id))
      hasWatchedVideo(id)
        .then((watched) => {
          if (!cancelled && watched) setConfirmed(id);
        })
        .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [id]);
  const markWatched = () => setConfirmed(id);
  return [stored || (!!id && confirmed === id), markWatched] as const;
}

function removeDragPreview(preview: React.RefObject<HTMLElement | null>) {
  preview.current?.remove();
  preview.current = null;
}

// Cards drag out as the video (URL + JSON) with a tilted copy of the card as the drag image.
function useCardDrag(data: any) {
  const [dragging, setDragging] = useState(false);
  const [dragSelectionLocked, setDragSelectionLocked] = useState(false);
  const dragPreviewEl = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const releaseDragLock = () => setDragSelectionLocked(false);
    window.addEventListener("mouseup", releaseDragLock);
    return () => {
      window.removeEventListener("mouseup", releaseDragLock);
      removeDragPreview(dragPreviewEl);
    };
  }, []);
  function drag(ev: React.DragEvent) {
    if (dragSelectionLocked || shouldSuppressDrag(ev.target)) {
      ev.preventDefault();
      return;
    }
    ev.dataTransfer.setData("text", `https://holodex.net/watch/${data.id}`);
    ev.dataTransfer.setData("application/json", JSON.stringify(data));
    ev.dataTransfer.effectAllowed = "copyMove";
    setDragging(true);
    const cardShell = (ev.currentTarget as Element)?.querySelector?.(".video-card-shell");
    if (!(cardShell instanceof HTMLElement) || !ev.dataTransfer.setDragImage) return;
    removeDragPreview(dragPreviewEl);
    const preview = cardShell.cloneNode(true) as HTMLElement;
    const rect = cardShell.getBoundingClientRect();
    preview.style.width = `${rect.width}px`;
    preview.style.height = `${rect.height}px`;
    Object.assign(preview.style, {
      position: "fixed",
      top: "-1000px",
      left: "-1000px",
      pointerEvents: "none",
      zIndex: "9999",
      overflow: "hidden",
      boxShadow: "none",
      transform: "rotate(1.2deg)",
    });
    document.body.appendChild(preview);
    dragPreviewEl.current = preview;
    ev.dataTransfer.setDragImage(
      preview,
      Math.min(rect.width / 2, 120),
      Math.min(rect.height / 2, 90),
    );
  }
  return {
    dragging,
    dragProps: {
      draggable: !dragSelectionLocked,
      onMouseDownCapture: (event: React.MouseEvent) =>
        setDragSelectionLocked(shouldSuppressDrag(event.target)),
      onDragStart: drag,
      onDragEnd: () => {
        setDragging(false);
        setDragSelectionLocked(false);
        removeDragPreview(dragPreviewEl);
      },
    },
  };
}

// Hover long enough to skip cards the pointer only passes over.
const HOVER_PREFETCH_DELAY_MS = 80;
// A touch that starts a scroll is cancelled within this time; one that holds still is a tap.
const TOUCH_PREFETCH_DELAY_MS = 50;

// Prefetches the watch page of a card that is about to be opened: hovering, focusing or pressing
// it fetches the route in full (so the click needs no server round trip) and the player's script;
// a press also starts the video request. Off for cards that don't open the page.
function useWatchPrefetch(data: any, watchLink: string, enabled: boolean, clipLangs: string) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const prefetchFullRoute = useEffectEvent(() =>
    router.prefetch(watchLink, { kind: PrefetchKind.FULL }),
  );
  useEffect(() => {
    if (enabled) warmWatchPageWhenIdle(() => prefetchFullRoute());
    return () => clearTimeout(timer.current);
  }, [enabled]);
  function prefetchRoute() {
    clearTimeout(timer.current);
    if (!enabled) return;
    router.prefetch(watchLink, { kind: PrefetchKind.FULL });
    preloadWatchPlayer(data);
  }
  function press() {
    prefetchRoute();
    preloadWatchVideo(data, clipLangs);
  }
  return {
    onPointerEnter: (e: React.PointerEvent) => {
      if (!enabled || e.pointerType !== "mouse") return;
      clearTimeout(timer.current);
      timer.current = setTimeout(prefetchRoute, HOVER_PREFETCH_DELAY_MS);
    },
    onPointerLeave: () => clearTimeout(timer.current),
    onPointerCancel: () => clearTimeout(timer.current),
    onFocus: prefetchRoute,
    onPointerDown: (e: React.PointerEvent) => {
      if (!enabled || e.button !== 0) return;
      // Not the actions below the card, nor its channel's buttons: they don't open the video.
      if ((e.target as Element).closest?.(".video-card-item-actions,[data-card-channel]")) return;
      if (e.pointerType === "mouse") return press();
      clearTimeout(timer.current);
      timer.current = setTimeout(press, TOUCH_PREFETCH_DELAY_MS);
    },
  };
}

const metricPairClass =
  "inline-grid h-4 grid-cols-[0.875rem_auto] items-center gap-x-1 whitespace-nowrap leading-none [backface-visibility:hidden] [transform:translateZ(0)] [will-change:transform]";
const metricTextOnlyClass =
  "inline-block whitespace-nowrap leading-none [backface-visibility:hidden] [transform:translateZ(0)] [will-change:transform]";

// `title` may be a function, for a tooltip costly to format: it's formatted when the pointer
// enters, before the browser shows the tooltip, rather than for every card as the list renders.
function Metric({
  icon: Icon,
  text,
  title,
  truncate = false,
}: {
  icon: AnyIcon | null;
  text: React.ReactNode;
  title: string | (() => string);
  truncate?: boolean;
}) {
  const lazyTitle = typeof title === "function" ? title : null;
  return (
    <span
      className={cn(Icon ? metricPairClass : metricTextOnlyClass, truncate && "truncate")}
      title={lazyTitle ? undefined : (title as string)}
      onPointerEnter={
        lazyTitle
          ? (event) => {
              event.currentTarget.title = lazyTitle();
            }
          : undefined
      }
    >
      {Icon ? <Icon className="block size-3.5 shrink-0 -translate-y-[0.5px]" /> : null}
      <span className="block leading-none">{text}</span>
    </span>
  );
}

// Live viewers (when shown), otherwise the scheduled/published time (ticking for upcoming).
function StatusMetric({
  data,
  lang,
  times,
  showViewers,
  truncateTime = false,
}: {
  data: any;
  lang: string;
  times: VideoCardTimes;
  showViewers: boolean;
  truncateTime?: boolean;
}) {
  const isLiveStatus = data.status === "live";
  if (isLiveStatus && showViewers && times.viewerCount)
    return <Metric icon={BroadcastIcon} text={times.viewerCount} title={times.viewerLabel} />;
  if (!isLiveStatus && times.compactTimeText)
    return (
      <Metric
        icon={data.status !== "past" ? Clock : null}
        text={
          data.status === "upcoming" ? (
            <TickingCompactTime video={data} lang={lang} />
          ) : (
            times.compactTimeText
          )
        }
        title={() => times.absoluteTimeText}
        truncate={truncateTime}
      />
    );
  return null;
}

function ChannelAvatarButton({
  channel,
  channelName,
  size,
  onClick,
}: {
  channel: any;
  channelName: string;
  size?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`inline-flex shrink-0 rounded-full ${CHANNEL_AVATAR_HOVER} ${CARD_CONTROL}`}
      data-card-avatar
      data-card-channel
      title={channelName}
      {...channelIntent(channel?.id)}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <ChannelImg channel={channel} rounded size={size} noLink />
    </button>
  );
}

function VideoCardTitle({
  title,
  href,
  denseList,
  hasWatched,
  dimmed,
  isCertain,
  onOpen,
}: {
  title: string;
  href: string;
  denseList: boolean;
  hasWatched: boolean;
  dimmed: boolean;
  isCertain: boolean;
  onOpen: () => void;
}) {
  const gridSize = useAppSelector((app) => app.currentGridSize);
  const t = useTranslations();
  return (
    <div className={cn("min-h-0", denseList ? "m-0 min-w-0 flex-1 overflow-hidden" : "flex-none")}>
      {/* The card prefetches the watch route on hover, focus and press (useWatchPrefetch), so a
          list of cards doesn't prefetch every route it scrolls into view. */}
      <Link
        href={href}
        prefetch={false}
        className={cn(
          "video-card-title select-text text-left font-medium no-underline",
          denseList
            ? "block w-full truncate text-sm leading-[1.3]"
            : // Two lines, always reserving the height of both so card rows line up.
              "line-clamp-2 min-h-11 cursor-pointer break-words",
          hasWatched && "watched-title",
          dimmed && "grayscale opacity-30",
          !denseList &&
            // YouTube's grid title size (16px); the densest grid keeps 14px.
            (gridSize === 2 ? "text-sm" : "text-base"),
          // After the size: cn() drops a line height that precedes a font size.
          !denseList && "leading-5.5",
        )}
        title={title}
        onMouseDown={(e) => {
          if (e.button === 2 || (e.button === 0 && e.ctrlKey))
            e.currentTarget.style.userSelect = "none";
        }}
        onContextMenu={(e) => {
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          const el = e.currentTarget;
          requestAnimationFrame(() => {
            el.style.userSelect = "";
          });
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (shouldIgnoreTextClick(e)) return;
          onOpen();
        }}
      >
        {!isCertain ? (
          <AlarmClock
            className="mr-1 inline-block h-[18px] w-[18px] align-text-bottom"
            aria-label={t("component.videoCard.uncertainPlaceholder")}
          />
        ) : null}
        {title}
      </Link>
    </div>
  );
}

function ClipsCount({ count }: { count: number }) {
  const t = useTranslations();
  if (!count) return null;
  return <span className="text-primary">· {t("component.videoCard.clips", { n: count })}</span>;
}

// Channel (with its inline avatar for live/upcoming streams) on the left, the status metric and
// clip count on the right.
function ChannelMetaRow({
  data,
  lang,
  times,
  denseList,
  includeAvatar,
  channelName,
  clipsInLang,
  onChannel,
}: {
  data: any;
  lang: string;
  times: VideoCardTimes;
  denseList: boolean;
  includeAvatar: boolean;
  channelName: string;
  clipsInLang: number;
  onChannel: () => void;
}) {
  const showAvatar =
    includeAvatar &&
    !denseList &&
    data.type !== "clip" &&
    ["live", "upcoming"].includes(data.status) &&
    data.channel;
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-2 text-sm leading-none",
        denseList
          ? "max-w-[min(360px,42vw)] flex-[0_1_360px] overflow-hidden"
          : "min-h-0 justify-between",
      )}
    >
      <div className="group/channel flex min-w-0 flex-1 items-center gap-1.5">
        {showAvatar ? (
          <ChannelAvatarButton
            channel={data.channel}
            channelName={channelName}
            size={CARD_AVATAR_SIZE}
            onClick={onChannel}
          />
        ) : null}
        <button
          type="button"
          className={cn(
            "-ml-0.5 block min-w-0 flex-1 truncate rounded-lg pl-0.5 text-left text-sm font-normal leading-tight text-muted-foreground",
            CHANNEL_NAME_HOVER,
            CARD_CONTROL,
            denseList && "max-w-[180px]",
          )}
          title={channelTooltip(data.channel, channelName)}
          data-card-channel
          {...channelIntent(data.channel?.id)}
          onClick={(e) => {
            e.stopPropagation();
            if (shouldIgnoreTextClick(e)) return;
            onChannel();
          }}
        >
          {channelName}
        </button>
      </div>
      <div className="ml-auto flex flex-none items-center gap-1.5 whitespace-nowrap font-ibm text-sm! leading-none tabular-nums text-muted-foreground">
        <StatusMetric
          data={data}
          lang={lang}
          times={times}
          showViewers={data.status === "live" && !!times.viewerCount}
        />
        <ClipsCount count={clipsInLang} />
      </div>
    </div>
  );
}

function VideoCardMeta({
  includeChannel,
  ...props
}: React.ComponentProps<typeof ChannelMetaRow> & { includeChannel: boolean }) {
  const { data, lang, times, denseList, clipsInLang } = props;
  return (
    <div
      className={cn(
        "min-h-0",
        denseList ? "m-0 flex flex-1 flex-none flex-row items-center gap-3" : "flex flex-col",
      )}
    >
      {includeChannel ? (
        <ChannelMetaRow {...props} />
      ) : (
        <div
          className={cn(
            "flex min-h-4 items-center gap-1.5 font-ibm text-sm! leading-none tabular-nums text-muted-foreground",
            denseList && "min-w-20 whitespace-nowrap",
          )}
        >
          <StatusMetric
            data={data}
            lang={lang}
            times={times}
            showViewers={!!times.viewerCount}
            truncateTime
          />
          <ClipsCount count={clipsInLang} />
        </div>
      )}
    </div>
  );
}

// The dense-list avatar, then the title and meta lines.
function VideoCardText({
  denseList,
  horizontal,
  avatar,
  children,
}: {
  denseList: boolean;
  horizontal: boolean;
  avatar: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "video-card-text flex flex-1 flex-row gap-2.5",
        denseList
          ? "items-center gap-2 overflow-hidden py-0 pr-2 pl-1"
          : horizontal
            ? "px-2 py-1.5"
            : "px-2.5 pt-2 pb-1.5",
      )}
    >
      {avatar ? <div className="mx-2 flex flex-col self-center">{avatar}</div> : null}
      <div
        className={cn(
          "flex min-w-0 flex-1",
          denseList
            ? "flex-row flex-nowrap items-center gap-2.5"
            : horizontal
              ? "flex-col gap-0.5"
              : "flex-col gap-1.5",
          horizontal && "justify-around",
        )}
      >
        {children}
      </div>
    </div>
  );
}

// Red while live, like the live viewer badge.
function DurationBadge({ live, children }: { live: boolean; children: React.ReactNode }) {
  const durationBadgeClass = cn(
    "m-1 font-ibm font-light",
    live && "bg-live/90 text-white dark:bg-live/90 dark:text-white",
  );
  return <span className={cn(CARD_BADGE, durationBadgeClass)}>{children}</span>;
}

function SaveToPlaylistButton({ data }: { data: any }) {
  const hasSaved = useAppSelector((app) => app.playlist.some((v: any) => v.id === data?.id));
  const addToPlaylist = useAppSelector((app) => app.addToPlaylist);
  const removeFromPlaylist = useAppSelector((app) => app.removeFromPlaylist);
  return (
    <Button
      type="button"
      variant="secondary"
      size="icon-xs"
      className="pointer-events-auto m-1"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (hasSaved) removeFromPlaylist(data.id);
        else addToPlaylist(data);
      }}
    >
      {hasSaved ? <Check className="size-4" /> : <Plus className="size-4" />}
    </Button>
  );
}

// Song count, TL count/presence and duration badges for real videos.
function VideoBadges({ data, durationNode }: { data: any; durationNode: React.ReactNode }) {
  const liveTlLang = useAppSelector((app) => app.settings.liveTlLang);
  const t = useTranslations();
  const isPast = data.status === "past";
  return (
    <div className="flex flex-col items-end">
      {data.songcount ? (
        <span className={`${CARD_BADGE} m-1`} title={t("component.videoCard.totalSongs")}>
          {data.songcount > 1 ? data.songcount : ""}
          <Music className="h-3.5 w-3.5" />
        </span>
      ) : null}
      {hasTlsFor(data, liveTlLang) ? (
        <span
          className={`${CARD_BADGE} m-1`}
          title={isPast ? t("component.videoCard.totalTLs") : t("component.videoCard.tlPresence")}
        >
          {isPast ? data.live_tl_count?.[liveTlLang || "en"] : ""}
          <icons.TlChatIcon className="h-3.5 w-3.5" />
        </span>
      ) : null}
      {data.duration > 0 || data.start_actual ? (
        <DurationBadge live={data.status === "live"}>{durationNode}</DurationBadge>
      ) : null}
    </div>
  );
}

// Placeholders show their duration, swapped on hover for their kind, plus the source icon.
function PlaceholderBadge({
  data,
  durationText,
  durationNode,
}: {
  data: any;
  durationText: string;
  durationNode: React.ReactNode;
}) {
  const t = useTranslations();
  const Icon = placeholderIcon(data);
  return (
    <div className="flex flex-col items-end">
      <DurationBadge live={data.status === "live"}>
        {durationText ? (
          <span className="inline-block leading-3.25 group-hover:hidden">{durationNode}</span>
        ) : null}
        {data.placeholderType === "scheduled-yt-stream" ? (
          <span className="hidden leading-3.25 group-hover:inline-block">
            {t("component.videoCard.typeScheduledYT")}
          </span>
        ) : data.placeholderType === "external-stream" ? (
          <span className="hidden leading-3.25 group-hover:inline-block">
            {t("component.videoCard.typeExternalStream")}
          </span>
        ) : data.placeholderType === "event" ? (
          <span className="hidden leading-3.25 group-hover:inline-block">
            {t("component.videoCard.typeEventPlaceholder")}
          </span>
        ) : null}
        {Icon ? <Icon className="h-4 w-4 rounded-sm" /> : null}
      </DurationBadge>
    </div>
  );
}

// Badges over the thumbnail: topic and save button on top, viewers and info badges below.
function ThumbnailOverlay({
  data,
  times,
  includeChannel,
  horizontal,
}: {
  data: any;
  times: VideoCardTimes;
  includeChannel: boolean;
  horizontal: boolean;
}) {
  const t = useTranslations();
  const isPlaceholder = data.type === "placeholder";
  const isLiveStatus = data.status === "live";
  // The meta row shows the viewers when it has the channel; otherwise they go on the thumbnail.
  const showViewerBadge = !includeChannel && !horizontal && isLiveStatus && !!times.viewerCount;
  // Elapsed live duration ticks every second; keep the ticking inside its own child.
  const durationNode =
    isLiveStatus && data.start_actual ? <TickingDuration video={data} t={t} /> : times.durationText;
  return (
    <div className="pointer-events-none absolute inset-0 z-[1] flex h-full w-full flex-col justify-between overflow-hidden rounded-[inherit]">
      <div className="flex items-start justify-between">
        <div>
          {data.topic_id && data.type !== "clip" ? (
            <span className={`${CARD_BADGE} m-1.5 max-w-full truncate capitalize font-ibm`}>
              {data.topic_id}
            </span>
          ) : null}
        </div>
        {!isPlaceholder ? <SaveToPlaylistButton data={data} /> : null}
      </div>
      <div className="flex min-w-0 items-end justify-between gap-2">
        <div className="min-w-0 flex-1">
          {showViewerBadge ? (
            <span
              className={`${CARD_BADGE_BASE} m-1 gap-1 bg-destructive/10 text-destructive dark:bg-destructive/20`}
              title={times.viewerLabel}
            >
              <BroadcastIcon className="size-3.5" />
              {times.viewerCount}
            </span>
          ) : null}
        </div>
        {!isPlaceholder ? (
          <VideoBadges data={data} durationNode={durationNode} />
        ) : (
          <PlaceholderBadge
            data={data}
            durationText={times.durationText}
            durationNode={durationNode}
          />
        )}
      </div>
    </div>
  );
}

function VideoThumbnail({
  title,
  imageSrc,
  imageSrcSet,
  imageSizes,
  horizontal,
  hideThumbnail,
  dimmed,
  onClick,
  children,
}: {
  title: string;
  imageSrc: string;
  imageSrcSet?: string;
  imageSizes?: string;
  horizontal: boolean;
  hideThumbnail: boolean;
  dimmed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative flex w-full shrink-0 cursor-pointer overflow-hidden bg-muted",
        horizontal && "my-1.5 ml-1.5 h-[72px] w-[128px] self-center rounded-lg",
        dimmed && "grayscale opacity-30",
      )}
    >
      {horizontal && !hideThumbnail ? (
        <img
          src={imageSrc}
          width="128"
          height="72"
          loading="lazy"
          decoding="async"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          alt=""
        />
      ) : null}
      <button
        type="button"
        className="absolute inset-0 z-0 h-full w-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        <span className="sr-only">{title}</span>
      </button>
      {children}
      {!horizontal && !hideThumbnail ? (
        <img
          src={imageSrc}
          srcSet={imageSrcSet}
          sizes={imageSizes}
          width="100%"
          loading="lazy"
          decoding="async"
          className="pointer-events-none aspect-video w-full object-cover"
          alt=""
        />
      ) : !horizontal && hideThumbnail ? (
        <div className="pointer-events-none aspect-[60/9] w-full bg-muted" />
      ) : null}
    </div>
  );
}

// Move up / remove / move down for an item of the user's active playlist.
function PlaylistItemActions({ data }: { data: any }) {
  const app = useAppState();
  const t = useTranslations();
  function move(direction: "up" | "down") {
    const curIdx = app.playlist.findIndex((elem: any) => elem.id === data.id);
    if (curIdx < 0) return;
    const toIdx = direction === "up" ? curIdx - 1 : curIdx + 1;
    if (toIdx < 0 || toIdx >= app.playlist.length) return;
    app.reorderPlaylist({ from: curIdx, to: toIdx });
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("component.common.moveUp")}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          move("up");
        }}
      >
        <icons.ChevronUp className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("component.videoCard.removeFromPlaylist")}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          app.removeFromPlaylist(data.id);
        }}
      >
        <icons.Trash2 className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("component.common.moveDown")}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          move("down");
        }}
      >
        <icons.ChevronDown className="h-4 w-4" />
      </Button>
    </>
  );
}

// The strip under the card: playlist controls for the active playlist, otherwise the caller's
// action or children.
function VideoCardItemActions({
  data,
  denseList,
  activePlaylistItem,
  content,
}: {
  data: any;
  denseList: boolean;
  activePlaylistItem: boolean;
  content: React.ReactNode;
}) {
  if (!(content || activePlaylistItem)) return null;
  return (
    <div
      className={cn(
        "video-card-item-actions flex items-center gap-1",
        denseList ? "h-auto self-stretch border-l px-2 py-0" : "border-t px-3 py-2",
      )}
    >
      {activePlaylistItem ? <PlaylistItemActions data={data} /> : content}
    </div>
  );
}

function VideoCardContent({
  video,
  source,
  fluid = false,
  includeChannel = false,
  includeAvatar = false,
  hideThumbnail = false,
  horizontal = false,
  colSize = 1,
  // The card's drawn width, for its thumbnail's srcset (see gridImageSizes).
  imageSizes,
  active = false,
  disableDefaultClick = false,
  activePlaylistItem = false,
  parentPlaylistId = null,
  denseList = false,
  displayStartTime = false,
  inMultiViewSelector = false,
  onVideoClicked,
  children,
  action,
}: any) {
  const data = source || video;
  const router = useRouter();
  const pathname = usePathname();
  const settings = useAppSelector((app) => app.settings);
  const isMobile = useAppSelector((app) => app.isMobile);
  const multiviewStore = useOptionalMultiviewStore();
  const t = useTranslations();
  const lang = useLocale();
  const [hasWatched, setHasWatched] = useHasWatched(data?.id);
  const { dragging, dragProps } = useCardDrag(data);
  const title = videoTitle(data, settings.useEnglishName);
  const imageSrc = videoImage(data, { horizontal, colSize });
  const image = videoImageSet(data, { horizontal, colSize, sizes: imageSizes });
  const channelName = channelDisplayName(data?.channel, settings.useEnglishName);
  const shouldHideThumbnail = settings.hideThumbnail || hideThumbnail;
  const { watchLink, externalUrl, openExternal, titleHref } = videoCardLinks(
    data,
    settings.redirectMode,
    parentPlaylistId,
  );
  const inMultiViewActiveVideos =
    inMultiViewSelector && inMultiviewLayout(multiviewStore?.activeVideos, data?.id);
  const clipLangs = settings.clipLangs.join(",");
  const watchPrefetch = useWatchPrefetch(
    data,
    watchLink,
    !!data?.id && !openExternal && !disableDefaultClick,
    clipLangs,
  );

  // The same image the card's <img> picks (from its srcset, if it has one), so it isn't fetched
  // twice.
  const preloaded = horizontal || !image.imageSrcSet ? imageSrc : image.href;
  const { imageSrcSet, imageSizes: sizes } = image;
  useEffect(() => {
    if (denseList || shouldHideThumbnail) return;
    void preloadImage(preloaded, imageSrcSet ? { srcSet: imageSrcSet, sizes: sizes ?? "" } : null);
  }, [denseList, preloaded, imageSrcSet, sizes, shouldHideThumbnail]);

  function goToVideo() {
    onVideoClicked?.(data);
    if (disableDefaultClick) return;
    if (openExternal) {
      if (externalUrl) window.open(externalUrl, "_blank", "noopener");
      return;
    }
    preloadWatchVideo(data, clipLangs);
    setHasWatched();
    if (pathname.startsWith("/watch") && isMobile) router.replace(watchLink);
    else router.push(watchLink);
  }
  function onThumbnailClicked() {
    if (disableDefaultClick) return onVideoClicked?.(data);
    goToVideo();
  }
  function goToChannel() {
    onVideoClicked?.(data);
    if (disableDefaultClick) return;
    router.push(`/channel/${data.channel.id}`);
  }
  const clock = useClock();
  if (!data) return null;
  const times = videoCardTimes(data, lang, t, displayStartTime, clock);
  const shellClass = cn(
    "video-card-shell flex w-full gap-0 overflow-hidden p-0 transition-all duration-200 hover:-translate-y-0.5 hover:[box-shadow:0_0_0_1px_color-mix(in_oklch,var(--color-primary)_50%,transparent),0_0_16px_color-mix(in_oklch,var(--color-primary)_15%,transparent)]",
    horizontal || denseList ? "flex-row" : "flex-col",
    denseList && "min-h-12",
  );
  return (
    <article
      data-video-id={data.id}
      className={articleClassFor({ fluid, active, dragging, horizontal, denseList })}
      {...dragProps}
      {...watchPrefetch}
    >
      {/* Clicking anywhere on the card opens the video (the title link is the keyboard path);
          `contents` keeps the card's layout. */}
      <div
        role="presentation"
        className="contents"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a,button")) return;
          if (shouldIgnoreTextClick(e)) return;
          goToVideo();
        }}
      >
        <Card className={shellClass}>
          {!denseList ? (
            <VideoThumbnail
              title={title}
              imageSrc={image.href}
              imageSrcSet={image.imageSrcSet}
              imageSizes={image.imageSizes}
              horizontal={horizontal}
              hideThumbnail={shouldHideThumbnail}
              dimmed={inMultiViewActiveVideos}
              onClick={onThumbnailClicked}
            >
              <ThumbnailOverlay
                data={data}
                times={times}
                includeChannel={includeChannel}
                horizontal={horizontal}
              />
            </VideoThumbnail>
          ) : null}
          <VideoCardText
            denseList={denseList}
            horizontal={horizontal}
            avatar={
              denseList && data.channel ? (
                <ChannelAvatarButton
                  channel={data.channel}
                  channelName={channelName}
                  onClick={goToChannel}
                />
              ) : null
            }
          >
            <VideoCardTitle
              title={title}
              href={titleHref}
              denseList={denseList}
              hasWatched={hasWatched}
              dimmed={inMultiViewActiveVideos}
              isCertain={isCertainVideo(data)}
              onOpen={goToVideo}
            />
            <VideoCardMeta
              data={data}
              lang={lang}
              times={times}
              denseList={denseList}
              includeChannel={includeChannel}
              includeAvatar={includeAvatar}
              channelName={channelName}
              clipsInLang={clipsInLangCount(data, settings.clipLangs)}
              onChannel={goToChannel}
            />
          </VideoCardText>
        </Card>
        <VideoCardItemActions
          data={data}
          denseList={denseList}
          activePlaylistItem={activePlaylistItem}
          content={action || children}
        />
      </div>
    </article>
  );
}

// A list renders again with each change to what it shows (a live poll, a sort, the store): a card
// whose own props haven't changed doesn't, as it selects the few store fields it shows (see
// useAppSelector).
export const VideoCard = memo(VideoCardContent);

// The context menu of a list's cards: one for the list, opened for the card it was opened on, as
// a menu per card would cost each card a menu's state and a listener of its own, for a menu that
// is only ever open on one card. The trigger takes no box of its own. Outside a card (a search
// result's comments, the gaps), the browser's own menu shows, as it did.
export function VideoCardMenuScope({
  videos,
  children,
}: {
  videos: any[];
  children: React.ReactNode;
}) {
  const [menuVideo, setMenuVideo] = useState<any>(null);
  useWarmWhenSettled(loadVideoCardMenu);
  // The report dialog opens from the menu, so its code loads once the menu is open.
  useEffect(() => {
    if (menuVideo) preload(loadReportDialog);
  }, [menuVideo]);
  const byId = useMemo(() => new Map(videos.map((video) => [String(video.id), video])), [videos]);
  const cardOf = (target: EventTarget | null | undefined) =>
    byId.get(
      (target as Element | null)?.closest?.("[data-video-id]")?.getAttribute("data-video-id") ?? "",
    );
  const passOutsideCards = (e: React.SyntheticEvent) => {
    if (!cardOf(e.target)) e.stopPropagation();
  };
  return (
    <ContextMenu
      open={!!menuVideo}
      onOpenChange={(open, details) => {
        setMenuVideo(open ? (cardOf(details.event?.target) ?? null) : null);
      }}
    >
      <ContextMenuTrigger
        className="contents"
        onContextMenuCapture={passOutsideCards}
        onTouchStartCapture={passOutsideCards}
      >
        {children}
      </ContextMenuTrigger>
      {menuVideo ? (
        <ContextMenuContent className="w-[260px]">
          <VideoCardMenu video={menuVideo} close={() => setMenuVideo(null)} />
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  );
}
