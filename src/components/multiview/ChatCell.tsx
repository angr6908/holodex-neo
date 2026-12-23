"use client";

import { ChevronLeft, ChevronRight, Languages, MessageCircle, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WatchLiveChat } from "@/components/watch/WatchLiveChat";
import { CHAT_EMBED_SANDBOX } from "@/lib/consts";
import { useHostname } from "@/lib/hooks";
import { useMultiviewStore } from "@/lib/multiview-store";
import { useAppState } from "@/lib/store";
import { videoDataPending } from "@/lib/mv-utils";
import { channelDisplayName } from "@/lib/video-format";

function twitchChatUrl(videoId: string | undefined, hostname: string, darkMode: boolean) {
  if (!videoId) return "";
  return `https://www.twitch.tv/embed/${videoId}/chat?parent=${hostname || "localhost"}${darkMode ? "&darkpopout" : ""}`;
}

// Previous / channel picker / next, over the cell's list of active videos.
function ChatChannelSwitcher({
  channels,
  selectedTab,
  onSelect,
}: {
  channels: { text: string; value: number }[];
  selectedTab: number;
  onSelect: (index: number) => void;
}) {
  const t = useTranslations();
  return (
    <div className="flex items-center gap-1 border-b px-1 py-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("component.common.previous")}
        disabled={selectedTab <= 0}
        onClick={() => onSelect(selectedTab - 1)}
      >
        <ChevronLeft />
      </Button>
      <Select
        value={selectedTab >= 0 ? String(selectedTab) : ""}
        onValueChange={(value) => {
          if (value) onSelect(Number(value));
        }}
      >
        <SelectTrigger size="sm" className="min-w-0 flex-1" disabled={!channels.length}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {channels.map((channel) => (
            <SelectItem key={channel.value} value={String(channel.value)}>
              {channel.text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("component.common.next")}
        disabled={selectedTab < 0 || selectedTab >= channels.length - 1}
        onClick={() => onSelect(selectedTab + 1)}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

export function ChatCell({
  item,
  cellWidth = 0,
  tl = false,
  onDelete,
}: {
  item: any;
  cellWidth?: number;
  tl?: boolean;
  onDelete?: (id: string) => void;
}) {
  const app = useAppState();
  const t = useTranslations();
  const store = useMultiviewStore();
  const hostname = useHostname();
  const content = store.layoutContent[item.i];
  const [showTlChat, setShowTlChat] = useState(tl);
  const [showYtChat, setShowYtChat] = useState(!tl);
  const activeVideos = store.activeVideos;
  const deleteLabel = t("views.multiview.deleteCell");
  const currentTab = content?.currentTab ?? 0;
  const selectedTab = activeVideos.length ? Math.min(currentTab, activeVideos.length - 1) : -1;
  const currentVideo = selectedTab >= 0 ? activeVideos[selectedTab] : null;
  const videoCellId = useMemo(
    () =>
      Object.keys(store.layoutContent).find(
        (key) => store.layoutContent[key]?.video === currentVideo,
      ),
    [store.layoutContent, currentVideo],
  );
  const currentTime = videoCellId ? store.layoutContent[videoCellId]?.currentTime || 0 : 0;
  const channels = activeVideos.map((video: any, index: number) => ({
    // Empty while the video's data is on its way, rather than its ID, which the name would replace.
    text: videoDataPending(video)
      ? ""
      : channelDisplayName(video.channel, app.settings.useEnglishName) || video.id,
    value: index,
  }));
  const twitchChatLink = twitchChatUrl(currentVideo?.id, hostname, app.settings.darkMode);
  const chatModes = [showYtChat ? "yt" : "", showTlChat ? "tl" : ""].filter(Boolean);

  function setCurrentTab(value: number) {
    store.setLayoutContentWithKey({ id: item.i, key: "currentTab", value });
  }
  function setChatModes(values: string[]) {
    if (values.length === 0) return;
    setShowYtChat(values.includes("yt"));
    setShowTlChat(values.includes("tl"));
  }
  function handleVideoUpdate(update: any) {
    if (!videoCellId || !store.layoutContent[videoCellId]?.video) return;
    const v = store.layoutContent[videoCellId].video;
    if (v.id !== update.id || !update?.status || !update?.start_actual) return;
    if (v.status !== update.status || v.start_actual !== update.start_actual)
      store.setLayoutContentWithKey({ id: videoCellId, key: "video", value: { ...v, ...update } });
  }

  return (
    <div className="flex h-full max-h-full min-h-0 w-full grow basis-full shrink flex-col overflow-hidden">
      <ChatChannelSwitcher channels={channels} selectedTab={selectedTab} onSelect={setCurrentTab} />
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {currentVideo ? (
          currentVideo.type === "twitch" ? (
            <iframe
              src={twitchChatLink}
              title={t("component.common.chat")}
              sandbox={CHAT_EMBED_SANDBOX}
              className="embed-frame h-full w-full"
              frameBorder={0}
            />
          ) : (
            <WatchLiveChat
              key={`wlc${currentVideo.id}`}
              modelValue={{ showTlChat, showYtChat }}
              video={currentVideo}
              fluid
              scale={1}
              currentTime={currentTime}
              useLocalSubtitleToggle
              onVideoUpdate={handleVideoUpdate}
            />
          )
        ) : (
          <div className="h-full" />
        )}
      </div>
      <div className="flex min-h-[26px] w-full shrink-0 items-center gap-1 px-1 py-0.5">
        <ToggleGroup
          multiple
          variant="outline"
          size="sm"
          value={chatModes}
          onValueChange={setChatModes}
          className="min-w-0 flex-1"
        >
          <ToggleGroupItem value="yt">
            <MessageCircle />
            {cellWidth > 200 ? t("component.common.chat") : null}
          </ToggleGroupItem>
          <ToggleGroupItem value="tl">
            <Languages />
            {cellWidth > 200 ? "TL" : null}
          </ToggleGroupItem>
        </ToggleGroup>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto shrink-0"
          aria-label={deleteLabel}
          title={deleteLabel}
          onClick={() => onDelete?.(item.i)}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}
