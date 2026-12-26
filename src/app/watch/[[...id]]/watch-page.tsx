"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  type ReactNode,
  startTransition,
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { DanmakuProps } from "@/components/chat/danmaku";
import { ApiErrorMessage } from "@/components/common/ApiErrorMessage";
import { TwitchPlayer } from "@/components/player/TwitchPlayer";
import { YoutubePlayer, type YoutubePlayerHandle } from "@/components/player/YoutubePlayer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TwitchChat } from "@/components/watch/TwitchChat";
import { WatchComments } from "@/components/watch/WatchComments";
import { WatchHighlights } from "@/components/watch/WatchHighlights";
import { WatchInfo } from "@/components/watch/WatchInfo";
import { WatchLiveChat } from "@/components/watch/WatchLiveChat";
import { WatchSideBar } from "@/components/watch/WatchSideBar";
import { WatchToolbar } from "@/components/watch/WatchToolbar";
import { api, seedApiRequests } from "@/lib/api";
import { addWatchedVideo, defaultWatchControlsState, writeWatchControlsState } from "@/lib/browser";
import { prefetchChatReplay } from "@/lib/chat-replay";
import { decodeHTMLEntities, getYTLangFromState } from "@/lib/functions";
import { portalTargetRef, useIsClient } from "@/lib/hooks";
import type { ApiSeed } from "@/lib/page-requests";
import * as icons from "@/lib/icons";
import { DanmakuIcon, Fullscreen, Maximize, ThumbsUp } from "@/lib/icons";
import {
  loadArchiveDanmaku,
  loadLiveDanmaku,
  loadUploadScript,
  loadWatchPlaylist,
  loadWatchQuickEditor,
  preloadOnIntent,
  useLoadedModule,
  useWarmWhenSettled,
} from "@/lib/lazy";
import { prefetchLiveChat } from "@/lib/live-chat";
import { useAppState } from "@/lib/store";
import { useWatchPlaylist } from "@/lib/watch-playlist";
import { navigationWait } from "@/lib/navigation-wait";
import { loadWatchVideo, preloadWatchVideo, readWatchSeed } from "@/lib/watch-preload";
import { fetchTwitchViewerCounts, twitchLoginOf } from "@/lib/twitch-viewers";
import { cn } from "@/lib/utils";
import { loadYoutubeIframeApi } from "@/lib/youtube-iframe-api";
import { fetchYoutubeViewerCounts } from "@/lib/youtube-viewers";

const empty = { channel: {}, id: null, title: "Loading...", description: "" };

// Twitch streams reach the watch page as placeholders with a twitch.tv link (or type
// "twitch"); they play in the Twitch embed instead of the YouTube player. A past stream's chat is
// replayed by the page (see ArchiveChat), on phones too. A past or live stream's chat can fly
// across the video (danmaku), unless it is members-only, whose chat needs a member's sign-in.
function watchChatFlags(
  video: Record<string, any>,
  { showTL, showLiveChat }: { showTL: boolean; showLiveChat: boolean },
) {
  const twitchChannel =
    video.type === "twitch" || video.link?.includes?.("twitch") ? twitchLoginOf(video) : "";
  const hasLiveChat =
    video.type === "stream" && ["upcoming", "live", "past"].includes(video.status);
  const hasTwitchChat = !!twitchChannel && video.status === "live";
  const hasLiveTL = video.type === "stream";
  return {
    twitchChannel,
    hasChat: hasLiveChat || hasTwitchChat,
    hasTwitchChat,
    hasLiveTL,
    hasDanmaku:
      hasLiveChat &&
      (video.status === "past" || video.status === "live") &&
      video.topic_id !== "membersonly" &&
      !twitchChannel,
    showChat: ((hasLiveChat || hasTwitchChat) && showLiveChat) || (showTL && hasLiveTL),
    showYtChat: showLiveChat && hasLiveChat,
  };
}

function watchVideoId(id: string | string[] | undefined, sp: URLSearchParams) {
  return (Array.isArray(id) ? id[0] : id) || sp.get("v") || "";
}

function videoTitle(video: Record<string, any>) {
  return (video.title && decodeHTMLEntities(video.title)) || "";
}

// Song and comment highlights sit under the player; on mobile the TL panel replaces them.
function showsHighlights(video: Record<string, any>, isMobile: boolean, showTL: boolean) {
  return !!(video.comments?.length || video.songcount) && (!isMobile || !showTL);
}

// What the page shows of a video around its player, from the video and the chat toggles.
function watchView(
  video: Record<string, any>,
  hasDetails: boolean,
  isMobile: boolean,
  controls: { showTL: boolean; showLiveChat: boolean },
) {
  return {
    ...watchChatFlags(video, controls),
    hasDetails,
    comments: video.comments || [],
    showHighlights: hasDetails && showsHighlights(video, isMobile, controls.showTL),
  };
}
type WatchView = ReturnType<typeof watchView>;

// `children` with the video `data` brings, once it has come (nothing if it failed); with no `data`,
// with null. Under a Suspense boundary, which shows nothing meanwhile.
function LoadedVideo({
  data,
  children,
}: {
  data: Promise<unknown> | null;
  children: (loaded: Record<string, any> | null) => ReactNode;
}) {
  const loaded = data ? ((use(data) as Record<string, any> | null | undefined) ?? null) : null;
  return children(loaded);
}

