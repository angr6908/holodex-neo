"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { ArchiveChat } from "@/components/chat/ArchiveChat";
import { ArchiveTranslations } from "@/components/chat/ArchiveTranslations";
import { LiveTranslations } from "@/components/chat/LiveTranslations";
import { Card, CardContent } from "@/components/ui/card";
import { CHAT_EMBED_SANDBOX } from "@/lib/consts";
import { useIsClient } from "@/lib/hooks";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";

// Members-only archives show TLs only once the player has a position (i.e. the viewer has access).
function canShowArchiveTl(video: Record<string, any> | null | undefined, currentTime: number) {
  return video?.topic_id !== "membersonly" || currentTime > 0;
}

// Live/upcoming streams get the live TL feed, archives the timed one, members-only archives a
// notice until playback starts.
function TranslationPane({
  video,
  currentTime,
  className,
  split,
  stickBottom,
  useLocalSubtitleToggle,
  onVideoUpdate,
  onTimeJump,
}: {
  video?: Record<string, any> | null;
  currentTime: number;
  className: string;
  /** Both chat panes are shown, so they split the height. */
  split: boolean;
  stickBottom: boolean;
  useLocalSubtitleToggle: boolean;
  onVideoUpdate?: (obj: any) => void;
  onTimeJump?: (time: number, a?: boolean, b?: boolean) => void;
}) {
  const t = useTranslations();
  const isLiveTLVideo = ["live", "upcoming"].includes(video?.status ?? "");
  if (video && isLiveTLVideo)
    return (
      <LiveTranslations
        video={video}
        className={className}
        currentTime={currentTime}
        useLocalSubtitleToggle={useLocalSubtitleToggle}
        onVideoUpdate={onVideoUpdate}
      />
    );
  if (video && canShowArchiveTl(video, currentTime))
    return (
      <ArchiveTranslations
        video={video}
        className={className}
        currentTime={currentTime}
        useLocalSubtitleToggle={useLocalSubtitleToggle}
        onTimeJump={onTimeJump}
      />
    );
  return (
    <Card
      className={cn(
        "box-border flex flex-col p-0 text-sm",
        split ? "min-h-0 flex-1 basis-0" : "min-h-0 flex-1",
      )}
    >
      <CardContent
        className={cn(
          "min-h-0 flex-1 overflow-auto px-0 text-base leading-normal",
          stickBottom && "order-2",
        )}
      >
        {t("views.watch.chat.membersOnlyTl")}
      </CardContent>
    </Card>
  );
}

export function WatchLiveChat({
  video,
  currentTime = 0,
  modelValue,
  className = "",
  fluid = false,
  useLocalSubtitleToggle = false,
  waitForPlayer = false,
  onVideoUpdate,
  onTimeJump,
}: {
  video?: Record<string, any> | null;
  currentTime?: number;
  modelValue: { showTlChat: boolean; showYtChat: boolean };
  // Hold the chat back while the page's player starts (see the watch page).
  waitForPlayer?: boolean;
  className?: string;
  fluid?: boolean;
  scale?: number;
  useLocalSubtitleToggle?: boolean;
  onVideoUpdate?: (obj: any) => void;
  onTimeJump?: (time: number, a?: boolean, b?: boolean) => void;
}) {
  const appStore = useAppState();
  const t = useTranslations();
  // The embed's address names this page's host, known after hydration.
  const isClient = useIsClient();
  const showTlChat = modelValue.showTlChat;
  const showYtChat = modelValue.showYtChat;
  // A past stream's chat is replayed here (ArchiveChat), with no frame from YouTube: its replay
  // frame only followed the video with the Holodex+ extension.
  const isArchive = video?.status === "past";
  const liveChatUrl = useMemo(() => {
    if (!video || isArchive || !isClient || waitForPlayer) return null;
    const q = new URLSearchParams({
      v: video.id,
      embed_domain: window.location.hostname,
      dark_theme: appStore.settings.darkMode ? "1" : "0",
    });
    return `https://www.youtube.com/live_chat?${q}`;
  }, [video, isArchive, appStore.settings.darkMode, isClient, waitForPlayer]);
  const paneClass = showTlChat && showYtChat ? "min-h-0 flex-1 basis-0" : "min-h-0 flex-1";
  const tlPanelClass = cn(
    paneClass,
    appStore.settings.liveTlStickBottom && "order-2",
    !showYtChat && "pb-[env(safe-area-inset-bottom)]",
  );
  const embeddedChatClass = cn(
    "relative min-h-0 w-full [&>iframe]:absolute [&>iframe]:z-[3] [&>iframe]:h-full [&>iframe]:w-full [&>iframe]:embed-frame",
    paneClass,
  );

  return (
    <div
      className={cn(
        "relative z-0 flex min-h-0 flex-col overflow-hidden rounded-[inherit] text-base",
        fluid && "h-full w-full min-w-0",
        className,
      )}
    >
      {showTlChat ? (
        <TranslationPane
          video={video}
          currentTime={currentTime}
          className={tlPanelClass}
          split={showTlChat && showYtChat}
          stickBottom={appStore.settings.liveTlStickBottom}
          useLocalSubtitleToggle={useLocalSubtitleToggle}
          onVideoUpdate={onVideoUpdate}
          onTimeJump={onTimeJump}
        />
      ) : null}
      {showYtChat && isArchive && video ? (
        <ArchiveChat
          video={video}
          currentTime={currentTime}
          enabled={!waitForPlayer}
          className={paneClass}
        />
      ) : null}
      {showYtChat && !isArchive ? (
        <div className={embeddedChatClass}>
          {/* Added with its address, once that is known, rather than added empty and given one:
              an iframe with none would load this page into itself. Until the chat draws (0.8-1s
              on a slow phone, even when it starts with the page) the pane stays empty, as
              YouTube's does: a loading notice would show for a moment and be covered. */}
          {liveChatUrl ? (
            <iframe
              src={liveChatUrl}
              title={t("views.watch.chat.ytChatLabel")}
              sandbox={CHAT_EMBED_SANDBOX}
              frameBorder={0}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
