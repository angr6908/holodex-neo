"use client";

import Link from "@/components/common/IntentLink";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { ChannelChip } from "@/components/channel/ChannelChip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { LiveViewers } from "@/components/watch/LiveViewers";
import * as icons from "@/lib/icons";
import { ArrowLeft } from "@/lib/icons";
import {
  loadUploadScript,
  loadVideoCardMenu,
  preload,
  useLoadedModule,
  useWarmWhenSettled,
} from "@/lib/lazy";
import { useAppState } from "@/lib/store";
import { type Clock, useClock } from "@/lib/clock";
import { dayjs, formatDistance, formatDuration, titleTimeString } from "@/lib/time";
import { twitchLoginOf } from "@/lib/twitch-viewers";
import { useTick } from "@/lib/ticker";
import { elapsedLiveDuration } from "@/lib/video-format";

// YouTube ids are 11 URL-safe chars; those get the direct-from-YouTube live count. Twitch
// streams (twitch link/channel/type) get the direct-from-Twitch count instead.
function isYoutubeVideo(video: Record<string, any>) {
  return (
    /^[\w-]{11}$/.test(video.id || "") &&
    video.type !== "twitch" &&
    !video.link?.includes?.("twitch")
  );
}

function topicSearchUrl(video: Record<string, any>) {
  const topic = video.topic_id || "";
  if (!topic) return "#";
  const capitalizedTopic = topic[0].toUpperCase() + topic.slice(1);
  let q = `type,value,text\ntopic,"${topic}","${capitalizedTopic}"`;
  if (video.channel?.org) q += `\norg,${video.channel.org},${video.channel.org}`;
  return `/search?${new URLSearchParams({ q })}`;
}

// Countdown for upcoming streams, elapsed time while live (turning each second with the cards'
// live durations), duration for archives, as of the page's clock.
function watchTimeLabel(
  video: Record<string, any>,
  locale: string,
  t: ReturnType<typeof useTranslations>,
  clock: Clock,
): ReactNode {
  if (video.status === "upcoming")
    return formatDistance(
      video.start_scheduled,
      locale,
      t,
      true,
      dayjs(clock.now()),
      clock.timeZone,
    );
  if (video.status === "live")
    return video.start_actual ? <LiveElapsed start={video.start_actual} clock={clock} /> : null;
  if (video.status === "past" && video.duration) return formatDuration(video.duration * 1000);
  return null;
}

function LiveElapsed({ start, clock }: { start: string; clock: Clock }) {
  return <>{elapsedLiveDuration(start, useTick(1000) ?? clock.now())}</>;
}

function WatchStreamMeta({ video }: { video: Record<string, any> }) {
  const t = useTranslations();
  const locale = useLocale();
  const isYoutube = isYoutubeVideo(video);
  const twitchLogin = isYoutube ? "" : twitchLoginOf(video);
  const isLive = video.status === "live";
  const clock = useClock();
  const timeLabel = watchTimeLabel(video, locale, t, clock);
  const absoluteTimeString = titleTimeString(
    video.available_at,
    locale,
    clock.timeZone,
    clock.now(),
  );
  const mentions: any[] = video.mentions || [];

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-sm text-muted-foreground">
      {isLive && isYoutube ? (
        <LiveViewers key={video.id} platform="youtube" id={video.id} initial={video._ccv} />
      ) : null}
      {isLive && !isYoutube && twitchLogin ? (
        <LiveViewers key={twitchLogin} platform="twitch" id={twitchLogin} initial={video._ccv} />
      ) : null}
      {video.topic_id ? (
        <Badge
          render={
            <Link
              href={topicSearchUrl(video)}
              className="inline-flex shrink-0 items-center gap-1.5 capitalize no-underline font-ibm"
            />
          }
          variant="secondary"
        >
          <icons.Tag className="size-3.5" />
          {video.topic_id}
        </Badge>
      ) : null}
      {timeLabel ? (
        <Tooltip>
          <TooltipTrigger
            render={<Badge variant="secondary" className="shrink-0 gap-1.5 cursor-default" />}
          >
            <icons.Clock className="size-3.5" />
            <span className="font-ibm">{timeLabel}</span>
          </TooltipTrigger>
          <TooltipContent className="whitespace-pre-line text-center">
            {absoluteTimeString}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {mentions.length > 0 ? (
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain">
          {mentions.map((mention: any) => (
            <span key={mention.id} className="shrink-0">
              <ChannelChip channel={mention} size={32} />
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function WatchToolbarActions({
  video,
  children,
}: {
  video: Record<string, any>;
  children?: React.ReactNode;
}) {
  const app = useAppState();
  const t = useTranslations();
  const [menuWanted, setMenuWanted] = useState(false);
  // The menu is the cards' (loaded on its own, warmed once the page settles), and opens once its
  // code is there rather than empty. A past video's menu offers the script upload, whose dialog
  // loads as the menu opens.
  useWarmWhenSettled(loadVideoCardMenu);
  const menu = useLoadedModule(loadVideoCardMenu, menuWanted);
  const menuOpen = menuWanted && !!menu;
  const setMenuOpen = setMenuWanted;
  const isPast = video.status === "past";
  useEffect(() => {
    if (menuOpen && isPast) preload(loadUploadScript);
  }, [menuOpen, isPast]);
  const hasSaved = app.playlist.some((item) => item.id === video.id);
  const saveLabel = hasSaved
    ? t("views.watch.removeFromPlaylist")
    : t("views.watch.saveToPlaylist");

  function toggleSaved() {
    if (hasSaved) app.removeFromPlaylist(video.id);
    else app.addToPlaylist(video);
  }
  const reloadVideo = () => {
    const curr = document.querySelector('[id^="youtube-player"]') as HTMLIFrameElement | null;
    if (curr?.contentWindow) curr.contentWindow.location.replace(curr.src);
  };

  return (
    <div className="flex shrink-0 items-center gap-1">
      {children}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t("views.watch.reloadVideoFrame")}
              onClick={reloadVideo}
            />
          }
        >
          <icons.RefreshCw className="size-5" />
        </TooltipTrigger>
        <TooltipContent>{t("views.watch.reloadVideoFrame")}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Toggle pressed={hasSaved} aria-label={saveLabel} onPressedChange={toggleSaved} />
          }
        >
          {hasSaved ? <icons.Check className="size-5" /> : <icons.SquarePlus className="size-5" />}
        </TooltipTrigger>
        <TooltipContent>{saveLabel}</TooltipContent>
      </Tooltip>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t("component.common.moreActions")}
                  />
                }
              />
            }
          >
            <icons.MoreVertical className="size-5" />
          </TooltipTrigger>
          <TooltipContent>{t("component.common.moreActions")}</TooltipContent>
        </Tooltip>
        <PopoverContent align="end" sideOffset={8} className="w-56">
          {menu ? <menu.VideoCardMenu video={video} close={() => setMenuOpen(false)} /> : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function WatchToolbar({
  video,
  children,
}: {
  video: Record<string, any>;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  return (
    <TooltipProvider>
      <div className="sticky top-[var(--nav-h)] z-40 flex items-center gap-2 border-b bg-background px-3 py-2 max-[959px]:top-[calc(var(--nav-h)+var(--pad-y))] lg:px-4">
        <Button type="button" size="icon" variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="size-5" />
        </Button>
        <WatchStreamMeta video={video} />
        <WatchToolbarActions video={video}>{children}</WatchToolbarActions>
      </div>
    </TooltipProvider>
  );
}
