"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiErrorMessage } from "@/components/common/ApiErrorMessage";
import { VideoEditMentions } from "@/components/edit/VideoEditMentions";
import { VideoEditSongs, type VideoEditSongsHandle } from "@/components/edit/VideoEditSongs";
import { CommentSongParser } from "@/components/media/CommentSongParser";
import { YoutubePlayer, type YoutubePlayerHandle } from "@/components/player/YoutubePlayer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toggle } from "@/components/ui/toggle";
import { WatchComments } from "@/components/watch/WatchComments";
import { WatchInfo } from "@/components/watch/WatchInfo";
import { WatchLiveChat } from "@/components/watch/WatchLiveChat";
import { WatchToolbar } from "@/components/watch/WatchToolbar";
import { api, seedApiRequests } from "@/lib/api";
import { navigationWait } from "@/lib/navigation-wait";
import type { ApiSeed } from "@/lib/page-requests";
import {
  defaultWatchControlsState,
  readWatchControlsState,
  writeWatchControlsState,
} from "@/lib/browser";
import { decodeHTMLEntities, getYTLangFromState } from "@/lib/functions";
import * as icons from "@/lib/icons";
import { useAppState } from "@/lib/store";
import { fetchTopicOptions } from "@/lib/topics";

const TABS = Object.freeze({
  TOPIC: "topic",
  MUSIC: "music",
  MENTIONS: "mentions",
  SOURCES_CLIPS: "sources",
});
type TabKey = (typeof TABS)[keyof typeof TABS];

const playerClass =
  "relative aspect-video h-auto w-full overflow-hidden rounded-lg bg-background [&>div]:absolute [&>div]:inset-0 [&>div]:h-full [&>div]:w-full [&_iframe]:absolute [&_iframe]:inset-0 [&_iframe]:h-full [&_iframe]:w-full";

const tabFromRoute = (routeTab?: string): TabKey => {
  const tab = routeTab?.toLowerCase();
  return (tab && (Object.values(TABS) as string[]).includes(tab) ? tab : TABS.TOPIC) as TabKey;
};

const editVideoId = (id: string | undefined, v: string | null) => id || v || "";

const startOffset = (t: string | null) => Number(t || 0) || 0;

// The selected editor tab, following the tab in the URL (adjusted during render, so the matching
// tab shows immediately).
function useRouteTab(routeTab: string | undefined) {
  const [currentTab, setCurrentTab] = useState<TabKey>(() => tabFromRoute(routeTab));
  const [syncedRouteTab, setSyncedRouteTab] = useState(routeTab);
  if (syncedRouteTab !== routeTab) {
    setSyncedRouteTab(routeTab);
    setCurrentTab(tabFromRoute(routeTab));
  }
  return [currentTab, setCurrentTab] as const;
}

const videoTitleText = (video: any) => (video?.title && decodeHTMLEntities(video.title)) || "";

// While the video loads, the editor's space stays empty and the editor arrives once, as other
// pages wait on Holodex: a spinner here showed for 157ms on a cold visit and then went away.
export function EditStatus({ hasError }: { hasError: boolean }) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-screen-2xl items-center justify-center px-3 pb-10 pt-(--nav-total-height,120px) sm:px-5">
      {hasError ? <ApiErrorMessage /> : null}
    </div>
  );
}

// TL and YouTube chat toggles for live/upcoming streams.
function ChatToggles({
  showTL,
  onShowTL,
  showLiveChat,
  onShowLiveChat,
}: {
  showTL: boolean;
  onShowTL: (value: boolean) => void;
  showLiveChat: boolean;
  onShowLiveChat: (value: boolean) => void;
}) {
  const t = useTranslations();
  return (
    <>
      <Toggle
        pressed={showTL}
        aria-label={showTL ? t("views.watch.chat.hideTLBtn") : t("views.watch.chat.showTLBtn")}
        onPressedChange={onShowTL}
      >
        <icons.TlChatIcon className="size-5" />
      </Toggle>
      <Toggle
        pressed={showLiveChat}
        aria-label={t("views.watch.chat.ytChatLabel")}
        onPressedChange={onShowLiveChat}
      >
        <icons.YtChatIcon className="size-5" />
      </Toggle>
    </>
  );
}