function isEditorRole(role: string | undefined) {
  return role === "admin" || role === "editor";
}

// Twitch placeholders take their description and category from Twitch (see useTwitchInfo).
function twitchInfoProps(
  twitchChannel: string,
  twitchInfo: { category: string; description: string } | null,
) {
  if (!twitchChannel) return { description: undefined, twitchMeta: undefined };
  return {
    description: twitchInfo?.description ?? "",
    twitchMeta: { category: twitchInfo?.category ?? "" },
  };
}

// How long the YouTube chat waits for the player: after it is ready, to see whether autoplay has
// started loading the video (it then waits for it to play) or was blocked (the video won't start
// by itself, so nothing is left to wait for); and at most.
const CHAT_AFTER_READY_MS = 500;
const CHAT_WAIT_MAX_MS = 4000;
const PLAYER_BUFFERING = 3;

// Whether the player may start the video with sound by itself. Browsers allow it once the user has
// tapped or clicked on the site (desktop Chrome also for sites used often), and the player's frame
// inherits that. Where the browser can't say, a silent sound asks: refused at once, or unheard.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
async function canAutoplay() {
  const nav = navigator as Navigator & { getAutoplayPolicy?: (type: "mediaelement") => string };
  if (nav.getAutoplayPolicy) return nav.getAutoplayPolicy("mediaelement") === "allowed";
  if (navigator.userActivation?.hasBeenActive) return true;
  try {
    const sound = new Audio(SILENT_WAV);
    await sound.play();
    sound.pause();
    return true;
  } catch {
    return false;
  }
}

function hasRelatedVideos(video: Record<string, any>) {
  return Boolean(
    video?.simulcasts?.length ||
    video?.clips?.length ||
    video?.sources?.length ||
    video?.same_source_clips?.length ||
    video?.recommendations?.length ||
    video?.refers?.length,
  );
}

// Layout classes for the default and theater ("cinema") modes; on desktop the chat is a fixed
// column on the right that the page pads around.
function watchLayoutClasses(theater: boolean, showChat: boolean, isMobile: boolean) {
  const cinema = theater && !isMobile;
  const desktopChat = showChat && !isMobile;
  return {
    pageClass: cn(
      "relative z-0 box-border flex min-h-screen w-full overflow-x-clip",
      "min-[960px]:items-start min-[960px]:gap-[clamp(12px,1.6vw,20px)] min-[960px]:px-[clamp(12px,1.8vw,24px)] min-[960px]:pt-[calc(var(--nav-header-height,0px)+0.5rem)] min-[960px]:pb-[clamp(1.5rem,3vw,3rem)]",
      "max-[959px]:flex-col max-[959px]:pt-[calc(var(--nav-header-height,0px)+0.5rem)]",
      desktopChat &&
        (cinema
          ? "min-[960px]:pr-[calc(clamp(320px,24vw,360px)+clamp(12px,1.8vw,24px))]"
          : "min-[960px]:pr-[calc(clamp(320px,24vw,360px)+clamp(12px,1.6vw,20px)+clamp(12px,1.8vw,24px))]"),
    ),
    contentClass: cn(
      "relative z-[1] flex w-full min-w-0 grow items-start overflow-visible",
      cinema ? "flex-col items-stretch" : "flex-row",
      "max-[959px]:flex-col",
    ),
    mainClass: cn(
      "flex min-w-0 flex-1 flex-col",
      cinema ? "w-full max-w-none" : "max-w-[min(100%,1080px)]",
      "max-[959px]:w-full",
    ),
    groupClass: cn("contents", cinema && "block min-[960px]:mx-[calc(-1*clamp(12px,1.8vw,24px))]"),
    screenClass: cn("relative transition-colors", cinema && "-mt-[4px]"),
    playerClass: cn(
      "relative aspect-video h-auto w-full overflow-hidden bg-background [&>div]:absolute [&>div]:inset-0 [&>div]:h-full [&>div]:w-full [&_iframe]:absolute [&_iframe]:inset-0 [&_iframe]:h-full [&_iframe]:w-full",
      cinema && "mx-auto max-w-[calc((100dvh-5rem)*16/9)] shadow-2xl",
    ),
    toolbarShellClass: cn(cinema && "mx-auto w-full max-w-[calc((100dvh-5rem)*16/9)]"),
    chatClass: cn(
      "z-[1] w-full min-w-0",
      "min-[960px]:fixed min-[960px]:bottom-[clamp(12px,1.8vw,24px)] min-[960px]:right-[clamp(12px,1.8vw,24px)] min-[960px]:top-[calc(var(--nav-header-height,0px)+0.5rem)] min-[960px]:w-[clamp(320px,24vw,360px)] min-[960px]:overflow-hidden min-[960px]:rounded-xl",
      "max-[959px]:relative max-[959px]:mt-0 max-[959px]:h-[var(--watch-mobile-chat-height,65dvh)] max-[959px]:min-h-0 max-[959px]:overflow-hidden",
      cinema &&
        "min-[960px]:bottom-0 min-[960px]:right-0 min-[960px]:top-[var(--nav-header-height,0px)] min-[960px]:rounded-none min-[960px]:border-l min-[960px]:border-border min-[960px]:bg-card",
    ),
  };
}

