import {
  type ApiSeed,
  clipLangsOf,
  VIDEO_FRESH_MS,
  videoPath,
  videoStaleMs,
} from "@/lib/page-requests";
import { listedVideo, startApiSeed, within } from "@/lib/server/api-seed";
import { readBootState } from "@/lib/server/boot-state";
import { Awaiting, isSettled } from "@/lib/server/in-hand";
import { listedLiveVideo } from "@/lib/server/live-list";
import { knownLiveViewers } from "@/lib/server/live-viewers";
import { Watch, WatchStatus } from "./watch-page";

const VIDEO_ID = /^[\w-]+$/;

// Opening a watch page loads the video (its title, channel, description, comments and related
// videos) with the page. The page around it goes out at once, and the watch page follows in the
// same response as soon as the video has loaded: usually before the browser has the styles and
// scripts it needs to paint, so the first paint is the watch page itself, not a loading state. A
// video opened from a card renders from the card's data instead (see watch-preload).
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id?: string[] }>;
  searchParams: Promise<{ v?: string | string[] }>;
}) {
  const [{ id }, { v }, { boot, isDocumentRequest }] = await Promise.all([
    params,
    searchParams,
    readBootState(),
  ]);
  // As the client's watchVideoId has it.
  const videoId = id?.[0] || (Array.isArray(v) ? v[0] : v) || "";
  // Only a document request waits for the video. A client-side navigation renders at once, with
  // no boundary whose fallback would show while the page's scripts load.
  if (!isDocumentRequest || !VIDEO_ID.test(videoId))
    return <Watch navigated={!isDocumentRequest} />;
  const seed = startApiSeed(
    videoPath(videoId, clipLangsOf(boot).join(","), 1),
    VIDEO_FRESH_MS,
    videoStaleMs,
  );
  // A video the server doesn't have yet renders at once from its entry in a list it holds (the live
  // list, the home tabs', a channel's), as from a pressed card, its details following from the
  // request started here: the player starts without waiting for the API (0.3-0.8s cold).
  const listed = isSettled(seed.data) ? null : (listedLiveVideo(videoId) ?? listedVideo(videoId));
  if (listed) return <Watch listedVideo={withKnownViewers(listed)} seeds={[seed]} />;
  // On a phone nothing about the player depends on the video (chat and details go below it, and
  // there is no theater mode), so the player goes out with the page and starts loading while the
  // API answers; what goes below it follows in the same response (see Watch's loadingVideo).
  if (boot.isMobile && !isSettled(seed.data))
    return <Watch loadingVideo={within(seed.data)} seeds={[seed]} />;
  return (
    <Awaiting data={[seed.data]} fallback={<WatchStatus hasError={false} />}>
      <LoadedWatch seed={seed} />
    </Awaiting>
  );
}

// The watch page with its video, or, if the video's request failed or is slow, with the request
// for the browser to pick up.
async function LoadedWatch({ seed }: { seed: ApiSeed }) {
  const video = (await within(seed.data)) as Record<string, any> | null;
  if (!video) return <Watch seeds={[seed]} />;
  return <Watch initialVideo={withKnownViewers(video)} />;
}

// A live stream's viewer count, if the server has one, so the first paint shows its badge.
function withKnownViewers(video: Record<string, any>) {
  const viewers = knownLiveViewers(video);
  return viewers == null ? video : { ...video, _ccv: viewers };
}
