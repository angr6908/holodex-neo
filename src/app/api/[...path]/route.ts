import type { NextRequest } from "next/server";
import { API_FRESH_HEADER } from "@/lib/consts";
import {
  CHANNEL_FRESH_MS,
  CHANNEL_STALE_MS,
  HOME_TAB_FRESH_MS,
  HOME_TAB_STALE_MS,
  VIDEO_FRESH_MS,
  VIDEO_STALE_MS,
  videoStaleMs,
} from "@/lib/page-requests";
import { CHANNEL_LIST_FRESH_MS, CHANNEL_LIST_STALE_MS } from "@/lib/channels-view";
import { cachedApiGet, forgetApiResponses } from "@/lib/server/api-seed";
import { API_BASE_URL } from "@/lib/server/holodex";
import { forgetLiveLists, loadFreshLiveList, loadLiveList } from "@/lib/server/live-list";
import { injectLiveViewerCounts } from "@/lib/server/live-viewers";
import { cachedVideoSearch } from "@/lib/server/video-search";

const ID = /^[\w-]+$/;
const CHANNEL_LISTS = new Set(["videos", "clips", "collabs"]);
const CHANGES_VIDEOS = /^v[23]\/(videos|topics|tlutil|songs(?!\/latest))(\/|$)/;

// The public requests the server keeps responses to (see startApiSeed and loadLiveList), so the
// browser's are answered as the page's server render is: at once while one is fresh or recent,
// and with one load shared by everyone otherwise. Returns their [fresh, stale] times, and whether
// to keep the response warm (see startApiSeed), or "live" for a live list.
function keptFor(
  path: string[],
  query: URLSearchParams,
): [number, number | ((response: unknown) => number), boolean?] | "live" | null {
  const [version, kind, id, list] = path;
  if (version !== "v2") return null;
  if (path.length === 2 && kind === "live") return "live";
  // The archive and clips tabs' lists (other video lists follow live streams); their first pages
  // stay warm, as the home page's do. And videos by id (a multiview layout's, see cellVideoPaths),
  // kept as one video is.
  if (path.length === 2 && kind === "videos") {
    if (query.get("status")?.startsWith("past"))
      return [HOME_TAB_FRESH_MS, HOME_TAB_STALE_MS, !Number(query.get("offset"))];
    return query.has("id") && !query.has("status") ? [VIDEO_FRESH_MS, VIDEO_STALE_MS] : null;
  }
  if (path.length === 3 && kind === "videos" && ID.test(id)) return [VIDEO_FRESH_MS, videoStaleMs];
  // Channel lists (the channels view's), kept as the server render keeps them.
  if (path.length === 2 && kind === "channels")
    return [CHANNEL_LIST_FRESH_MS, CHANNEL_LIST_STALE_MS];
  if (kind === "channels" && ID.test(id ?? "") && (path.length === 3 || CHANNEL_LISTS.has(list)))
    return path.length <= 4 ? [CHANNEL_FRESH_MS, CHANNEL_STALE_MS] : null;
  return null;
}

// Kept by no one between the browser and here, and by the browser only to ask again each time
// (these responses have no validator, so it's a full request): as fresh as no-store, which would
// keep every page that loads one out of the back/forward cache.
const FRESH_EACH_TIME = "private, no-cache";

async function keptResponse(request: NextRequest, path: string[], search: string) {
  if (request.method !== "GET" || request.headers.has("authorization")) return null;
  const kept = keptFor(path, new URLSearchParams(search));
  if (!kept) return null;
  const apiPath = `/${path.slice(1).join("/")}${search}`;
  const force = request.headers.has(API_FRESH_HEADER);
  try {
    const data =
      kept === "live"
        ? await (force ? loadFreshLiveList(apiPath) : loadLiveList(apiPath))
        : await cachedApiGet(apiPath, kept[0], kept[1], force, kept[2]);
    if (data == null) return null;
    return Response.json(data, { headers: { "cache-control": FRESH_EACH_TIME } });
  } catch {
    return null;
  }
}

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const kept = await keptResponse(request, path || [], new URL(request.url).search);
  if (kept) return kept;
  const target = new URL(`${API_BASE_URL}/api/${(path || []).join("/")}`);
  const incoming = new URL(request.url);
  target.search = incoming.search;
  const headers = new Headers(request.headers);
  headers.set("origin", API_BASE_URL);
  headers.set("referer", `${API_BASE_URL}/`);
  headers.delete("host");
  headers.delete(API_FRESH_HEADER);
  const isLiveList = request.method === "GET" && path?.[path.length - 1] === "live";
  const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer();
  // A public video search, answered as the search page's server render is (see cachedVideoSearch).
  if (
    request.method === "POST" &&
    (path || []).join("/") === "v3/search/videoSearch" &&
    !request.headers.has("authorization") &&
    body
  ) {
    const data = await cachedVideoSearch(new TextDecoder().decode(body));
    if (data != null) return Response.json(data, { headers: { "cache-control": FRESH_EACH_TIME } });
  }
  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
    ...(isLiveList && { cache: "no-store" as const }),
  };
  if (body) init.body = body;
  const upstream = await fetch(target, init);
  // A change to a video's details (its topic, songs, mentions, translations) makes the responses
  // kept for videos and channel lists old, once it's made. Searches and other POSTs that read
  // leave them.
  if (
    !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    CHANGES_VIDEOS.test((path || []).join("/"))
  ) {
    forgetApiResponses("/videos");
    forgetApiResponses("/channels");
    forgetLiveLists();
  }
  const outHeaders = new Headers(upstream.headers);
  outHeaders.delete("content-encoding");
  outHeaders.delete("content-length");

  // Live-list responses (`/api/v2/live`, `/api/v2/users/live`): pull concurrent viewers
  // straight from YouTube/Twitch server-side and inject `_ccv` before handing the array to
  // the client, so it sorts by viewers on the first paint with no extra round-trip, no
  // count pop-in, and no reshuffle. Everything else streams through untouched.
  if (
    isLiveList &&
    upstream.ok &&
    (upstream.headers.get("content-type") || "").includes("application/json")
  ) {
    // CCV is computed for this response, so neither the browser nor an intermediary may
    // reuse an older list and skip the viewer-count injection on the next poll.
    outHeaders.set("cache-control", FRESH_EACH_TIME);
    outHeaders.delete("pragma");
    outHeaders.delete("expires");
    const text = await upstream.text();
    try {
      const data = JSON.parse(text);
      const injected = Array.isArray(data) ? await injectLiveViewerCounts(data) : data;
      return Response.json(injected, { status: upstream.status, headers: outHeaders });
    } catch {
      return new Response(text, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: outHeaders,
      });
    }
  }
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

export const GET = proxy,
  POST = proxy,
  PUT = proxy,
  PATCH = proxy,
  DELETE = proxy,
  HEAD = proxy,
  OPTIONS = proxy;