// Shared vertical stack for the SectionPanel panels; px-4 matches WatchInfo's gutter so the
// panels align with the description card.
const stackClass = "flex flex-col gap-3 px-4";

// Twitch streams reach us as placeholders whose Holodex `description` is auto-generated bot
// junk. Pull the real description (channel bio + current title/category) from Twitch instead.
function useTwitchInfo(twitchChannel: string) {
  const [twitchInfo, setTwitchInfo] = useState<{
    title: string;
    category: string;
    description: string;
  } | null>(null);
  useEffect(() => {
    if (!twitchChannel) {
      setTwitchInfo(null);
      return;
    }
    let cancelled = false;
    setTwitchInfo(null);
    api
      .twitchStreamInfo(twitchChannel)
      .then((info) => {
        if (cancelled || !info) return;
        setTwitchInfo({
          title: info.title || "",
          category: info.category || "",
          description: info.description || "",
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [twitchChannel]);
  return twitchInfo;
}

// Alt+T toggles theater mode.
function useTheaterShortcut(toggle: () => void) {
  const onToggle = useEffectEvent(toggle);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        onToggle();
      }
    };
    window.addEventListener("keyup", onKey);
    return () => window.removeEventListener("keyup", onKey);
  }, []);
}

// On mobile the chat fills the viewport below the toolbar; track that height as the viewport,
// the on-screen keyboard and the content above change.
// `showHighlights` and `videoId` change the content above the chat, so they re-measure too.
function useMobileChatHeight(
  enabled: boolean,
  toolbarShell: React.RefObject<HTMLDivElement | null>,
  showHighlights: boolean,
  videoId: string | null,
) {
  const [mobileChatHeight, setMobileChatHeight] = useState("65dvh");
  useEffect(() => {
    if (!enabled) return;

    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const toolbarBottom = toolbarShell.current?.getBoundingClientRect().bottom ?? 0;
        const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
        const next = `${Math.max(0, Math.floor(viewportHeight - toolbarBottom))}px`;
        setMobileChatHeight((current) => (current === next ? current : next));
      });
    };

    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (toolbarShell.current) observer?.observe(toolbarShell.current);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
    };
  }, [enabled, toolbarShell, showHighlights, videoId]);
  return mobileChatHeight;
}

// The page's place while its video loads, empty until it comes (a spinner there showed for the
// rest of a cold wait, 0.3-0.8s on the API, and then went), or the error if it failed.
export function WatchStatus({ hasError }: { hasError: boolean }) {
  return (
    <div className="flex min-h-[calc(100vh-65px)] w-full items-start justify-center px-4 pt-[calc(var(--nav-header-height,0px)+1rem)] min-[960px]:px-[clamp(12px,1.8vw,24px)] min-[960px]:pt-[calc(var(--nav-header-height,0px)+1.5rem)]">
      {hasError ? <ApiErrorMessage /> : null}
    </div>
  );
}

// Liking from the page needs the Holodex Plus extension.
function LikeOnYoutubeButton({ onLike }: { onLike: () => void }) {
  const t = useTranslations();
  const isClient = useIsClient();
  const likeLbl = t("views.watch.likeOnYoutube");
  if (!(isClient && (window as any).HOLODEX_PLUS_INSTALLED)) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={likeLbl}
            onClick={onLike}
          />
        }
      >
        <ThumbsUp className="size-4" />
      </TooltipTrigger>
      <TooltipContent>{likeLbl}</TooltipContent>
    </Tooltip>
  );
}