function TopicEditor({
  value,
  onChange,
  topics,
  onSave,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  topics: { value: string; text: string }[];
  onSave: () => void;
}) {
  const t = useTranslations();
  return (
    <>
      <div className="flex items-center gap-2 text-lg font-normal text-foreground">
        <icons.CirclePlay className="size-5" />
        <h2>{t("views.editor.changeTopic.title")}</h2>
      </div>
      <p className="text-sm text-muted-foreground">{t("views.editor.changeTopic.info")}</p>
      <div className="space-y-2">
        <Label htmlFor="edit-topic-select">{t("component.search.type.topic")}</Label>
        <Select
          value={value || "__unset__"}
          onValueChange={(v) => onChange(v === "__unset__" ? null : v)}
        >
          <SelectTrigger id="edit-topic-select" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__unset__">{t("component.search.unset")}</SelectItem>
            {topics.map((topic) => (
              <SelectItem key={topic.value} value={topic.value}>
                {topic.text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button type="button" onClick={onSave}>
        {t("views.editor.changeTopic.button")}
      </Button>
    </>
  );
}

// Keep the playing stream's status and start time current from chat updates.
function mergeVideoUpdate(value: any, update: any) {
  return {
    ...value,
    status: update.status,
    start_actual:
      typeof update.start_actual === "string" ? update.start_actual : value.start_actual,
  };
}

// The video's request, as the server makes it too (see page.tsx).
export const loadEditVideo = (id: string) => api.video(id, undefined, 1).then((res) => res.data);

// `initialVideo`: the video, if the server loaded it with the page; `seeds`: its request, if the
// server started it but it was slow; `navigated`: whether this is a client-side navigation, which
// waits for the video (a moment, at most) while the page it leaves stays, so the editor's first
// frame is the editor rather than a loading state.
export function EditVideo({
  initialVideo,
  seeds,
  navigated = false,
}: {
  initialVideo?: Record<string, any>;
  seeds?: ApiSeed[];
  navigated?: boolean;
}) {
  const params = useParams<{ id?: string; tab?: string[] }>();
  const search = useSearchParams();
  const t = useTranslations();
  const app = useAppState();
  const videoId = editVideoId(params.id, search.get("v"));
  const shown = useRef(false);
  const waited =
    navigated && !shown.current && !initialVideo && videoId
      ? use(navigationWait(`edit:${videoId}`, () => loadEditVideo(videoId)))
      : undefined;
  const [startVideo] = useState(() => initialVideo ?? waited ?? null);
  const [isLoading, setIsLoading] = useState(!startVideo);
  const [hasError, setHasError] = useState(false);
  const [video, setVideo] = useState<any>(startVideo);
  // A layout effect, so the seeds are in place before the video's effect requests it.
  useLayoutEffect(() => {
    seedApiRequests(seeds);
  }, [seeds]);
  const [currentTab, setCurrentTab] = useRouteTab(params.tab?.[0]);
  const [newTopic, setNewTopic] = useState<string | null>(null);
  const [topics, setTopics] = useState<{ value: string; text: string }[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  // The chat toggles start as the server renders them and take the saved ones before the first
  // frame the browser renders (only a live or upcoming stream shows them).
  const [showTL, setShowTL] = useState(defaultWatchControlsState.showTL);
  const [showLiveChat, setShowLiveChat] = useState(defaultWatchControlsState.showLiveChat);
  const controlsRead = useRef(false);
  useLayoutEffect(() => {
    const saved = readWatchControlsState();
    setShowTL(saved.showTL);
    setShowLiveChat(saved.showLiveChat);
  }, []);
  const player = useRef<YoutubePlayerHandle | null>(null);
  const musicEditor = useRef<VideoEditSongsHandle | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeOffset = startOffset(search.get("t"));
  const title = videoTitleText(video);
  const isLive = !!video && ["live", "upcoming"].includes(video.status);
  const isStream = video?.type === "stream";
  const getLang = getYTLangFromState({ settings: { lang: app.settings.lang } });

  function seekTo(time: number, playNow?: boolean, updateStartTime?: boolean) {
    if (!player.current) return;
    player.current.seekTo(time);
    if (playNow) player.current.playVideo();
    if (updateStartTime && currentTab === TABS.MUSIC) musicEditor.current?.setStartTime(time);
  }

  function setTimer() {
    if (timer.current) clearInterval(timer.current);
    if (!player.current) return;
    timer.current = setInterval(async () => {
      try {
        const time = await player.current?.getCurrentTime?.();
        setCurrentTime(Number(time) || 0);
      } catch {}
    }, 200);
  }

  function saveTopic() {
    api.topicSet(newTopic, videoId, app.userdata.jwt);
  }

  function selectSongCandidate(timeframe: any, songdata?: any) {
    musicEditor.current?.setSongCandidate(timeframe, songdata);
    seekTo(timeframe.start_time, true);
  }

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
  useEffect(() => {
    // Mounting, the toggles are still the defaults: only a change is saved.
    if (!controlsRead.current) {
      controlsRead.current = true;
      return;
    }
    const current = readWatchControlsState();
    writeWatchControlsState({ ...current, showTL, showLiveChat });
  }, [showTL, showLiveChat]);
  useEffect(() => {
    shown.current = true;
    if (!videoId) {
      setHasError(true);
      setIsLoading(false);
      return;
    }
    // The video the page opened with needs no request.
    if (startVideo?.id === videoId && video === startVideo) return;
    let cancelled = false;
    setIsLoading(true);
    setHasError(false);
    loadEditVideo(videoId)
      .then((data: any) => {
        if (cancelled) return;
        setVideo(data);
        setIsLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setHasError(true);
        setIsLoading(false);
        console.error(e);
      });
    return () => {
      cancelled = true;
    };
  }, [videoId]);
  useEffect(() => {
    if (currentTab !== TABS.TOPIC) return;
    let cancelled = false;
    fetchTopicOptions()
      .then((options) => {
        if (!cancelled) setTopics(options);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [currentTab]);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  if (isLoading || hasError || !video)
    return <EditStatus hasError={hasError} />;

  const hasComments = !!video.comments?.length;
  return (
    <section className="mx-auto min-h-screen w-full max-w-screen-2xl px-3 pb-10 pt-(--nav-total-height,120px) sm:px-5">
      {!app.userdata?.jwt ? (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription dangerouslySetInnerHTML={{ __html: t.raw("views.editor.needlogin") }} />
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          {video.id ? (
            <YoutubePlayer
              ref={player}
              className={playerClass}
              videoId={video.id}
              start={timeOffset}
              autoplay
              lang={getLang}
              onReady={(p) => {
                player.current = p;
                setTimer();
              }}
            />
          ) : null}

          <WatchToolbar video={video}>
            {isLive ? (
              <ChatToggles
                showTL={showTL}
                onShowTL={setShowTL}
                showLiveChat={showLiveChat}
                onShowLiveChat={setShowLiveChat}
              />
            ) : null}
          </WatchToolbar>

          {isLive && (showTL || showLiveChat) ? (
            <Card className="h-[480px] overflow-hidden p-0">
              <WatchLiveChat
                className="h-full"
                video={video}
                currentTime={currentTime}
                modelValue={{ showTlChat: showTL, showYtChat: showLiveChat }}
                onVideoUpdate={(update) => {
                  if (!update?.status || !update?.start_actual) return;
                  setVideo((value: any) => mergeVideoUpdate(value, update));
                }}
              />
            </Card>
          ) : null}

          <WatchInfo video={video} onTimeJump={seekTo} />
        </div>

        <div className="lg:col-span-7">
          <Card className="gap-4 p-4">
            <Tabs value={currentTab} onValueChange={(value) => setCurrentTab(value as TabKey)}>
              <TabsList className="h-auto flex-wrap">
                <TabsTrigger value={TABS.TOPIC} disabled={!isStream}>
                  {t("component.search.type.topic")}
                </TabsTrigger>
                <TabsTrigger value={TABS.MUSIC} disabled={!isStream}>
                  {t("component.mainNav.music")}
                </TabsTrigger>
                <TabsTrigger value={TABS.MENTIONS}>
                  {t("views.editor.channelMentions.title")}
                </TabsTrigger>
                <TabsTrigger value={TABS.SOURCES_CLIPS} disabled>
                  {t("views.editor.sources.title")}
                </TabsTrigger>
              </TabsList>

              <TabsContent value={TABS.TOPIC} className="space-y-4">
                <TopicEditor
                  value={newTopic}
                  onChange={setNewTopic}
                  topics={topics}
                  onSave={saveTopic}
                />
              </TabsContent>

              <TabsContent value={TABS.MUSIC} keepMounted className="space-y-4">
                {hasComments ? (
                  <CommentSongParser
                    comments={video.comments}
                    onSongSelected={selectSongCandidate}
                  />
                ) : null}
                <VideoEditSongs
                  id="musicEditor"
                  ref={musicEditor}
                  video={video}
                  currentTime={currentTime}
                  onTimeJump={seekTo}
                />
              </TabsContent>

              <TabsContent value={TABS.MENTIONS}>
                <VideoEditMentions video={video} />
              </TabsContent>

              <TabsContent value={TABS.SOURCES_CLIPS}>
                <p className="text-sm text-muted-foreground">{t("views.editor.sources.title")}</p>
              </TabsContent>
            </Tabs>
          </Card>

          {hasComments ? (
            <Card className="mt-4 max-h-[60vh] gap-0 overflow-y-auto overflow-x-hidden p-4">
              <WatchComments
                hideBuckets
                defaultExpanded
                comments={video.comments}
                video={video}
                limit={app.isMobile ? 5 : 0}
                onTimeJump={seekTo}
              />
            </Card>
          ) : null}
        </div>
      </div>
    </section>
  );
}
