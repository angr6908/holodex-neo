"use client";

import { useEffect, useMemo, useRef } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { VideoCard, VideoCardMenuScope } from "@/components/video/VideoCard";
import { cn } from "@/lib/utils";

export function VirtualVideoCardList({
  playlist,
  includeChannel,
  includeAvatar,
  hideThumbnail = false,
  horizontal = true,
  activeId = null,
  disableDefaultClick,
  activePlaylistItem,
  activeIndex = -1,
  pageMode,
  ...rest
}: {
  playlist: Record<string, any>;
  includeChannel?: boolean;
  includeAvatar?: boolean;
  hideThumbnail?: boolean;
  horizontal?: boolean;
  keeps?: number;
  pageMode?: boolean;
  activeId?: string | null;
  disableDefaultClick?: boolean;
  activePlaylistItem?: boolean;
  activeIndex?: number;
  [key: string]: any;
}) {
  const itemRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const videos = useMemo(() => playlist?.videos || [], [playlist]);

  useEffect(() => {
    if (activeIndex < 0) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <ScrollArea
      className={cn(
        "[&>[data-slot=scroll-area-viewport]]:overscroll-contain",
        !pageMode &&
          "max-h-[min(70dvh,36rem)] [&>[data-slot=scroll-area-viewport]]:max-h-[inherit]",
      )}
    >
      <VideoCardMenuScope videos={videos}>
        {videos.map((video: any, index: number) => (
          <div
            key={video.id}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
            className="relative px-1 py-1.5"
            aria-current={index === activeIndex ? "true" : undefined}
          >
            <VideoCard
              video={video}
              includeChannel={includeChannel}
              includeAvatar={includeAvatar}
              hideThumbnail={hideThumbnail}
              horizontal={horizontal}
              active={activePlaylistItem ? index === activeIndex : video.id === activeId}
              activePlaylistItem={activePlaylistItem}
              disableDefaultClick={disableDefaultClick}
              parentPlaylistId={playlist?.id || "local"}
              {...rest}
            />
          </div>
        ))}
      </VideoCardMenuScope>
    </ScrollArea>
  );
}
