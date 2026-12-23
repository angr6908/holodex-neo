import { redirect } from "next/navigation";
import type { ServerChannelList } from "@/components/channel/ChannelsPage";
import { type ChannelsViewState, channelsViewOf } from "@/lib/channels-view";
import { liveCacheKey } from "@/lib/live-list";
import type { ApiSeed } from "@/lib/page-requests";
import { within } from "@/lib/server/api-seed";
import { readBootState } from "@/lib/server/boot-state";
import { liveListLoadedAt } from "@/lib/server/live-list";
import { HomeClient, HomeWaiting } from "./home-client";
import {
  type HomeLiveStart,
  PreloadHomeLiveThumbnails,
  startHomeChannels,
  startHomeLive,
  startHomeTab,
} from "./home-live";
import { Awaiting } from "@/lib/server/in-hand";

export default async function Page() {
  // The boot cookie mirrors the user's settings (kept in sync by the inline boot script and the
  // store), so users who open to multiview are redirected before the home page renders.
  const { boot, homeState, isDocumentRequest } = await readBootState();
  if (boot.settings?.defaultOpen === "multiview") redirect("/multiview");
  // Opening the site starts loading the live list with the page; a client-side navigation
  // back home loads it from the client, as it may already have the list.
  const live = isDocumentRequest ? startHomeLive(boot, homeState) : null;
  const tabSeeds = isDocumentRequest ? startHomeTab(boot, homeState) : [];
  const channels = isDocumentRequest ? startHomeChannels(boot, homeState) : null;
  // The channels view the page opens to renders with its saved choices (see ChannelsPage).
  const channelsView = channelsViewOf(boot.channelsView);
  if (channels)
    return (
      <Awaiting data={channels.seeds.map((s) => s.data)} fallback={<HomeWaiting />}>
        <LoadedHomeChannels live={live} channels={channels} channelsView={channelsView} />
      </Awaiting>
    );
  // Only a document request waits for the list. A client-side navigation renders at once, with
  // no boundary whose fallback would show while the page's scripts load.
  if (!live)
    return (
      <HomeClient tabSeeds={tabSeeds} channelsView={channelsView} navigated={!isDocumentRequest} />
    );
  return (
    <>
      {live.rendersCards ? (
        <Awaiting data={live.seeds.map((s) => s.data)} fallback={<HomeWaiting />}>
          <LoadedHome live={live} />
        </Awaiting>
      ) : tabSeeds.length && !boot.filtersVideos ? (
        <Awaiting data={tabSeeds.map((s) => s.data)} fallback={<HomeWaiting />}>
          <LoadedHomeTab live={live} tab={homeState!.tab!} tabSeeds={tabSeeds} />
        </Awaiting>
      ) : (
        <HomeClient liveSeeds={live.seeds} tabSeeds={tabSeeds} channelsView={channelsView} />
      )}
      {live.showsThumbnails ? (
        <Awaiting data={live.seeds.map((s) => s.data)} fallback={null}>
          <PreloadHomeLiveThumbnails live={live} boot={boot} />
        </Awaiting>
      ) : null}
    </>
  );
}

// The page once the channels view it opens to has its first page, which the server renders it
// with, or without it if it's slow or failed, for the client to load.
async function LoadedHomeChannels({
  live,
  channels,
  channelsView,
}: {
  live: HomeLiveStart | null;
  channels: ServerChannelList;
  channelsView: ChannelsViewState;
}) {
  const pages = await within(Promise.all(channels.seeds.map((seed) => seed.data)));
  return (
    <HomeClient
      liveSeeds={live?.seeds}
      channelsView={channelsView}
      serverChannels={pages?.every((page) => page != null) ? channels : null}
    />
  );
}

// The page once the archive or clips tab it opens to has its first pages, when the server
// renders the tab's cards with them (as it does the live list's), or without them if they're slow
// or fail, for the client to pick up.
async function LoadedHomeTab({
  live,
  tab,
  tabSeeds,
}: {
  live: HomeLiveStart;
  tab: number;
  tabSeeds: ApiSeed[];
}) {
  const bodies = await within(Promise.all(tabSeeds.map((seed) => seed.data)));
  return bodies?.every((body) => body != null) ? (
    <HomeClient liveSeeds={live.seeds} serverTab={{ tab, seeds: tabSeeds }} />
  ) : (
    <HomeClient liveSeeds={live.seeds} tabSeeds={tabSeeds} />
  );
}

// The page once its live list has loaded, when the server renders its cards, so the first paint
// already shows them. The client reads the list from the seeds, which reach it once, with the
// page.
async function LoadedHome({ live }: { live: HomeLiveStart }) {
  const lists = await within(Promise.all(live.seeds.map((s) => s.data)));
  return (
    <HomeClient
      liveSeeds={live.seeds}
      serverLive={
        lists
          ? {
              age: Date.now() - Math.min(...live.seeds.map((s) => liveListLoadedAt(s.path))),
              key: liveCacheKey(live.targets),
            }
          : null
      }
    />
  );
}
