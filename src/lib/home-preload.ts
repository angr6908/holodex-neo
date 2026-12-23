import { api } from "@/lib/api";
import { ALL_VTUBERS_ORG } from "@/lib/consts";
import { HOME_TABS } from "@/lib/cookie-codec";
import { HOME_LIVE_QUERY, homeLiveTargets } from "@/lib/live-list";
import { homeTabVideosPath } from "@/lib/page-requests";

// The lists home will show for an org selection still being made (see HomeOrgMultiSelect), asked
// for as home asks for them once it is applied, so that applying finds them loaded, or on their
// way, rather than starting them: for an org nobody has opened lately, the API takes a second or
// more. Lists are requested by org and kept a while (see dedupGet), so a selection made one org
// at a time asks for each org once.
export function preloadHomeOrgs(orgs: string[], tab: number, clipLangs: string[]) {
  void api.allLive(homeLiveTargets(orgs), HOME_LIVE_QUERY).catch(() => {});
  if (tab !== HOME_TABS.ARCHIVE && tab !== HOME_TABS.CLIPS) return;
  for (const org of orgs.length ? orgs : [ALL_VTUBERS_ORG])
    void api.videosAt(homeTabVideosPath(tab, clipLangs, org)).catch(() => {});
}
