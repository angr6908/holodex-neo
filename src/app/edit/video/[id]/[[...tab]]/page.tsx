import { type ApiSeed, VIDEO_FRESH_MS, videoPath, videoStaleMs } from "@/lib/page-requests";
import { startApiSeed, within } from "@/lib/server/api-seed";
import { readBootState } from "@/lib/server/boot-state";
import { EditStatus, EditVideo } from "./edit-page";
import { Awaiting } from "@/lib/server/in-hand";

const VIDEO_ID = /^[\w-]+$/;

// Opening the editor loads its video with the page, as the watch page does, so the first paint is
// the editor rather than a loading state. A client-side navigation renders at once, with no
// boundary whose fallback would show while the page's scripts load (the editor waits instead).
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id?: string }>;
  searchParams: Promise<{ v?: string | string[] }>;
}) {
  const [{ id }, { v }, { isDocumentRequest }] = await Promise.all([
    params,
    searchParams,
    readBootState(),
  ]);
  // As the client's editVideoId has it.
  const videoId = id || (Array.isArray(v) ? v[0] : v) || "";
  if (!isDocumentRequest || !VIDEO_ID.test(videoId))
    return <EditVideo navigated={!isDocumentRequest} />;
  const seed = startApiSeed(videoPath(videoId, undefined, 1), VIDEO_FRESH_MS, videoStaleMs);
  return (
    <Awaiting data={[seed.data]} fallback={<EditStatus hasError={false} />}>
      <LoadedEdit seed={seed} />
    </Awaiting>
  );
}

// The editor with its video, or, if the video's request failed or is slow, with the request for
// the browser to pick up.
async function LoadedEdit({ seed }: { seed: ApiSeed }) {
  const video = await within(seed.data);
  return video ? (
    <EditVideo initialVideo={video as Record<string, any>} />
  ) : (
    <EditVideo seeds={[seed]} />
  );
}
