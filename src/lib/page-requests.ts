import { type AppBootState, HOME_TABS } from "@/lib/cookie-codec";
import { queryString } from "@/lib/live-list";
import { dayjs } from "@/lib/time";

// The API requests (paths under /api/v2) that the channel and watch pages make as they open. The
// client builds them here to make them, and so does the server, which starts them along with the
// page (see server/api-seed): the client then uses the server's response for exactly that path.

// A request the server started with the page. Its data is null when the server's request failed,
// and the client makes the request itself.
export type ApiSeed = { path: string; data: Promise<unknown> };

const CHANNEL_ROUTE_TABS = ["clips", "collabs", "about"] as const;
export type ChannelTab = "videos" | (typeof CHANNEL_ROUTE_TABS)[number];
export type ChannelSortOrder = "desc" | "asc";

// How long the server keeps a channel's details and videos to serve again, and how long after that
// it still serves them at once while it loads them again (see startApiSeed).
export const CHANNEL_FRESH_MS = 30_000;
export const CHANNEL_STALE_MS = 120_000;
export const CHANNEL_VIDEOS_PER_PAGE = 24;

// The clip languages of the client's first requests: its settings start out as the boot state's,
// in which no languages means English (as normalizeSettings has it).
export const clipLangsOf = (boot: AppBootState) =>
  boot.settings?.clipLangs?.length ? boot.settings.clipLangs : ["en"];

// The channel page's tab, from the route segment after the channel's id.
export function channelTab(routeTab: string | undefined): ChannelTab {
  return CHANNEL_ROUTE_TABS.find((tab) => tab === routeTab) ?? "videos";
}

export const channelPath = (id: string) => `/channels/${id}`;

// How long the server keeps a video's details to serve again, and to serve at once while it loads
// them again: briefly, as the watch page shows a live stream's status from them.
export const VIDEO_FRESH_MS = 10_000;
export const VIDEO_STALE_MS = 30_000;
// A past stream's or video's details hardly change (its status won't), so they serve at once for
// an hour, loading again meanwhile: watching it again after a quiet spell doesn't wait the API's
// 0.3-0.8s.
const PAST_VIDEO_STALE_MS = 60 * 60_000;
export const videoStaleMs = (video: unknown) =>
  (video as { status?: string } | null)?.status === "past" ? PAST_VIDEO_STALE_MS : VIDEO_STALE_MS;

export const videoPath = (id: string, lang?: string, c?: number) =>
  `/videos/${id}?${queryString({ lang, c })}`;

export const channelVideosPath = (id: string, type: string, query: Record<string, any>) =>
  `/channels/${id}/${type}?${queryString(query)}`;

// A page of a channel's videos, clips or collabs. Subbers' lists aren't filtered by language or
// type.
export function channelVideosQuery({
  tab,
  clipLangs,
  isSubber,
  sortOrder,
  offset,
  limit,
}: {
  tab: ChannelTab;
  clipLangs: string;
  isSubber: boolean;
  sortOrder: ChannelSortOrder;
  offset: number;
  limit: number;
}) {
  return {
    ...(!isSubber && { lang: clipLangs, type: "stream,placeholder" }),
    ...(tab === "clips" && { status: "past" }),
    include: "clips,live_info",
    sort: "available_at",
    order: sortOrder,
    limit,
    offset,
    paginated: true,
  };
}

// The home page's archive and clips tabs: their query, and their first request for one org (as
// home-video-loader makes it, which merges the orgs' lists and pages through them).
export const HOME_TAB_PAGE_SIZE = 100;
// How long the server reuses a tab's first page for the next visits: the lists change slowly,
// and the API can take seconds for one it hasn't cached.
export const HOME_TAB_FRESH_MS = 30_000;
export const HOME_TAB_STALE_MS = 120_000;

export const buildHomeTabQuery = ({
  tab,
  clipLangs,
  toDate,
}: {
  tab: number;
  clipLangs: string[];
  toDate?: string | null;
}) => ({
  status: tab === HOME_TABS.ARCHIVE ? "past,missing" : "past",
  type: tab === HOME_TABS.ARCHIVE ? "stream" : "clip",
  include: tab === HOME_TABS.ARCHIVE ? "mentions,clips" : "mentions",
  lang: clipLangs.join(","),
  sort: "available_at",
  order: "desc",
  ...(toDate && { to: dayjs(toDate).add(1, "day").toDate().toISOString() }),
  max_upcoming_hours: 1,
});

export const homeTabVideosPath = (tab: number, clipLangs: string[], org: string) =>
  `/videos?${queryString({
    ...buildHomeTabQuery({ tab, clipLangs }),
    paginated: false,
    org,
    limit: HOME_TAB_PAGE_SIZE,
    offset: 0,
  })}`;

// The multiview live bar's live list (see VideoSelector's useSelectionLive).
export const MULTIVIEW_LIVE_QUERY = { type: "placeholder,stream", include: "mentions,channels" };