// Theater mode (desktop), TL panel and live chat toggles for the toolbar.
function WatchToggles({
  isMobile,
  theater,
  onTheater,
  hasLiveTL,
  showTL,
  onShowTL,
  hasChat,
  isTwitchChat,
  showLiveChat,
  onShowLiveChat,
  hasDanmaku,
  loadDanmaku,
  danmaku,
  onDanmaku,
  onDanmakuFullscreen,
}: {
  isMobile: boolean;
  theater: boolean;
  onTheater: () => void;
  hasLiveTL: boolean;
  showTL: boolean;
  onShowTL: (value: boolean) => void;
  hasChat: boolean;
  isTwitchChat: boolean;
  showLiveChat: boolean;
  onShowLiveChat: (value: boolean) => void;
  hasDanmaku: boolean;
  // The danmaku's code, a past stream's or a live one's.
  loadDanmaku: () => Promise<unknown>;
  danmaku: boolean;
  onDanmaku: (value: boolean) => void;
  onDanmakuFullscreen: () => void;
}) {
  const t = useTranslations();
  const theaterLbl = t("views.watch.theaterMode");
  const tlLbl = showTL ? t("views.watch.chat.hideTLBtn") : t("views.watch.chat.showTLBtn");
  const danmakuLbl = danmaku
    ? t("views.watch.chat.hideDanmaku")
    : t("views.watch.chat.showDanmaku");
  const fullscreenLbl = t("views.watch.chat.danmakuFullscreen");
  return (
    <>
      {!isMobile ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                pressed={theater}
                aria-label={theaterLbl}
                onPressedChange={() => onTheater()}
              />
            }
          >
            <Maximize className="size-5" />
          </TooltipTrigger>
          <TooltipContent>{theaterLbl}</TooltipContent>
        </Tooltip>
      ) : null}
      {hasLiveTL ? (
        <Tooltip>
          <TooltipTrigger
            render={<Toggle pressed={showTL} aria-label={tlLbl} onPressedChange={onShowTL} />}
          >
            <icons.TlChatIcon className="size-5" />
          </TooltipTrigger>
          <TooltipContent>{tlLbl}</TooltipContent>
        </Tooltip>
      ) : null}
      {hasChat ? (
        <Toggle
          pressed={showLiveChat}
          aria-label={t("views.watch.chat.ytChatLabel")}
          onPressedChange={onShowLiveChat}
        >
          {isTwitchChat ? (
            <icons.MessageSquareText className="size-5" />
          ) : (
            <icons.YtChatIcon className="size-5" />
          )}
        </Toggle>
      ) : null}
      {hasDanmaku ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                pressed={danmaku}
                aria-label={danmakuLbl}
                onPressedChange={onDanmaku}
                {...preloadOnIntent(loadDanmaku)}
              />
            }
          >
            <DanmakuIcon className="size-5" />
          </TooltipTrigger>
          <TooltipContent>{danmakuLbl}</TooltipContent>
        </Tooltip>
      ) : null}
      {/* The player's own full screen holds only its frame, so the danmaku over it would be
          left behind: this one takes the player's box, frame and danmaku both. Hidden where the
          browser can't (an iPhone's, see the boot script). */}
      {hasDanmaku && danmaku ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={fullscreenLbl}
                data-needs-fullscreen=""
                onClick={onDanmakuFullscreen}
              />
            }
          >
            <Fullscreen className="size-5" />
          </TooltipTrigger>
          <TooltipContent>{fullscreenLbl}</TooltipContent>
        </Tooltip>
      ) : null}
    </>
  );
}

// Songs, comments (desktop), related videos, the editor panel and the playlist under the info.
function WatchDetails({
  video,
  comments,
  isMobile,
  isEditor,
  playlist,
  onTimeJump,
  onPlaylistNext,
}: {
  video: Record<string, any>;
  comments: any[];
  isMobile: boolean;
  isEditor: boolean;
  playlist: ReturnType<typeof useWatchPlaylist> | null;
  onTimeJump: (time: number) => void;
  onPlaylistNext: () => void;
}) {
  const hasComments = comments.length > 0;
  const hasRelated = hasRelatedVideos(video);
  // Both are known only in the browser (the signed-in role, a playlist's videos), so their code
  // loads when they are wanted rather than with every watch page.
  const quickEditor = useLoadedModule(loadWatchQuickEditor, isEditor);
  const playlistPanel = useLoadedModule(loadWatchPlaylist, !!playlist);
  const showRail = Boolean((isEditor && quickEditor) || (playlist && playlistPanel));
  if (!(video?.songcount || (!isMobile && hasComments) || hasRelated || showRail)) return null;
  return (
    <div className={cn(stackClass, "pb-4")}>
      {video?.songcount ? (
        <WatchSideBar
          key="songs"
          video={video}
          showSongs
          showRelations={false}
          onTimeJump={onTimeJump}
        />
      ) : null}
      {!isMobile && hasComments ? (
        <WatchComments
          key="comments"
          comments={comments}
          video={video}
          limit={0}
          onTimeJump={onTimeJump}
        />
      ) : null}
      {hasRelated ? (
        <WatchSideBar
          key="related"
          video={video}
          showSongs={false}
          showRelations
          onTimeJump={onTimeJump}
        />
      ) : null}
      {isEditor && quickEditor ? <quickEditor.WatchQuickEditor video={video} /> : null}
      {playlist && playlistPanel ? (
        <playlistPanel.WatchPlaylist
          playlist={playlist.playlist}
          hasError={playlist.hasError}
          currentIndex={playlist.currentIndex}
          onNext={onPlaylistNext}
        />
      ) : null}
    </div>
  );
}

