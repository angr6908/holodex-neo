import { cookies, headers } from "next/headers";
import {
  APP_BOOT_COOKIE,
  type AppBootState,
  decodeAppBootCookie,
  decodeHomeStateCookie,
  HOME_STATE_COOKIE,
} from "@/lib/cookie-codec";
import { DEFAULT_ORG, QUERY_ORG_HEADER } from "@/lib/consts";
import { getLang } from "@/lib/functions";
import {
  HOME_LIVE_QUERY,
  homeLiveTargets,
  homeOrgsWith,
  liveListOrgs,
  liveListPath,
  mergeLiveLists,
} from "@/lib/live-list";
import { cachedLiveList } from "@/lib/server/live-list";
import { findOrg } from "@/lib/server/orgs";

// How many of the home list's videos are live, from the list the server has at hand: the nav
// shows the count, which a first visit's boot cookie doesn't have yet.
function cachedHomeLiveCount(selectedHomeOrgs: string[] | undefined) {
  const lists = liveListOrgs(
    homeLiveTargets(selectedHomeOrgs?.filter(Boolean) ?? [DEFAULT_ORG]),
  ).map((org) => cachedLiveList(liveListPath(org, HOME_LIVE_QUERY)));
  if (lists.some((list) => !list)) return undefined;
  return mergeLiveLists(lists as any[][]).filter((v) => v?.status === "live").length;
}

// Time zones some hosts and CDNs put in the request, from the visitor's IP address.
const ZONE_HEADERS = ["x-vercel-ip-timezone", "cf-timezone", "cloudfront-viewer-time-zone"];
// The likeliest zone for a browser language, when nothing better is known.
const LANGUAGE_ZONES: Record<string, string> = {
  ja: "Asia/Tokyo",
  ko: "Asia/Seoul",
  "zh-TW": "Asia/Taipei",
  "zh-HK": "Asia/Hong_Kong",
  zh: "Asia/Shanghai",
  id: "Asia/Jakarta",
  th: "Asia/Bangkok",
  vi: "Asia/Ho_Chi_Minh",
  ms: "Asia/Kuala_Lumpur",
};
const validZone = (zone?: string | null) => {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
};

// The state the server renders a request with: the boot cookie (a mirror of the user's settings
// kept by the inline boot script and the store), with the viewport guessed from the user agent
// until the browser has reported it.
export async function readBootState() {
  const cookieStore = await cookies();
  const requestHeaders = await headers();
  const cookieBootState = decodeAppBootCookie(cookieStore.get(APP_BOOT_COOKIE)?.value);
  const requestIsMobile = /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(
    requestHeaders.get("user-agent") || "",
  );
  // Until the user has settings, the store defaults clip languages to the browser's language
  // (see buildDefaultSettings), the one its Accept-Language header starts with.
  const browserLang = (requestHeaders.get("accept-language") || "").split(/[,;]/)[0].trim();
  // The zone the server renders times in (see lib/clock): the browser's, from the boot cookie;
  // on a first visit, one the request carries, else the likeliest for the browser's language.
  const timeZone =
    validZone(cookieBootState?.timeZone) ??
    ZONE_HEADERS.map((name) => validZone(requestHeaders.get(name))).find(Boolean) ??
    LANGUAGE_ZONES[browserLang] ??
    LANGUAGE_ZONES[browserLang.split("-")[0]] ??
    "UTC";
  // The org the home page's `?org=` selects (see proxy.ts), as the client would select it.
  const queryOrgName = decodeURIComponent(requestHeaders.get(QUERY_ORG_HEADER) || "");
  const queryOrg =
    queryOrgName && queryOrgName !== cookieBootState?.currentOrg?.name
      ? await findOrg(queryOrgName)
      : null;
  const boot: AppBootState = {
    ...cookieBootState,
    ...(queryOrg && {
      currentOrg: queryOrg,
      selectedHomeOrgs: homeOrgsWith(cookieBootState?.selectedHomeOrgs || [], queryOrg.name),
    }),
    timeZone,
    isMobile: cookieBootState?.isMobile ?? requestIsMobile,
    windowWidth: cookieBootState?.windowWidth ?? (requestIsMobile ? 390 : 1440),
    windowHeight: cookieBootState?.windowHeight ?? (requestIsMobile ? 844 : 900),
    settings: {
      ...cookieBootState?.settings,
      clipLangs: cookieBootState?.settings?.clipLangs ?? [getLang(browserLang)],
    },
  };
  // The nav's live count: from the server's copy of the list when it has one (newer than the
  // cookie's, which is for other orgs when `?org=` changed them).
  boot.homeLiveCount =
    cachedHomeLiveCount(boot.selectedHomeOrgs) ??
    (queryOrg ? undefined : cookieBootState?.homeLiveCount);
  // Client-side navigations and prefetches fetch the page's RSC payload instead of loading the
  // document. Next.js keeps its own `RSC` header from the page, so this goes by the browser's
  // fetch metadata (or, without it, by whether HTML was asked for).
  const fetchDest = requestHeaders.get("sec-fetch-dest");
  const isDocumentRequest = fetchDest
    ? fetchDest === "document" || fetchDest === "iframe"
    : (requestHeaders.get("accept") || "").includes("text/html");
  return {
    boot,
    homeState: decodeHomeStateCookie(cookieStore.get(HOME_STATE_COOKIE)?.value),
    isDocumentRequest,
  };
}
