import { ALL_VTUBERS_ORG, CHANNEL_TYPES } from "@/lib/consts";
import { localSortChannels } from "@/lib/functions";
import { queryString } from "@/lib/live-list";

// The channels view (home's Channels mode, see ChannelsPage): its saved choices and its lists'
// requests, shared with the server, which renders the view's first page with the page.

export const CHANNELS_TABS = Object.freeze({ VTUBER: 0, SUBBER: 1, FAVORITES: 2, BLOCKED: 3 });
export const DEFAULT_CHANNEL_SORT = "subscribers";
// v3: cardView defaults flipped to grid; older stored states pinned the implicit list default.
export const CHANNELS_VIEW_KEY = "holodex-v3-channels";

export type ChannelsViewState = {
  category: number;
  sort: Record<number, string>;
  cardView: Record<number, boolean>;
};

export const DEFAULT_CHANNELS_VIEW: ChannelsViewState = {
  category: 0,
  sort: { 0: "subscribers", 1: "video_count", 2: "subscribers" },
  cardView: { 0: true, 1: true, 2: true },
};

const viewsByJson = new Map<string, ChannelsViewState>();

// The saved choices as the page reads them (see useStoredState): stored over the defaults. The
// boot cookie carries them for the server (see the layout's boot script). Equal choices are the
// same object, so the nav's copy of the view's controls and the view itself, which get them
// apart, hydrate with one value (useStoredState's server snapshot).
export function channelsViewOf(stored: unknown): ChannelsViewState {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return DEFAULT_CHANNELS_VIEW;
  const view = { ...DEFAULT_CHANNELS_VIEW, ...(stored as Partial<ChannelsViewState>) };
  const json = JSON.stringify(view);
  const known = viewsByJson.get(json);
  if (known) return known;
  if (viewsByJson.size >= 50) viewsByJson.clear();
  viewsByJson.set(json, view);
  return view;
}

const NO_ORGS: string[] = [];

// Which orgs the list covers: none selected (or the all-vtubers org) means every org.
export function channelsOrgScope(selectedHomeOrgs: string[] | undefined, currentOrgName: string) {
  const selectedOrgs: string[] = selectedHomeOrgs ?? NO_ORGS;
  const multiOrg = selectedOrgs.length > 1;
  const allVtubers = currentOrgName === ALL_VTUBERS_ORG || selectedOrgs.length === 0;
  return { selectedOrgs, multiOrg, allVtubers, singleOrg: !allVtubers && !multiOrg };
}

export type ChannelsOrgScope = ReturnType<typeof channelsOrgScope>;
export type ChannelSortOption = {
  value: string;
  // Translation key of its label.
  label: string;
  query_value: Record<string, any>;
};

// The sorts a category offers for the orgs in scope.
export function channelSortOptions(
  category: number,
  scope: Pick<ChannelsOrgScope, "singleOrg" | "multiOrg" | "allVtubers">,
) {
  const { VTUBER, SUBBER, FAVORITES } = CHANNELS_TABS;
  const options: ChannelSortOption[] = [
    {
      value: "subscribers",
      label: "views.channels.sortOptions.subscribers",
      query_value: { sort: "subscriber_count", order: "desc" },
    },
  ];
  if ((category === VTUBER || category === FAVORITES) && scope.singleOrg)
    options.push({
      value: "group",
      label: "views.channels.sortOptions.group",
      query_value: { sort: "suborg", order: "asc" },
    });
  if (scope.multiOrg || scope.allVtubers)
    options.push({
      value: "org",
      label: "views.channels.sortOptions.org",
      query_value: { sort: "suborg", order: "asc", groupByOrg: true },
    });
  options.push({
    value: "video_count",
    label: "views.channels.sortOptions.videoCount",
    query_value: { sort: "video_count", order: "desc" },
  });
  if (category === VTUBER || category === FAVORITES)
    options.push({
      value: "clip_count",
      label: "views.channels.sortOptions.clipCount",
      query_value: { sort: "clip_count", order: "desc" },
    });
  if (category === VTUBER || category === SUBBER)
    options.push({
      value: "recently_added",
      label: "views.channels.sortOptions.recentUpload",
      query_value: { sort: "created_at", order: "desc" },
    });
  return options;
}