// Loads the video on navigation, resetting the page's controls, prefetching the live viewer
// counts and recording the visit. A video opened from a card renders from the card's data right
// away (see watch-preload) and `hasDetails` turns on once the full video has loaded. The full
// video the server rendered the page with (`initialVideo`) needs no request.
function useWatchVideo(
  videoId: string,
  clipLangsParam: () => string,
  resetControls: () => void,
  initialVideo?: Record<string, any>,
  listedVideo?: Record<string, any>,
) {
  const serverVideo = useRef(initialVideo);
  const fullVideo = (id: string) =>
    serverVideo.current && String(serverVideo.current.id) === id ? serverVideo.current : undefined;
  // What a card shows of it: a pressed card's (see watch-preload), or the server's live list's.
  const listed = useRef(listedVideo);
  const cardVideo = (id: string) =>
    readWatchSeed(id) ??
    (listed.current && String(listed.current.id) === id ? listed.current : undefined);
  const [video, setVideo] = useState<Record<string, any>>(
    () => fullVideo(videoId) ?? cardVideo(videoId) ?? empty,
  );
  const [isLoading, setIsLoading] = useState(() => !fullVideo(videoId) && !cardVideo(videoId));
  const [hasDetails, setHasDetails] = useState(() => !!fullVideo(videoId));
  const [hasError, setHasError] = useState(false);
  const onReset = useEffectEvent(resetControls);
  const langs = useEffectEvent(clipLangsParam);
  useEffect(() => {
    if (!videoId) {
      setHasError(true);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    window.scrollTo(0, 0);
    const full = fullVideo(videoId);
    const seed = full ?? cardVideo(videoId);
    setVideo(seed ?? empty);
    onReset();
    setIsLoading(!seed);
    setHasDetails(!!full);
    setHasError(false);

    // Start the direct live-viewer lookups alongside the video metadata request so the toolbar
    // badge doesn't pop in one request later than the rest of the page. The shared viewer
    // clients deduplicate these with LiveViewers' own refresh. Without card data, an id that
    // looks like YouTube's also starts loading the player API.
    const twitchLogin = seed ? twitchLoginOf(seed) : "";
    if (/^[\w-]{11}$/.test(videoId) && !twitchLogin && (!seed || seed.status === "live"))
      void fetchYoutubeViewerCounts([videoId]);
    if (twitchLogin && seed?.status === "live") void fetchTwitchViewerCounts([twitchLogin]);
    if (!seed && /^[\w-]{11}$/.test(videoId)) void loadYoutubeIframeApi().catch(() => {});

    (full ? Promise.resolve(full) : loadWatchVideo(videoId, langs()))
      .then((data) => {
        if (cancelled) return;
        // Without card data, the Twitch login is only known from the fetched video metadata.
        const login = twitchLoginOf(data);
        if (data.status === "live" && login) void fetchTwitchViewerCounts([login]);

        // The details are mostly below the player, so render them without blocking the
        // main thread the player's iframe may share.
        startTransition(() => {
          setVideo(data);
          setIsLoading(false);
          setHasDetails(true);
        });
        document.title = videoTitle(data) || "Holodex";
        addWatchedVideo(data);
      })
      .catch((e) => {
        console.error(e);
        // A page rendered from card data keeps its player; only the details are missing.
        if (!cancelled && !seed) {
          setHasError(true);
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [videoId]);
  return { video, setVideo, isLoading, hasDetails, hasError };
}

// The Twitch embed for Twitch streams, otherwise the YouTube player, plus the overlay target.
function WatchPlayer({
  video,
  twitchChannel,
  className,
  player,
  danmaku,
  onCurrentTime,
  onPlaying,
  onEnded,
  onStarted,
}: {
  video: Record<string, any>;
  twitchChannel: string;
  className: string;
  player: React.RefObject<YoutubePlayerHandle | null>;
  // Danmaku over the video, when they are on and their code has loaded.
  danmaku: {
    Danmaku: React.ComponentType<DanmakuProps>;
    currentTime: number;
    playing: boolean;
    enabled: boolean;
    box: React.RefObject<HTMLDivElement | null>;
  } | null;
  onCurrentTime: (time: number) => void;
  // Whether the video is playing (not paused, buffering, ended or not yet started).
  onPlaying: (playing: boolean) => void;
  onEnded: () => void;
  onStarted: () => void;
}) {
  const sp = useSearchParams();
  const app = useAppState();
  const timeOffset = Number(sp.get("t") || 0) || 0;
  return (
    <div className="relative">
      {video.id && twitchChannel ? (
        <TwitchPlayer
          key={twitchChannel}
          channel={twitchChannel}
          className={className}
          onEnded={onEnded}
        />
      ) : null}
      {video.id && !twitchChannel ? (
        <YoutubePlayer
          ref={player}
          className={className}
          videoId={video.id}
          start={timeOffset}
          autoplay
          lang={getYTLangFromState({ settings: { lang: app.settings.lang } })}
          onReady={(p) => {
            player.current = p;
            // Autoplay may be blocked, and then the video won't start by itself.
            setTimeout(async () => {
              if ((await p.getPlayerState()) !== PLAYER_BUFFERING) onStarted();
            }, CHAT_AFTER_READY_MS);
          }}
          onPlaying={() => {
            onStarted();
            onPlaying(true);
          }}
          onPaused={() => onPlaying(false)}
          onBuffering={() => onPlaying(false)}
          onCued={() => onPlaying(false)}
          onUnstarted={() => onPlaying(false)}
          onError={onStarted}
          onCurrentTime={onCurrentTime}
          onEnded={() => {
            onPlaying(false);
            onEnded();
          }}
        >
          {danmaku ? (
            <danmaku.Danmaku
              key={video.id}
              ref={danmaku.box}
              video={video}
              currentTime={danmaku.currentTime}
              playing={danmaku.playing}
              enabled={danmaku.enabled}
            />
          ) : null}
        </YoutubePlayer>
      ) : null}
      <div ref={portalTargetRef(`overlay-${video.id}`)} className="text-[max(1.5vw,16px)]" />
    </div>
  );
}

// Twitch chat for live Twitch streams, otherwise the YouTube chat and/or the TL panel.
function WatchChatPanel({
  className,
  twitchChannel,
  video,
  currentTime,
  showTL,
  showYtChat,
  waitForPlayer,
  onTimeJump,
  onVideoUpdate,
}: {
  className: string;
  twitchChannel: string | null;
  video: Record<string, any>;
  currentTime: number;
  showTL: boolean;
  showYtChat: boolean;
  waitForPlayer: boolean;
  onTimeJump: (time: number) => void;
  onVideoUpdate: (update: any) => void;
}) {
  if (twitchChannel) return <TwitchChat channel={twitchChannel} className={className} />;
  return (
    <WatchLiveChat
      className={className}
      video={video}
      currentTime={currentTime}
      modelValue={{ showTlChat: showTL, showYtChat }}
      waitForPlayer={waitForPlayer}
      onTimeJump={onTimeJump}
      onVideoUpdate={onVideoUpdate}
    />
  );
}

// On mobile the first few comments follow the chat; desktop shows them all under the info.
function WatchMobileComments({
  video,
  comments,
  onTimeJump,
}: {
  video: Record<string, any>;
  comments: any[];
  onTimeJump: (time: number) => void;
}) {
  if (comments.length === 0) return null;
  return (
    <div className={cn(stackClass, "mt-3")}>
      <WatchComments
        key="comments-mobile"
        comments={comments}
        video={video}
        limit={5}
        onTimeJump={onTimeJump}
      />
    </div>
  );
}

// `initialVideo`: the video, when the server loaded it with the page and rendered the page with it.
// `listedVideo`: what a card shows of it, from the server's live list, to render with first.
// `seeds`: its request, when the server started one but left the rendering to the browser.
// `loadingVideo`: the video's request (undefined if slow), when the server sent the page ahead of
// it (a phone's, whose player doesn't depend on the video): the player renders at once, and what
// goes below it from the request as it comes, in the server's response rather than after
// hydration.
// `navigated`: a client-side navigation, which waits for the video (unless it was opened from a
// card, whose data the page renders first), keeping the page being left on screen meanwhile.
export function Watch({
  seeds,
  initialVideo,
  listedVideo,
  loadingVideo,
  navigated = false,
}: {
  seeds?: ApiSeed[];
  initialVideo?: Record<string, any>;
  listedVideo?: Record<string, any>;
  loadingVideo?: Promise<unknown>;
  navigated?: boolean;
}) {
  const params = useParams<{ id?: string | string[] }>();
  const sp = useSearchParams();
  const router = useRouter();
  const app = useAppState();
  const upload = useLoadedModule(loadUploadScript, app.uploadPanel);
  const videoId = watchVideoId(params.id, sp);
  // Only the navigation waits (see navigationWait): once on screen, the page shows its loading
  // state while another video loads.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
  }, []);
  const waited =
    navigated && !shown.current && !initialVideo && videoId && !readWatchSeed(videoId)
      ? use(
          navigationWait(`watch:${videoId}`, () =>
            loadWatchVideo(videoId, app.settings.clipLangs.join(",")),
          ),
        )
      : undefined;
  const [waitedVideo] = useState(waited);
  // A layout effect, so the seeds are in place before useWatchVideo's effect requests the video.
  useLayoutEffect(() => {
    seedApiRequests(seeds);
  }, [seeds]);
  const [showTL, setShowTL] = useState(false);
  const [showLiveChat, setShowLiveChat] = useState(true);
  const [theater, setTheater] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  // Clip language preferences shape the request but changing them shouldn't reload the video.
  const { video, setVideo, isLoading, hasDetails, hasError } = useWatchVideo(
    videoId,
    () => app.settings.clipLangs.join(","),
    () => {
      setShowTL(defaultWatchControlsState.showTL);
      setShowLiveChat(defaultWatchControlsState.showLiveChat);
      setTheater(defaultWatchControlsState.theaterMode);
      writeWatchControlsState(defaultWatchControlsState);
      setCurrentTime(0);
      setVideoPlaying(false);
    },
    initialVideo ?? waitedVideo,
    listedVideo ?? (loadingVideo ? { ...empty, id: videoId, title: "" } : undefined),
  );
  // Until the page has the video itself, what goes below the player comes from its request,
  // under a Suspense boundary kept for the page's life (see the render): taking it away when the
  // video comes would mount that part again. Only such a page has one: elsewhere, a boundary's
  // content can be streamed and revealed apart from the rest, which showed the page without its
  // toolbar for a moment.
  const [streamsBelow] = useState(() => !!loadingVideo);
  const detailsData = loadingVideo && !hasDetails ? loadingVideo : null;
  const player = useRef<YoutubePlayerHandle | null>(null);
  const danmakuBox = useRef<HTMLDivElement | null>(null);
  const layout = useRef<HTMLDivElement | null>(null);
  const toolbarShell = useRef<HTMLDivElement | null>(null);
  const title = videoTitle(video);
  const controls = { showTL, showLiveChat };
  const view = watchView(video, hasDetails, app.isMobile, controls);
  const { twitchChannel, showChat } = view;
  const playlistId = sp.get("playlist");
  const watchPlaylist = useWatchPlaylist(playlistId, video.id);
  // The next video's requests start with the navigation, and it renders from the playlist's data
  // first, as a pressed card's video does.
  const playVideo = (next: any) => {
    if (!next?.id) return;
    preloadWatchVideo(next, app.settings.clipLangs.join(","));
    router.push(`/watch/${next.id}${playlistId ? `?playlist=${playlistId}` : ""}`);
  };
  const playNextVideo = () => playVideo(watchPlaylist.videos[watchPlaylist.currentIndex + 1]);
  // Auto-advance only when the current video is part of the playlist.
  const playNextInPlaylist = () => {
    if (watchPlaylist.currentIndex >= 0) playNextVideo();
  };

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
  const twitchInfo = useTwitchInfo(twitchChannel);
  // YouTube's chat page is about as heavy as its player: loaded together on a slow phone, the video
  // starts 0.66s later. So the chat waits for the video to start (see WatchPlayer), up to
  // CHAT_WAIT_MAX_MS; unless the browser won't start it by itself (a first visit, before any tap or
  // click), which leaves nothing to wait for: the chat then loads with the page, 1s sooner.
  const [playerStarted, setPlayerStarted] = useState(false);
  const onPlayerStarted = () => setPlayerStarted(true);
  useEffect(() => {
    let current = true;
    setPlayerStarted(false);
    const timer = setTimeout(() => setPlayerStarted(true), CHAT_WAIT_MAX_MS);
    void canAutoplay().then((allowed) => {
      if (current && !allowed) setPlayerStarted(true);
    });
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [videoId]);
  useEffect(() => {
    writeWatchControlsState({ showTL, showLiveChat, theaterMode: theater });
  }, [showTL, showLiveChat, theater]);
  useTheaterShortcut(toggleTheater);
  const mobileChat = app.isMobile && showChat;
  const mobileChatHeight = useMobileChatHeight(
    mobileChat,
    toolbarShell,
    view.showHighlights,
    video.id,
  );

  function seekTo(time: number) {
    if (!player.current) return;
    window.scrollTo(0, 0);
    player.current.seekTo(time);
    player.current.playVideo();
  }

  const danmakuOn = view.hasDanmaku && app.settings.danmaku;
  // A live stream's danmaku follow its chat as it comes (LiveDanmaku); a past one's, its replay.
  const liveDanmaku = video.status === "live";
  const liveDanmakuOn = danmakuOn && liveDanmaku;
  const archiveDanmakuCode = useLoadedModule(loadArchiveDanmaku, danmakuOn && !liveDanmaku);
  const liveDanmakuCode = useLoadedModule(loadLiveDanmaku, liveDanmakuOn);
  const DanmakuShown = liveDanmaku
    ? liveDanmakuCode?.LiveDanmaku
    : archiveDanmakuCode?.ArchiveDanmaku;
  const loadDanmaku = liveDanmaku ? loadLiveDanmaku : loadArchiveDanmaku;
  useWarmWhenSettled(loadDanmaku, view.hasDanmaku);
  // While the player starts, the chat replay's first windows (5-15KB each) are fetched, not drawn:
  // the chat and danmaku then show as the video starts, rather than a fetch (0.2-2s) after it.
  // Their images still wait for the video, which they'd slow on a slow phone.
  const replayShown = view.hasDanmaku && !liveDanmaku && (view.showYtChat || danmakuOn);
  const chatChannelId: string | undefined = video.channel?.id;
  const chatMode = app.settings.chatReplayMode;
  const startTime = Number(sp.get("t") || 0) || 0;
  useEffect(() => {
    if (playerStarted || !replayShown || !chatChannelId) return;
    prefetchChatReplay(video.id, chatChannelId, startTime, chatMode);
  }, [playerStarted, replayShown, video.id, chatChannelId, startTime, chatMode]);
  // A live stream's first tick, likewise, when its danmaku are on.
  useEffect(() => {
    if (playerStarted || !liveDanmakuOn || !chatChannelId) return;
    prefetchLiveChat(video.id, chatChannelId, chatMode);
  }, [playerStarted, liveDanmakuOn, video.id, chatChannelId, chatMode]);
  const setDanmaku = (danmaku: boolean) => app.patchSettings({ danmaku });
  // The player's box: the danmaku's parent.
  const danmakuFullscreen = () => {
    void danmakuBox.current?.parentElement?.requestFullscreen?.().catch(() => {});
  };

  function toggleTheater() {
    setTheater((v) => !v);
    requestAnimationFrame(() => {
      if (layout.current) layout.current.scrollTop = 0;
    });
  }

  function handleVideoUpdate(u: any) {
    if (!u?.status || !u?.start_actual) return;

    setVideo((v) => ({
      ...v,
      status: u.status,
      start_actual: typeof u.start_actual === "string" ? u.start_actual : v.start_actual,
    }));
  }

  const {
    pageClass,
    contentClass,
    mainClass,
    groupClass,
    screenClass,
    playerClass,
    toolbarShellClass,
    chatClass,
  } = watchLayoutClasses(theater, showChat, app.isMobile);
  const chatPanel = (shown: Record<string, any>, v: WatchView) =>
    v.showChat ? (
      <WatchChatPanel
        className={chatClass}
        twitchChannel={v.hasTwitchChat ? v.twitchChannel : null}
        video={shown}
        currentTime={currentTime}
        showTL={showTL}
        showYtChat={v.showYtChat}
        waitForPlayer={!playerStarted}
        onTimeJump={seekTo}
        onVideoUpdate={handleVideoUpdate}
      />
    ) : null;
  // The page below the player, for a video: what goes with the player (highlights, toolbar) and
  // what follows it.
  const belowPlayer = (shown: Record<string, any>, v: WatchView) => ({
    withPlayer: (
      <>
        {v.showHighlights ? (
          <WatchHighlights
            key="highlights"
            comments={v.comments}
            video={shown}
            limit={app.isMobile ? 8 : 0}
            onTimeJump={seekTo}
          />
        ) : null}
        <div ref={toolbarShell} className={toolbarShellClass}>
          <WatchToolbar video={shown}>
            <WatchToggles
              isMobile={app.isMobile}
              theater={theater}
              onTheater={toggleTheater}
              hasLiveTL={v.hasLiveTL}
              showTL={showTL}
              onShowTL={setShowTL}
              hasChat={v.hasChat}
              isTwitchChat={v.hasTwitchChat}
              showLiveChat={showLiveChat}
              onShowLiveChat={setShowLiveChat}
              hasDanmaku={v.hasDanmaku}
              loadDanmaku={loadDanmaku}
              danmaku={app.settings.danmaku}
              onDanmaku={setDanmaku}
              onDanmakuFullscreen={danmakuFullscreen}
            />
          </WatchToolbar>
        </div>
      </>
    ),
    after: (
      <>
        {app.isMobile ? (
          <>
            {chatPanel(shown, v)}
            {v.hasDetails ? (
              <WatchMobileComments video={shown} comments={v.comments} onTimeJump={seekTo} />
            ) : null}
          </>
        ) : null}
        <WatchInfo
          key="info"
          video={shown}
          {...twitchInfoProps(v.twitchChannel, twitchInfo)}
          onTimeJump={seekTo}
          actions={<LikeOnYoutubeButton onLike={() => player.current?.sendLikeEvent()} />}
        />
        {v.hasDetails ? (
          <WatchDetails
            video={shown}
            comments={v.comments}
            isMobile={app.isMobile}
            isEditor={isEditorRole(app.userdata?.user?.role)}
            playlist={playlistId ? watchPlaylist : null}
            onTimeJump={seekTo}
            onPlaylistNext={playNextVideo}
          />
        ) : null}
      </>
    ),
  });
  const below = belowPlayer(video, view);
  const playerScreen = (
    <div className={screenClass}>
      <WatchPlayer
        video={video}
        twitchChannel={twitchChannel}
        className={playerClass}
        player={player}
        danmaku={
          danmakuOn && DanmakuShown
            ? {
                Danmaku: DanmakuShown,
                currentTime,
                playing: videoPlaying,
                enabled: playerStarted,
                box: danmakuBox,
              }
            : null
        }
        onCurrentTime={setCurrentTime}
        onPlaying={setVideoPlaying}
        onEnded={playNextInPlaylist}
        onStarted={onPlayerStarted}
      />
    </div>
  );

  if (isLoading || hasError) return <WatchStatus hasError={hasError} />;
  return (
    <div
      className={pageClass}
      style={
        mobileChat
          ? ({ "--watch-mobile-chat-height": mobileChatHeight } as CSSProperties)
          : undefined
      }
    >
      <div ref={layout} className={contentClass}>
        <div className={mainClass}>
          {streamsBelow ? (
            // One boundary for all of it, so it appears at once. A phone's group box draws
            // nothing (display: contents), so the parts being outside it changes nothing.
            <>
              <div className={groupClass}>{playerScreen}</div>
              <Suspense fallback={null}>
                <LoadedVideo data={detailsData}>
                  {(loaded) => {
                    if (!loaded && detailsData) return null;
                    const parts = loaded
                      ? belowPlayer(loaded, watchView(loaded, true, app.isMobile, controls))
                      : below;
                    return (
                      <>
                        {parts.withPlayer}
                        {parts.after}
                      </>
                    );
                  }}
                </LoadedVideo>
              </Suspense>
            </>
          ) : (
            <>
              <div className={groupClass}>
                {playerScreen}
                {below.withPlayer}
              </div>
              {below.after}
            </>
          )}
        </div>
      </div>
      {!app.isMobile ? chatPanel(video, view) : null}
      {/* Opens once its code is there: warmed when the toolbar's menu opens (WatchToolbar). */}
      <Dialog open={app.uploadPanel && !!upload} onOpenChange={app.setUploadPanel}>
        <DialogContent className="max-h-[500px] max-w-[80%] p-0">
          {upload ? (
            <upload.UploadScript
              key={video.id}
              videoData={video}
              onClose={() => app.setUploadPanel(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
