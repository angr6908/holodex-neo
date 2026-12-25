import type { NextRequest } from "next/server";
import { CHAT_REPLAY_MAX_S, CHAT_REPLAY_WINDOW_S } from "@/lib/chat-replay";
import { getChatReplayWindow } from "@/lib/server/chat-replay";

const VIDEO_ID = /^[\w-]{11}$/;
const CHANNEL_ID = /^UC[\w-]{22}$/;

// A window of a past stream's chat (see lib/chat-replay). A replay doesn't change, so a window is
// kept a day by the browser and a week by the CDN: everyone watching a video shares its windows,
// and YouTube is asked for each about once. One with no replay yet may get one soon.
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const videoId = q.get("v") ?? "";
  const channelId = q.get("c") ?? "";
  const start = Number(q.get("t"));
  const mode = q.get("m");
  if (
    (mode !== "top" && mode !== "live") ||
    !VIDEO_ID.test(videoId) ||
    !CHANNEL_ID.test(channelId) ||
    !Number.isInteger(start) ||
    start < 0 ||
    start > CHAT_REPLAY_MAX_S ||
    start % CHAT_REPLAY_WINDOW_S
  )
    return Response.json(null, { status: 400 });
  try {
    const data = await getChatReplayWindow(videoId, channelId, start, mode);
    return Response.json(data, {
      headers: {
        "cache-control": data.unavailable
          ? "public, max-age=300, s-maxage=300"
          : "public, max-age=86400, s-maxage=604800",
      },
    });
  } catch {
    return Response.json(null, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
