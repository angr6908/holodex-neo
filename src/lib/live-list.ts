import { ALL_VTUBERS_ORG } from "@/lib/consts";
import { videoTemporalComparator } from "@/lib/functions";
import { dedupeVideos } from "@/lib/video-format";

// The requests that load a live list. Shared by the client (api.live, the store's home list)
// and the server, which starts loading the home list along with the page (app/page.tsx), so
// both build exactly the same request paths.

// The home page's live list: streams and placeholders with their mentions.
export const HOME_LIVE_QUERY = { type: "placeholder,stream", include: "mentions" };

export function queryString(obj: Record<string, any> = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj))
    if (v !== undefined && v !== null) p.append(k, String(v));
  return p.toString();
}

// The API path (under /api/v2) of one org's live list, or of every org's.
export function liveListPath(org: string | undefined, q: Record<string, any> = {}) {
  const scoped = org && org !== ALL_VTUBERS_ORG;
  return `/live?${queryString({ limit: 3000, ...(scoped ? { org } : {}), ...q })}`;
}

// The orgs a live list is requested for: one request for all orgs, else one per org.
export function liveListOrgs(orgs: string[] = []): (string | undefined)[] {
  const t = orgs.filter(Boolean);
  return !t.length || t.includes(ALL_VTUBERS_ORG) ? [undefined] : t;
}

// Live lists keep a stream that hasn't started for up to two hours past its scheduled time. By
// Date.parse, not dayjs: it runs on every entry of a list (900 for all orgs, most of them not
// started), and three dayjs objects each took 3.7-4.4ms a list (0.44 warm) against 0.27-0.44ms
// (0.047). A missing or unreadable time keeps the stream, as dayjs's invalid date did.
const LIVE_WINDOW_MS = 2 * 3_600_000;
export const isLiveInWindow = (live: any) =>
  !!live.start_actual || !(Date.now() > Date.parse(live.start_scheduled) + LIVE_WINDOW_MS);

// The home orgs once `org` is chosen: several selected orgs stay selected, otherwise the chosen
// org replaces the selection (none for every org).
export const homeOrgsWith = (selected: string[], org: string) =>
  selected.length > 1 ? selected : org && org !== ALL_VTUBERS_ORG ? [org] : [];

// The orgs the home list shows: the selected ones, or all of them.
export const homeLiveTargets = (selectedHomeOrgs: string[]) =>
  selectedHomeOrgs.length ? selectedHomeOrgs : [ALL_VTUBERS_ORG];

// The key the store caches a home live list under: its orgs, in a stable order.
export const liveCacheKey = (orgs: string[]) => {
  const t = (orgs || []).filter(Boolean);
  return JSON.stringify(t.length ? [...t].sort() : [ALL_VTUBERS_ORG]);
};

// One live list from its orgs' lists, as the store keeps it: without duplicates, by time.
export function mergeLiveLists(lists: any[][]) {
  const merged = dedupeVideos(lists.flat());
  merged.sort(videoTemporalComparator);
  return merged;
}

// The home live list the server rendered the page with (see app/page.tsx): how long before the
// page it was loaded, and the cache key of its orgs.
export type ServerLiveList = { age: number; key: string };

// A live list the server started loading with the page, handed to the client to use in place
// of its first request for the same path.
export type LiveListSeed = { path: string; data: Promise<any[]> };
