import { api } from "@/lib/api";
import { intentHandlers } from "@/lib/intent";
import { navigationWait } from "@/lib/navigation-wait";
import { appStateNow } from "@/lib/store";
import {
  CHANNEL_FRESH_MS,
  CHANNEL_VIDEOS_PER_PAGE,
  type ChannelSortOrder,
  channelVideosPath,
  channelVideosQuery,
} from "@/lib/page-requests";

// Channels loaded this session, so going back to one shows it at once (refreshed once stale).
const loadedChannels = new Map<string, { data: Record<string, any>; at: number }>();
const channelRequests = new Map<string, Promise<Record<string, any>>>();

export const knownChannel = (id: string) => loadedChannels.get(id)?.data;
export const freshChannel = (id: string) => {
  const known = loadedChannels.get(id);
  return known && Date.now() - known.at < CHANNEL_FRESH_MS ? known.data : undefined;
};
export const rememberChannel = (id: string, data: Record<string, any>) =>
  loadedChannels.set(id, { data, at: Date.now() });

// The channel's details, one request at a time.
export function requestChannel(id: string) {
  let request = channelRequests.get(id);
  if (!request) {
    request = api.channel(id).then(({ data }: any) => {
      rememberChannel(id, data);
      return data;
    });
    channelRequests.set(id, request);
    void request.then(
      () => channelRequests.delete(id),
      () => channelRequests.delete(id),
    );
  }
  return request;
}

// A client-side navigation's wait for the channel (see navigationWait).
export const channelWait = (id: string) =>
  navigationWait(`channel:${id}`, () => requestChannel(id));

// The request for a page of a channel's tab's videos, as the list makes it.
export function channelVideosRequest(
  id: string,
  tab: "videos" | "clips" | "collabs",
  options: { clipLangs: string; isSubber: boolean; sortOrder: ChannelSortOrder; page: number },
) {
  const query = channelVideosQuery({
    tab,
    clipLangs: options.clipLangs,
    isSubber: options.isSubber,
    sortOrder: options.sortOrder,
    offset: (options.page - 1) * CHANNEL_VIDEOS_PER_PAGE,
    limit: CHANNEL_VIDEOS_PER_PAGE,
  });
  const path = channelVideosPath(id, tab, query);
  const load = () => api.channelVideos(id, { type: tab, query }).then((res: any) => res.data);
  return {
    path,
    load,
    // A client-side navigation's wait for them (see navigationWait).
    wait: () => navigationWait(`videos:${path}`, load),
  };
}

// A channel about to be opened: its details and first page of videos load ahead, for the page to
// find (requestChannel's channels, the API client's responses). Not through the navigation's
// wait, whose cap runs from its start: one started here would be over before the page asks.
export function preloadChannel(id: string) {
  if (!id || freshChannel(id)) return;
  void requestChannel(id).catch(() => {});
  const clipLangs = appStateNow()?.settings.clipLangs.join(",") ?? "";
  void channelVideosRequest(id, "videos", {
    clipLangs,
    isSubber: false,
    sortOrder: "desc",
    page: 1,
  })
    .load()
    .catch(() => {});
}

// Handlers for a link or button that opens a channel (see intentHandlers).
export const channelIntent = (id: string | undefined) =>
  intentHandlers(() => {
    if (id) preloadChannel(id);
  });
