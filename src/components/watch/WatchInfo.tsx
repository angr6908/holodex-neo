"use client";

import Link from "@/components/common/IntentLink";
import { useLocale, useTranslations } from "next-intl";
import { type MouseEvent, type ReactNode, useMemo } from "react";
import { OrgLink } from "@/components/common/OrgLink";
import { ChannelImg } from "@/components/channel/ChannelImg";
import { ChannelSocials } from "@/components/channel/ChannelSocials";
import { TruncatedText } from "@/components/common/TruncatedText";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { decodeHTMLEntities, formatCount } from "@/lib/functions";
import { Gamepad2, TwitchIcon } from "@/lib/icons";
import { useAppState } from "@/lib/store";
import { channelDisplayName, channelGroup, linkifyVideoTimestamps } from "@/lib/video-format";
import { channelIntent } from "@/lib/channel-requests";

type WatchInfoProps = {
  video: Record<string, any>;
  actions?: ReactNode;
  noSubCount?: boolean;
  description?: string;
  twitchMeta?: { category?: string };
  onTimeJump?: (time: number) => void;
};

// The JP title is preferred unless the English-name setting is on (falling back either way).
function videoTitle(video: Record<string, any>, useEnglishName: boolean) {
  if (!video.jp_name) return video.title;
  return useEnglishName ? video.title || video.jp_name : video.jp_name || video.title;
}

function WatchChannelMeta({
  orgText,
  org,
  subCountText,
  subscriberCount,
}: {
  orgText: string | null;
  org: string | null;
  subCountText: string | null;
  subscriberCount?: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
      {orgText && org ? (
        <OrgLink org={org} className="no-underline hover:underline">
          {orgText}
        </OrgLink>
      ) : null}
      {orgText && subCountText ? <span>·</span> : null}
      {subCountText ? (
        <Tooltip>
          <TooltipTrigger>
            <span className="cursor-default">{subCountText}</span>
          </TooltipTrigger>
          <TooltipContent>{subscriberCount?.toLocaleString()}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

// Twitch stream meta and the description, whose timestamp links seek the player.
function WatchDescriptionCard({
  videoId,
  description,
  twitchMeta,
  onTimeJump,
}: {
  videoId: string;
  description?: string;
  twitchMeta?: { category?: string };
  onTimeJump?: (time: number) => void;
}) {
  const app = useAppState();
  const t = useTranslations();
  const redirectMode = app.settings.redirectMode;
  const processedMessage = useMemo(
    () => linkifyVideoTimestamps(description, videoId, redirectMode),
    [description, videoId, redirectMode],
  );

  function handleClick(e: MouseEvent) {
    const target = e.target as HTMLElement;
    if (target.matches(".comment-chip")) {
      onTimeJump?.(Number(target.getAttribute("data-time") || 0));
      e.preventDefault();
    }
  }

  if (!twitchMeta && !description) return null;
  return (
    <div className="px-4 pb-4">
      <div className="overflow-hidden rounded-xl border border-border/60 bg-card/50">
        {twitchMeta ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-muted/30 px-4 py-2.5">
            <Badge className="gap-1 border-transparent bg-twitch text-white">
              <TwitchIcon />
              Twitch
            </Badge>
            {twitchMeta.category ? (
              <Badge variant="outline" className="gap-1">
                <Gamepad2 />
                {twitchMeta.category}
              </Badge>
            ) : null}
          </div>
        ) : null}
        {description ? (
          // Delegates clicks from the timestamp links in the description (see WatchComments).
          <div
            role="presentation"
            className="px-4 py-3.5 text-sm leading-relaxed text-muted-foreground"
            onClick={handleClick}
          >
            <TruncatedText
              html={processedMessage}
              lines={4}
              renderButton={(expanded) =>
                expanded ? t("component.description.showLess") : t("component.description.showMore")
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function WatchInfo({
  video,
  onTimeJump,
  noSubCount = false,
  description,
  twitchMeta,
  actions,
}: WatchInfoProps) {
  const app = useAppState();
  const t = useTranslations();
  const locale = useLocale();
  const lang = locale;
  const ch = video.channel ?? {};
  const chName = channelDisplayName(ch, app.settings.useEnglishName);
  const group = channelGroup(ch);
  const orgText = ch.org ? ch.org + (group ? ` / ${group}` : "") : null;

  const subCountText =
    !noSubCount && ch.subscriber_count
      ? t("component.channelInfo.subscriberCount", { n: formatCount(ch.subscriber_count, lang) })
      : null;
  const title = decodeHTMLEntities(videoTitle(video, app.settings.useEnglishName));
  const desc = description ?? video.description;

  return (
    <>
      <section className="flex flex-col gap-0 px-4 pt-4">
        {/* Title */}
        <h1 className="text-xl font-semibold leading-snug text-foreground">{title}</h1>

        {/* Channel row */}
        <div className="mt-4 flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <ChannelImg channel={ch} size={48} className="shrink-0" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <Link
                href={`/channel/${ch.id}`}
                {...channelIntent(ch.id)}
                className="truncate text-base font-medium text-foreground no-underline hover:underline"
              >
                {chName}
              </Link>
              <WatchChannelMeta
                orgText={orgText}
                org={ch.org || null}
                subCountText={subCountText}
                subscriberCount={ch.subscriber_count}
              />
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {actions}
            <ChannelSocials channel={ch} />
          </div>
        </div>

        {video.type === "placeholder" && video.certainty !== "certain" ? (
          <p className="mt-3 pb-4 text-xs text-muted-foreground">
            {t("component.videoCard.uncertainPlaceholder")}
          </p>
        ) : (
          <div className="pb-4" />
        )}
      </section>
      <WatchDescriptionCard
        videoId={video.id}
        description={desc}
        twitchMeta={twitchMeta}
        onTimeJump={onTimeJump}
      />
    </>
  );
}
