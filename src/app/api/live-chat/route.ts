import type { NextRequest } from "next/server";
import { LIVE_CHAT_FORMAT, LIVE_CHAT_TICK_MS } from "@/lib/live-chat";
import { getLiveChatTick } from "@/lib/server/live-chat";

const VIDEO_ID = /^[\w-]{11}$/;
const CHANNEL_ID = /^UC[\w-]{22}$/;
// How far behind the server a page's tick may be: a page sets its clock by answers, so it runs
// behind by their trip, a slow connection's included.
const LATE_TICKS = Math.ceil(4000 / LIVE_CHAT_TICK_MS);

// A tick of a live stream's chat (see lib/live-chat). Its address names the tick, so the CDN keeps
// the answer for everyone watching: YouTube is asked about once a tick per stream, however many
// watch. Only the ticks about now are answered: others would make an address for the CDN to keep
// with nothing asked of YouTube in common, and one asked for by a page whose clock is off gets the
// server's time to set it by.
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const videoId = q.get("v") ?? "";
  const channelId = q.get("c") ?? "";
  const tick = Number(q.get("t"));
  const mode = q.get("m");
  if (
    (mode !== "top" && mode !== "live") ||
    !VIDEO_ID.test(videoId) ||
    !CHANNEL_ID.test(channelId) ||
    !Number.isInteger(tick)
  )
    return Response.json(null, { status: 400 });
  // A page from before a change to the ticks (a tab kept open across a deploy) isn't answered:
  // told no, it asks again later each time, where told its clock is off it would at once.
  if (q.get("f") !== String(LIVE_CHAT_FORMAT))
    return Response.json(null, { status: 410, headers: { "cache-control": "no-store" } });
  const now = Date.now();
  const current = Math.floor(now / LIVE_CHAT_TICK_MS);
  if (tick < current - LATE_TICKS || tick > current + 1)
    return Response.json({ at: now }, { status: 400, headers: { "cache-control": "no-store" } });
  try {
    const data = await getLiveChatTick(videoId, channelId, tick, mode);
    return Response.json(data, {
      // Kept by the CDN past the tick, for a page asking late; by the browser not at all, as it
      // asks for each tick once.
      headers: { "cache-control": "public, max-age=0, s-maxage=30" },
    });
  } catch {
    return Response.json(null, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