// The stored sort when the category offers it, else the default, else the first option.
export function pickChannelSort<T extends { value: string }>(options: T[], sortValue: string) {
  return (
    options.find((o) => o.value === sortValue) ||
    options.find((o) => o.value === DEFAULT_CHANNEL_SORT) ||
    options[0]
  );
}

export const channelsPerPage = (category: number) => (category === CHANNELS_TABS.VTUBER ? 100 : 25);

export const channelsCacheKey = (
  category: number,
  sortValue: string,
  currentOrgName: string,
  selectedOrgs: string[],
  langs: string,
) =>
  `channel-list-${category}-${sortValue}-${currentOrgName}-${JSON.stringify(selectedOrgs)}-${langs}`;

// The API paths (under /api/v2) a page of the list is loaded from: one per org when several are
// selected, none for favorites and blocked channels, which are listed from local state.
export function channelListPaths(
  category: number,
  sortQuery: Record<string, any>,
  selectedOrgs: string[],
  langs: string,
  offset: number,
  limit: number,
) {
  if (category === CHANNELS_TABS.FAVORITES || category === CHANNELS_TABS.BLOCKED) return [];
  const type = category === CHANNELS_TABS.SUBBER ? CHANNEL_TYPES.SUBBER : CHANNEL_TYPES.VTUBER;
  const { groupByOrg: _groupByOrg, ...apiSort } = sortQuery;
  const base: Record<string, any> = {
    limit,
    offset,
    type,
    ...(type === CHANNEL_TYPES.SUBBER && { lang: langs }),
    ...apiSort,
  };
  const orgs =
    type !== CHANNEL_TYPES.VTUBER
      ? [undefined]
      : selectedOrgs.length > 1
        ? selectedOrgs
        : [selectedOrgs.length === 1 ? selectedOrgs[0] : ALL_VTUBERS_ORG];
  return orgs.map((org) => `/channels?${queryString(org ? { ...base, org } : base)}`);
}

// A page of the list from its paths' responses: several orgs' merged in the sort's order (or one
// after another, grouped by org); one org's as they came, grouped by org when the sort asks.
// Channel lists change slowly (subscriber counts, new channels): one loaded within minutes is
// shown as it is, and one within the hour shown while a newer one loads (see startApiSeed).
export const CHANNEL_LIST_FRESH_MS = 5 * 60_000;
export const CHANNEL_LIST_STALE_MS = 60 * 60_000;

// The first page of the channels view as it opens, for the user's saved choices, orgs and clip
// languages: the requests ChannelsPage would make, and the key its list is kept under. Null for
// favorite and blocked channels, which are listed from the browser's own state.
export function channelsFirstPage(
  stored: unknown,
  selectedHomeOrgs: string[] | undefined,
  currentOrgName: string,
  langs: string,
) {
  const view = channelsViewOf(stored);
  const category = view.category;
  const scope = channelsOrgScope(selectedHomeOrgs, currentOrgName);
  const sort = pickChannelSort(channelSortOptions(category, scope), view.sort[category]);
  const paths = channelListPaths(
    category,
    sort.query_value,
    scope.selectedOrgs,
    langs,
    0,
    channelsPerPage(category),
  );
  if (!paths.length) return null;
  return {
    key: channelsCacheKey(category, sort.value, currentOrgName, scope.selectedOrgs, langs),
    paths,
  };
}

export function combineChannelPages(sortQuery: Record<string, any>, pages: any[][]) {
  if (pages.length > 1) {
    const all = pages.flat();
    return sortQuery.groupByOrg ? all : localSortChannels(all, sortQuery);
  }
  return sortQuery.groupByOrg ? groupByOrg(pages[0] ?? []) : (pages[0] ?? []);
}

function groupByOrg(channels: any[]) {
  const map = new Map<string, any[]>();
  for (const c of channels) {
    const k = c.org || "Other";
    const arr = map.get(k) || [];
    arr.push(c);
    map.set(k, arr);
  }
  return [...map.values()].flat();
}
