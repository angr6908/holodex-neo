import {
  type ApiSeed,
  CHANNEL_FRESH_MS,
  CHANNEL_STALE_MS,
  CHANNEL_VIDEOS_PER_PAGE,
  channelTab,
  channelVideosPath,
  channelVideosQuery,
  clipLangsOf,
} from "@/lib/page-requests";
import { startApiSeed, within } from "@/lib/server/api-seed";
import { readBootState } from "@/lib/server/boot-state";
import { ChannelTabContent, ChannelTabWaiting } from "./channel-page";
import { Awaiting } from "@/lib/server/in-hand";

const CHANNEL_ID = /^[\w-]+$/;

// A channel's tab, below its header (see ../layout). Opening the page loads the tab's first page
// of videos with it, and the tab goes out once they have loaded, so the first paint shows them
// (see lib/page-requests). A client-side navigation waits for them in the browser.
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; tab?: string[] }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ id, tab: routeTab }, { page }, { boot, isDocumentRequest }] = await Promise.all([
    params,
    searchParams,
    readBootState(),
  ]);
  const tab = channelTab(routeTab?.[0]);
  // A client-side navigation has no boundary: one would show its fallback in place of the page
  // being left while this one's scripts load. It waits for the videos in the browser instead.
  if (!isDocumentRequest || !CHANNEL_ID.test(id) || tab === "about")
    return <ChannelTabContent navigated={!isDocumentRequest} />;
  // As GenericListLoader reads `?page=`.
  const pageNumber = Math.max(1, Number.parseInt(String(page ?? "1"), 10) || 1);
  const query = channelVideosQuery({
    tab,
    clipLangs: clipLangsOf(boot).join(","),
    isSubber: false,
    sortOrder: "desc",
    offset: (pageNumber - 1) * CHANNEL_VIDEOS_PER_PAGE,
    limit: CHANNEL_VIDEOS_PER_PAGE,
  });
  const seed = startApiSeed(channelVideosPath(id, tab, query), CHANNEL_FRESH_MS, CHANNEL_STALE_MS);
  return (
    <Awaiting data={[seed.data]} fallback={<ChannelTabWaiting />}>
      <LoadedTab seed={seed} />
    </Awaiting>
  );
}

async function LoadedTab({ seed }: { seed: ApiSeed }) {
  const data = await within(seed.data);
  return data ? (
    <ChannelTabContent serverVideos={{ path: seed.path, data }} />
  ) : (
    <ChannelTabContent seed={seed} />
  );
}
