"use client";

import { jwtDecode } from "jwt-decode";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { api } from "@/lib/api";
import {
  openUserMenu,
  readJSON,
  sendFavoritesToExtension,
  sendTokenToExtension,
  setCookieJWT,
  setLocaleCookie,
  writeJSON,
} from "@/lib/browser";
import { CHANNELS_VIEW_KEY } from "@/lib/channels-view";
import { ALL_VTUBERS_ORG, ALL_VTUBERS_ORG_ENTRY, DEFAULT_ORG } from "@/lib/consts";
import {
  FAVORITE_HEARTS_STYLE_ID,
  APP_BOOT_COOKIE,
  type AppBootState,
  BOOT_SETTING_KEYS,
  encodeCookieJson,
  HOME_STATE_COOKIE,
  HOME_STATE_STORAGE_KEY,
  HOME_TABS,
  type HomeUiState,
  settingsFilterVideos,
  storedMultiviewLayout,
} from "@/lib/cookie-codec";
import { getLang, getLiveViewerCount, getUILang, videoTemporalComparator } from "@/lib/functions";
import { pageStreamed, pageStreaming } from "@/lib/idle";
import {
  HOME_LIVE_QUERY,
  homeLiveTargets,
  homeOrgsWith,
  liveCacheKey,
  mergeLiveLists,
  type ServerLiveList,
} from "@/lib/live-list";
import {
  primeTwitchViewerCounts,
  subscribeTwitchViewerCounts,
  twitchLoginOf,
} from "@/lib/twitch-viewers";
import { primeYoutubeViewerCounts, subscribeYoutubeViewerCounts } from "@/lib/youtube-viewers";

type Org = { name: string; short: string; [key: string]: any };
type Settings = {
  lang: string;
  clipLangs: string[];
  darkMode: boolean;
  followSystemTheme: boolean;
  defaultOpen: "home" | "favorites" | "multiview";
  redirectMode: boolean;
  autoplayVideo: boolean;
  scrollMode: boolean;
  hideThumbnail: boolean;
  hidePlaceholder: boolean;
  hideMissing: boolean;
  hideUpcoming: boolean;
  hideLive: boolean;
  useEnglishName: boolean;
  hideCollabStreams: boolean;
  hiddenGroups: Record<string, string[]>;
  ignoredTopics: string[];
  homeViewMode: "grid" | "list" | "denseList";
  liveTlStickBottom: boolean;
  liveTlLang: string;
  liveTlFontSize: number;
  liveTlShowVerified: boolean;
  liveTlShowModerator: boolean;
  liveTlShowVtuber: boolean;
  liveTlShowLocalTime: boolean;
  liveTlWindowSize: number;
  liveTlShowSubtitle: boolean;
  liveTlHideSpoiler: boolean;
  liveTlBlocked: string[];
  // A past or live stream's chat flying across its video (see chat/danmaku.ts).
  danmaku: boolean;
  // Danmaku repeating a message sent just before fly with it, as one with their count.
  danmakuMerge: boolean;
  // Which of YouTube's chats a past stream's chat and danmaku, and a live one's danmaku, show: top
  // chat or every message.
  chatReplayMode: "top" | "live";
  blockedChannels: any[];
};

const emptyPlaylist = () => ({
  id: undefined,
  user_id: undefined,
  name: "Unnamed Playlist",
  videos: [] as any[],
  updated_at: undefined,
});

type State = {
  hydrated: boolean;
  settings: Settings;
  userdata: { user: any; jwt: string | null };
  // The signed-in user's name as the boot cookie has it, for what the server draws before the
  // saved sign-in is read (the TL tools' setup dialogs); null once signed out.
  bootUsername: string | null;
  isMobile: boolean;
  windowWidth: number;
  // The viewport's height as the page loaded: not kept up to date (a phone's changes as its
  // address bar shows and hides), as only a list's first render reads it.
  windowHeight: number;
  currentGridSize: number;
  currentOrg: Org;
  selectedHomeOrgs: string[];
  orgFavorites: Org[];
  orgs: Org[];
  homeLive: any[];
  homeLoading: boolean;
  homeError: boolean;
  homeLastLiveUpdate: number;
  homeLiveCacheKey: string;
  // Where homeLive came from: what was saved on a past visit, the list the server rendered this
  // page with (see adoptHomeLive), or a request from this page.
  homeLiveSource: "none" | "saved" | "server" | "fetched";
  favorites: any[];
  favoritesLive: any[];
  favoritesLoading: boolean;
  favoritesError: boolean;
  favoritesLastLiveUpdate: number;
  stagedFavorites: Record<string, string>;
  savedVideos: Record<string, any>;
  playlist: any[];
  playlistActive: any;
  playlistIsSaved: boolean;
  reportVideo: any;
  uploadPanel: boolean;
  visibilityState: string;
  reloadTrigger: {
    source?: string;
    consumed?: boolean;
    timestamp: number;
    defaultOpen?: string;
  } | null;
  homeNav: HomeUiState | null;
};

export type HomeNavState = { viewMode: "streams" | "channels"; isFavPage: boolean; tab: number };

// Keep only valid fields from a persisted/cookie value; missing ones resolve to defaults.
function sanitizeHomeNav(input?: HomeUiState | null): HomeUiState | null {
  if (!input || typeof input !== "object") return null;
  const out: HomeUiState = {};
  if (input.viewMode === "channels" || input.viewMode === "streams") out.viewMode = input.viewMode;
  if (typeof input.isFavPage === "boolean") out.isFavPage = input.isFavPage;
  if (typeof input.tab === "number" && input.tab >= 0 && input.tab <= 2) out.tab = input.tab;
  return out;
}

const resolveHomeNav = (homeNav: HomeUiState | null, defaultOpen: string): HomeNavState => ({
  viewMode: homeNav?.viewMode ?? "streams",
  isFavPage: homeNav?.isFavPage ?? defaultOpen === "favorites",
  tab: homeNav?.tab ?? HOME_TABS.LIVE_UPCOMING,
});

function normalizeSettings(input: Partial<Settings> = {}): Settings {
  return {
    lang: getUILang(input.lang),
    clipLangs: input.clipLangs?.length ? input.clipLangs : ["en"],
    darkMode: input.darkMode ?? true,
    followSystemTheme: input.followSystemTheme ?? false,
    defaultOpen: input.defaultOpen || "home",
    redirectMode: input.redirectMode ?? false,
    autoplayVideo: input.autoplayVideo ?? false,
    scrollMode: input.scrollMode ?? true,
    hideThumbnail: !!input.hideThumbnail,
    hidePlaceholder: !!input.hidePlaceholder,
    hideMissing: !!input.hideMissing,
    hideUpcoming: input.hideUpcoming ?? false,
    hideLive: input.hideLive ?? false,
    useEnglishName: input.useEnglishName ?? true,
    hideCollabStreams: input.hideCollabStreams ?? false,
    hiddenGroups: input.hiddenGroups || {},
    ignoredTopics: input.ignoredTopics || [],
    homeViewMode: input.homeViewMode || "grid",
    liveTlStickBottom: input.liveTlStickBottom ?? false,
    liveTlLang: input.liveTlLang || "en",
    liveTlFontSize: input.liveTlFontSize ?? 14,
    liveTlShowVerified: input.liveTlShowVerified ?? true,
    liveTlShowModerator: input.liveTlShowModerator ?? true,
    liveTlShowVtuber: input.liveTlShowVtuber ?? true,
    liveTlShowLocalTime: input.liveTlShowLocalTime ?? false,
    liveTlWindowSize: input.liveTlWindowSize ?? 0,
    liveTlShowSubtitle: input.liveTlShowSubtitle ?? true,
    liveTlHideSpoiler: input.liveTlHideSpoiler ?? false,
    liveTlBlocked: input.liveTlBlocked || [],
    // On unless turned off. A new name: the old one (archiveDanmaku) was off by default and saved
    // so for everyone, so its "off" says nothing of who chose it.
    danmaku: input.danmaku ?? true,
    danmakuMerge: input.danmakuMerge ?? true,
    chatReplayMode: input.chatReplayMode === "live" ? "live" : "top",
    blockedChannels: Array.isArray(input.blockedChannels) ? input.blockedChannels : [],
  };
}

const englishPrefs = new Set(["en", "es", "fr", "id", "pt", "de", "ru", "it"]);

function buildDefaultSettings(weblang = "en"): Settings {
  const lang = getLang(weblang);
  return normalizeSettings({
    lang: getUILang(weblang),
    clipLangs: [lang],
    liveTlLang: lang,
    useEnglishName: englishPrefs.has(lang),
  });
}

const defaultState: State = {
  hydrated: false,
  settings: buildDefaultSettings("en"),
  userdata: { user: null, jwt: null },
  bootUsername: null,
  isMobile: true,
  windowWidth: 1440,
  windowHeight: 900,
  currentGridSize: 1,
  currentOrg: { name: DEFAULT_ORG, short: "Holo" },
  selectedHomeOrgs: [DEFAULT_ORG],
  orgFavorites: [
    { name: ALL_VTUBERS_ORG, short: "Vtuber" },
    { name: DEFAULT_ORG, short: "Holo" },
    { name: "Nijisanji", short: "Niji" },
    { name: "Independents", short: "Indie" },
  ],
  orgs: [],
  homeLive: [],
  homeLoading: false,
  homeError: false,
  homeLastLiveUpdate: 0,
  homeLiveCacheKey: JSON.stringify([DEFAULT_ORG]),
  homeLiveSource: "none",
  favorites: [],
  favoritesLive: [],
  favoritesLoading: false,
  favoritesError: false,
  favoritesLastLiveUpdate: 0,
  stagedFavorites: {},
  savedVideos: {},
  playlist: [],
  playlistActive: emptyPlaylist(),
  playlistIsSaved: false,
  reportVideo: null,
  uploadPanel: false,
  visibilityState: "visible",
  reloadTrigger: null,
  homeNav: null,
};

const StoreContext = createContext<any>(null);
// The store as last rendered, for code outside components that reads it when it runs (see
// preloadChannel); there is one AppStateProvider.
let storeNow: any = null;
export const appStateNow = () => storeNow;
// The store for useAppSelector: its latest value, and the components to tell when it changes.
const StoreSubscription = createContext<{
  get: () => any;
  subscribe: (listener: () => void) => () => void;
} | null>(null);

// Structural equality, for keeping a value's old reference when it hasn't changed.
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => sameValue((a as any)[key], (b as any)[key]));
}

// `next` with `base`'s references for the fields that are the same: components that select one
// (see useAppSelector) don't render again for a change that didn't change it.
function keepUnchanged<T extends Record<string, any>>(base: T, next: T): T {
  const kept = { ...next };
  for (const key of Object.keys(next) as (keyof T)[])
    if (next[key] !== base[key] && sameValue(next[key], base[key])) kept[key] = base[key];
  return kept;
}

const KEYS = {
  SETTINGS: "holodex-v2-settings",
  APP: "holodex-v2-app",
  ORGS: "holodex-v2-orgs",
  HOME: "holodex-v2-home",
  FAVS: "holodex-v2-favorites",
  LIB: "holodex-v2-library",
  PLAYLIST: "holodex-v2-playlist",
};

const normSelectedOrgs = (orgs: string[]) => [
  ...new Set((orgs || []).filter((n) => n && n !== ALL_VTUBERS_ORG)),
];

const selectedOrgsFor = (s: State, org: Org) => homeOrgsWith(s.selectedHomeOrgs || [], org?.name);

// How many of a live list's videos are live, or undefined while the list has never loaded (an
// empty list until then doesn't mean nobody is live).
export const knownLiveCount = (videos: any[], lastLiveUpdate: number) =>
  lastLiveUpdate ? (videos || []).filter((v) => v?.status === "live").length : undefined;

const orgUpdate = (s: State, patch: Partial<State>): State => ({
  ...s,
  ...patch,
  homeLastLiveUpdate: 0,
});

const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function writeBootCookie(s: State) {
  if (typeof document === "undefined") return;
  const enc = encodeCookieJson({
    isMobile: s.isMobile,
    windowWidth: s.windowWidth,
    windowHeight: s.windowHeight,
    channelsView: readJSON(CHANNELS_VIEW_KEY, undefined),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    currentOrg: s.currentOrg,
    selectedHomeOrgs: s.selectedHomeOrgs,
    orgFavorites: s.orgFavorites,
    currentGridSize: s.currentGridSize,
    homeLiveCount: knownLiveCount(s.homeLive, s.homeLastLiveUpdate),
    favoritesLiveCount: knownLiveCount(s.favoritesLive, s.favoritesLastLiveUpdate),
    filtersVideos: settingsFilterVideos(s.settings),
    multiviewLayout: storedMultiviewLayout(),
    username: s.userdata.user?.username || undefined,
    settings: Object.fromEntries(BOOT_SETTING_KEYS.map((key) => [key, s.settings[key]])),
  });
  if (!enc) return;
  document.cookie = `${APP_BOOT_COOKIE}=${enc}; Path=/; Max-Age=31536000; SameSite=Lax`;
  setLocaleCookie(s.settings.lang);
}

function buildBootState(boot?: AppBootState | null, homeBoot?: HomeUiState | null): State {
  const selectedHomeOrgs = boot?.selectedHomeOrgs?.filter(Boolean) ?? defaultState.selectedHomeOrgs;
  return {
    ...defaultState,
    homeNav: sanitizeHomeNav(homeBoot),
    bootUsername: boot?.username ?? null,
    isMobile: boot?.isMobile ?? defaultState.isMobile,
    windowWidth: boot?.windowWidth ?? defaultState.windowWidth,
    windowHeight: boot?.windowHeight ?? defaultState.windowHeight,
    settings: normalizeSettings({ ...defaultState.settings, ...boot?.settings }),
    currentGridSize: boot?.currentGridSize ?? defaultState.currentGridSize,
    currentOrg: boot?.currentOrg?.name
      ? { ...boot.currentOrg, short: boot.currentOrg.short || boot.currentOrg.name }
      : defaultState.currentOrg,
    selectedHomeOrgs,
    orgFavorites: boot?.orgFavorites ?? defaultState.orgFavorites,
    homeLoading: true,
    homeLiveCacheKey: liveCacheKey(selectedHomeOrgs),
  };
}

function loadPersisted(base: State): State {
  if (typeof window === "undefined") return base;
  const settings = normalizeSettings(
    readJSON(KEYS.SETTINGS, buildDefaultSettings(navigator.language)),
  );
  const home = readJSON(KEYS.HOME, {
    live: [],
    lastLiveUpdate: 0,
    liveCacheKey: JSON.stringify([DEFAULT_ORG]),
  });
  const fav = readJSON(KEYS.FAVS, { favorites: [], live: [], lastLiveUpdate: 0 });
  const app = readJSON(KEYS.APP, defaultState as any);
  const orgs = readJSON(KEYS.ORGS, { orgs: [] as any[] });
  const lib = readJSON(KEYS.LIB, { savedVideos: {} });
  const pl = readJSON(KEYS.PLAYLIST, { active: emptyPlaylist(), isSaved: false });
  const playlistActive = {
    ...emptyPlaylist(),
    ...pl.active,
    videos: pl.active?.videos || [],
  };
  // The org the URL selects (`?org=`, see RouteQueryRuntime) is the one the server rendered the
  // page with, so it stays rather than the saved one.
  const queryOrg = new URLSearchParams(window.location.search).get("org");
  const keepOrg = !!queryOrg && base.currentOrg?.name === queryOrg;
  const selectedHomeOrgs = keepOrg
    ? base.selectedHomeOrgs
    : Array.isArray(app.selectedHomeOrgs)
      ? app.selectedHomeOrgs
      : base.selectedHomeOrgs;
  return {
    ...base,
    hydrated: true,
    settings,
    isMobile: window.innerWidth < 960,
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    visibilityState: document.visibilityState,
    currentGridSize: app.currentGridSize ?? defaultState.currentGridSize,
    currentOrg: keepOrg ? base.currentOrg : app.currentOrg || base.currentOrg,
    selectedHomeOrgs,
    orgFavorites: app.orgFavorites || base.orgFavorites,
    userdata: app.userdata || base.userdata,
    homeNav: sanitizeHomeNav(readJSON(HOME_STATE_STORAGE_KEY, null)) ?? base.homeNav,
    orgs: orgs.orgs || [],
    // A list the server rendered this page with is newer than the saved one.
    ...(base.homeLiveSource === "server"
      ? null
      : {
          homeLive: home.live || [],
          homeLoading: !(home.live || []).length,
          homeLastLiveUpdate: home.lastLiveUpdate || 0,
          homeLiveCacheKey: home.liveCacheKey || liveCacheKey(selectedHomeOrgs),
          homeLiveSource: "saved" as const,
        }),
    favorites: fav.favorites || [],
    favoritesLive: fav.live || [],
    favoritesLoading: !!(app.userdata?.jwt && !(fav.live || []).length),
    favoritesLastLiveUpdate: fav.lastLiveUpdate || 0,
    savedVideos: lib.savedVideos || {},
    playlist: playlistActive.videos || [],
    playlistActive,
    playlistIsSaved: !!pl.isSaved,
  };
}

const liveFingerprint = (arr: any[]) =>
  (arr || []).map((v) => `${v.id}:${v.status}:${getLiveViewerCount(v)}`).join(",");
const youtubeIdOf = (v: any) =>
  v?.status === "live" &&
  v?.type !== "placeholder" &&
  !v?.link?.includes?.("twitch") &&
  /^[\w-]{11}$/.test(v?.id)
    ? (v.id as string)
    : null;

const mergeViewerCounts = (
  videos: any[],
  youtube: Record<string, number> = {},
  twitch: Record<string, number> = {},
) => {
  let changed = false;
  const next = videos.map((video) => {
    const key = youtubeIdOf(video);
    const login = key ? null : twitchLoginOf(video);
    const count = key ? youtube[key] : login ? twitch[login] : undefined;
    if (typeof count !== "number" || count < 0 || count === video._ccv) return video;
    changed = true;
    return { ...video, _ccv: count };
  });
  return changed ? next : videos;
};

const primeLiveViewerCounts = (videos: any[]) => {
  const youtube: Record<string, number> = {};
  const twitch: Record<string, number> = {};
  videos.forEach((video) => {
    if (typeof video?._ccv !== "number" || video._ccv < 0) return;
    const id = youtubeIdOf(video);
    const login = id ? "" : twitchLoginOf(video);
    if (id) youtube[id] = video._ccv;
    else if (login) twitch[login] = video._ccv;
  });
  primeYoutubeViewerCounts(youtube);
  primeTwitchViewerCounts(twitch);
};

type SetState = React.Dispatch<React.SetStateAction<State>>;
type StateRef = React.RefObject<State>;

// Home navigation, settings, display, org selection and dialog updates. Persistence
// (localStorage + boot cookie) happens in usePersistAppState, keeping these updaters pure.
function uiActions(setState: SetState) {
  return {
    setHomeNav: (patch: HomeUiState) =>
      setState((s) => {
        const cur = resolveHomeNav(s.homeNav, s.settings.defaultOpen);
        const next = { ...cur, ...sanitizeHomeNav(patch) };
        if (
          s.homeNav &&
          next.viewMode === cur.viewMode &&
          next.isFavPage === cur.isFavPage &&
          next.tab === cur.tab
        )
          return s;
        return { ...s, homeNav: next };
      }),
    patchSettings: (patch: Partial<Settings>) =>
      setState((s) => ({ ...s, settings: normalizeSettings({ ...s.settings, ...patch }) })),
    setIsMobile: (v: boolean) => setState((s) => (s.isMobile === v ? s : { ...s, isMobile: v })),
    setWindowWidth: (v: number) =>
      setState((s) => (s.windowWidth === v ? s : { ...s, windowWidth: v })),
    setCurrentGridSize: (v: number) => setState((s) => ({ ...s, currentGridSize: v })),
    // The home live list the server rendered this page with, unless the page has fetched one
    // since or shows other orgs. It counts as loaded when the server loaded it.
    adoptHomeLive: (videos: any[], { age, key }: ServerLiveList) => {
      primeLiveViewerCounts(videos);
      setState((s) =>
        s.homeLiveSource === "fetched" || liveCacheKey(homeLiveTargets(s.selectedHomeOrgs)) !== key
          ? s
          : {
              ...s,
              homeLive: videos,
              homeLastLiveUpdate: Date.now() - age,
              homeLiveCacheKey: key,
              homeLiveSource: "server",
              homeLoading: false,
              homeError: false,
            },
      );
    },
    setCurrentOrg: (org: Org) =>
      setState((s) => orgUpdate(s, { currentOrg: org, selectedHomeOrgs: selectedOrgsFor(s, org) })),
    setSelectedHomeOrgs: (orgs: string[]) =>
      setState((s) => {
        const selectedHomeOrgs = normSelectedOrgs(orgs);
        if (
          selectedHomeOrgs.length === s.selectedHomeOrgs.length &&
          selectedHomeOrgs.every((org, index) => org === s.selectedHomeOrgs[index])
        )
          return s;
        return orgUpdate(s, { selectedHomeOrgs });
      }),
    toggleSelectedHomeOrg: (org: string) =>
      setState((s) => {
        const selectedHomeOrgs =
          !org || org === ALL_VTUBERS_ORG
            ? []
            : s.selectedHomeOrgs.includes(org)
              ? s.selectedHomeOrgs.filter((x) => x !== org)
              : [...s.selectedHomeOrgs, org];
        return orgUpdate(s, { selectedHomeOrgs });
      }),
    setReportVideo: (v: any) => setState((s) => ({ ...s, reportVideo: v })),
    setUploadPanel: (v: boolean) => setState((s) => ({ ...s, uploadPanel: v })),
    // Unchanged state stays the same object: a store change during hydration makes React discard
    // the server HTML of any part of the page still streaming in (see the hydration effect).
    setVisibilityState: (v: string) =>
      setState((s) => (s.visibilityState === v ? s : { ...s, visibilityState: v })),
    reloadCurrentPage: async (consumed: any = {}) => {
      setState((s) => ({ ...s, reloadTrigger: { ...consumed, timestamp: Date.now() } }));
      return consumed;
    },
  };
}

// Loads the org list (concurrent calls share one request). With orgs already loaded it returns
// them at once and refreshes them in the background.
function fetchOrgsAction(
  setState: SetState,
  stateRef: StateRef,
  orgsInflight: React.RefObject<Promise<any[]> | null>,
) {
  return async () => {
    const current = stateRef.current.orgs || [];
    const loadFresh = () => {
      orgsInflight.current ??= api
        .orgs()
        .then((fresh: any) => {
          const arr = Array.isArray(fresh) ? fresh : (Object.values(fresh || {}) as any[]);
          const sorted = [...arr].sort(
            (a, b) => a.name.toLowerCase().charCodeAt(0) - b.name.toLowerCase().charCodeAt(0),
          );
          return [ALL_VTUBERS_ORG_ENTRY, ...sorted];
        })
        .finally(() => {
          orgsInflight.current = null;
        });
      return orgsInflight.current;
    };
    if (current.length > 0) {
      loadFresh()
        .then((withAll) => {
          if (
            JSON.stringify(withAll.map((o: any) => o.name)) !==
            JSON.stringify(stateRef.current.orgs.map((o: any) => o.name))
          ) {
            setState((s) => ({ ...s, orgs: withAll }));
          }
        })
        .catch(() => {});
      return current;
    }
    try {
      const withAll = await loadFresh();
      setState((s) => ({ ...s, orgs: withAll }));
      stateRef.current = { ...stateRef.current, orgs: withAll };
      return withAll;
    } catch {
      return [];
    }
  };
}

// Favorites: loading them, resetting them on login/logout, and staged (debounced) toggles.
function favoriteActions(
  setState: SetState,
  stateRef: StateRef,
  favTimer: React.RefObject<ReturnType<typeof setTimeout> | null>,
  fetchFavoritesLive: (opts?: { force?: boolean; minutes?: number }) => Promise<void> | null,
) {
  return {
    fetchFavorites: () => {
      const { jwt } = stateRef.current.userdata;
      if (!jwt) return null;
      return api
        .favorites(jwt)
        .then((res: any) => setState((s) => ({ ...s, favorites: res.data || [] })))
        .catch(console.error);
    },
    resetFavorites: async () => {
      setState((s) => ({
        ...s,
        favoritesLive: [],
        favoritesLoading: true,
        favoritesError: false,
        favoritesLastLiveUpdate: 0,
        stagedFavorites: {},
      }));
      const jwt = stateRef.current.userdata.jwt;
      if (!jwt) {
        setState((s) => ({
          ...s,
          favorites: [],
          favoritesLive: [],
          favoritesLastLiveUpdate: 0,
          favoritesLoading: false,
        }));
        sendTokenToExtension(null);
        return;
      }
      sendTokenToExtension(jwt);
      try {
        const [fav, live] = await Promise.all([
          api.favorites(jwt),
          api.favoritesLive({ includePlaceholder: true }, jwt),
        ]);
        setState((s) => ({ ...s, favorites: fav.data || [] }));
        // `_ccv` is already injected (and offline Twitch streams dropped) by the API proxy.
        const merged = [...live];
        merged.sort(videoTemporalComparator);
        setState((s) => ({
          ...s,
          favoritesLive: merged,
          favoritesLastLiveUpdate: Date.now(),
          favoritesLoading: false,
          favoritesError: false,
        }));
      } catch (e) {
        console.error(e);
        setState((s) => ({ ...s, favoritesLoading: false, favoritesError: true }));
      }
    },

    toggleFavorite: (id: string) => {
      setState((s) => {
        const staged = { ...s.stagedFavorites };
        if (staged[id]) delete staged[id];
        else if (s.favorites.some((f) => f.id === id)) staged[id] = "remove";
        else staged[id] = "add";
        return { ...s, stagedFavorites: staged };
      });
      if (favTimer.current) clearTimeout(favTimer.current);
      favTimer.current = setTimeout(() => {
        favTimer.current = null;
        const cur = stateRef.current;
        const ops = Object.entries(cur.stagedFavorites || {}).map(([channel_id, op]) => ({
          op,
          channel_id,
        }));
        if (!ops.length || !cur.userdata.jwt) return;
        api
          .patchFavorites(cur.userdata.jwt, ops)
          .catch((e: any) => {
            console.error(e);
            return e?.response || false;
          })
          .then((res: any) => {
            if (res?.status === 200) {
              setState((s) => ({ ...s, favorites: res.data, stagedFavorites: {} }));
              fetchFavoritesLive({ force: true });
              sendFavoritesToExtension(res.data);
            } else if (res) throw new Error("Error while adding favorite");
          })
          .finally(() => setState((s) => ({ ...s, stagedFavorites: {} })));
      }, 2000);
    },
  };
}

// Saved videos and the active playlist.
function libraryActions(setState: SetState, stateRef: StateRef) {
  const setPlaylist = (updater: (videos: any[], s: State) => any[], markUnsaved = true) =>
    setState((s) => {
      const videos = updater(s.playlist, s);
      return {
        ...s,
        playlist: videos,
        playlistActive: { ...s.playlistActive, videos },
        ...(markUnsaved && { playlistIsSaved: false }),
      };
    });

  return {
    addSavedVideo: (video: any) =>
      video?.id &&
      setState((s) => ({
        ...s,
        savedVideos: {
          ...s.savedVideos,
          [video.id]: { ...video, added_at: video.added_at || new Date().toISOString() },
        },
      })),
    removeSavedVideo: (id: string) =>
      setState((s) => {
        const n = { ...s.savedVideos };
        delete n[id];
        return { ...s, savedVideos: n };
      }),

    addToPlaylist: (v: any) =>
      v?.id && setPlaylist((p) => (p.some((x) => x.id === v.id) ? p : [...p, v])),
    removeFromPlaylist: (id: string) => setPlaylist((p) => p.filter((v) => v.id !== id)),
    removeFromPlaylistByIndex: (i: number) =>
      setPlaylist((p) => p.filter((_, idx) => idx !== i), false),
    reorderPlaylist: ({ from, to }: { from: number; to: number }) =>
      setPlaylist((p) => {
        if (from === to || from < 0 || to < 0 || from >= p.length || to >= p.length) return p;
        const n = [...p];
        const [moved] = n.splice(from, 1);
        n.splice(to, 0, moved);
        return n;
      }),
    clearPlaylist: () => setPlaylist(() => []),
    setActivePlaylist: (pl: any, saved = false) =>
      setState((s) => {
        const active = { ...emptyPlaylist(), ...pl, videos: pl?.videos || [] };
        return { ...s, playlist: active.videos, playlistActive: active, playlistIsSaved: saved };
      }),
    setPlaylistName: (name: string) =>
      name &&
      setState((s) => ({
        ...s,
        playlistActive: { ...s.playlistActive, name },
        playlistIsSaved: false,
      })),
    resetPlaylist: () => setState((s) => ({ ...s, playlist: [], playlistActive: emptyPlaylist() })),
    markPlaylistModified: () => setState((s) => ({ ...s, playlistIsSaved: false })),
    saveActivePlaylist: async () => {
      const current = stateRef.current;
      const { jwt, user } = current.userdata;
      if (!jwt || !user) return;
      const pl = { ...current.playlistActive, videos: current.playlist };
      if (!pl.user_id || !pl.id) pl.user_id = user.id;
      else if (`${pl.user_id}` !== `${user.id}`) {
        delete pl.id;
        pl.user_id = user.id;
      }
      setState((s) => ({ ...s, playlistActive: pl, playlistIsSaved: false }));
      const res = await api.savePlaylist(
        { ...pl, videos: [], video_ids: pl.videos.map((x: any) => x.id) },
        jwt,
      );
      if (res.data)
        setState((s) => ({
          ...s,
          playlistActive: { ...pl, id: pl.id || res.data },
          playlistIsSaved: true,
        }));
    },
    setActivePlaylistByID: async (id: number | string) => {
      const res = await api.getPlaylist(id);
      const active = { ...emptyPlaylist(), ...res.data, videos: res.data?.videos || [] };
      setState((s) => ({
        ...s,
        playlist: active.videos,
        playlistActive: active,
        playlistIsSaved: true,
      }));
    },
    deleteActivePlaylist: async () => {
      const { userdata, playlistActive: a } = stateRef.current;
      const { jwt, user } = userdata;
      if (a?.id && jwt && `${a.user_id}` === `${user?.id}`) await api.deletePlaylist(a.id, jwt);
      setState((s) => ({ ...s, playlist: [], playlistActive: emptyPlaylist() }));
    },
  };
}

// Login checks and the signed-in user.
function accountActions(setState: SetState, stateRef: StateRef, logout: () => void) {
  return {
    loginCheck: async () => {
      const jwt = stateRef.current.userdata.jwt;
      if (!jwt) return null;
      const { exp } = jwtDecode<{ exp: number }>(jwt);
      if (exp - Date.now() / 1000 < 0) logout();
      else {
        sendTokenToExtension(jwt);
        setCookieJWT(jwt);
      }
    },
    loginVerify: async (opts?: { bounceToLogin?: boolean }) => {
      const jwt = stateRef.current.userdata.jwt;
      if (!jwt) return;
      const v: any = await api.loginIsValid(jwt);
      if (v?.status === 200) {
        setCookieJWT(v.data.jwt);
        setState((s) => ({ ...s, userdata: { user: v.data.user, jwt: v.data.jwt } }));
      } else if (v?.status === 401) {
        logout();
        if (opts?.bounceToLogin) {
          openUserMenu();
          window.location.href = "/";
        }
      } else
        console.error(
          "Login credentials did not respond with a good message? Maybe server is down.",
        );
    },
    setUser: (data: { user: any; jwt: string | null }) => {
      setCookieJWT(data.jwt);
      const userdata = { user: data.user, jwt: data.jwt };
      stateRef.current = { ...stateRef.current, userdata };
      setState((s) => ({ ...s, userdata }));
    },
  };
}

// Writes each persisted slice to localStorage (and refreshes the boot cookie) once hydrated.
function usePersistAppState(state: State) {
  const {
    hydrated,
    settings,
    currentOrg,
    selectedHomeOrgs,
    orgFavorites,
    currentGridSize,
    userdata,
    isMobile,
    windowWidth,
    homeLive,
    homeLiveCacheKey,
    favorites,
    favoritesLive,
  } = state;
  // The boot cookie snapshots several slices at once; each persistence effect below refreshes
  // it with the latest state when its own slice changes.
  const syncBootCookie = useEffectEvent(() => writeBootCookie(state));
  // Deliberately not keyed on the lastLiveUpdate timestamps: they bump on every poll even when
  // the list is unchanged, and serializing the full live arrays each time is the expensive part.
  const persistHomeLive = useEffectEvent((live: any[], cacheKey: string) => {
    writeJSON(KEYS.HOME, {
      live,
      lastLiveUpdate: state.homeLastLiveUpdate,
      liveCacheKey: cacheKey,
    });
    writeBootCookie(state);
  });
  const persistFavorites = useEffectEvent((favs: any[], live: any[]) => {
    writeJSON(KEYS.FAVS, {
      favorites: favs,
      live,
      lastLiveUpdate: state.favoritesLastLiveUpdate,
    });
    writeBootCookie(state);
  });

  useEffect(() => {
    if (hydrated) {
      writeJSON(KEYS.SETTINGS, settings);
      syncBootCookie();
    }
  }, [hydrated, settings]);
  useEffect(() => {
    if (hydrated) {
      writeJSON(KEYS.APP, {
        userdata,
        currentOrg,
        selectedHomeOrgs,
        orgFavorites,
        currentGridSize,
      });
      syncBootCookie();
    }
  }, [hydrated, currentOrg, selectedHomeOrgs, orgFavorites, currentGridSize, userdata]);
  useEffect(() => {
    if (hydrated) syncBootCookie();
  }, [hydrated, isMobile, windowWidth]);
  useEffect(() => {
    if (hydrated) writeJSON(KEYS.ORGS, { orgs: state.orgs });
  }, [hydrated, state.orgs]);
  useEffect(() => {
    if (hydrated) persistHomeLive(homeLive, homeLiveCacheKey);
  }, [hydrated, homeLive, homeLiveCacheKey]);
  useEffect(() => {
    if (hydrated) persistFavorites(favorites, favoritesLive);
  }, [hydrated, favorites, favoritesLive]);
  useEffect(() => {
    if (hydrated) writeJSON(KEYS.LIB, { savedVideos: state.savedVideos });
  }, [hydrated, state.savedVideos]);
  useEffect(() => {
    if (!hydrated || !state.homeNav) return;
    writeJSON(HOME_STATE_STORAGE_KEY, state.homeNav);
    const enc = encodeCookieJson(state.homeNav);
    if (enc && typeof document !== "undefined")
      document.cookie = `${HOME_STATE_COOKIE}=${enc}; Path=/; SameSite=Lax`;
  }, [hydrated, state.homeNav]);
  useEffect(() => {
    if (hydrated)
      writeJSON(KEYS.PLAYLIST, {
        active: { ...state.playlistActive, videos: state.playlist },
        isSaved: state.playlistIsSaved,
      });
  }, [hydrated, state.playlist, state.playlistActive, state.playlistIsSaved]);
}

// The home and favorites live-list fetches. Each list has one request in flight at a time; a
// home fetch for a different org selection supersedes the previous one.
function useLiveFetchers(stateRef: StateRef, setState: SetState) {
  const homeInflight = useRef<Promise<void> | null>(null);
  const favsInflight = useRef<Promise<void> | null>(null);
  const homeSeq = useRef(0);

  const fetchFavoritesLive = useCallback(
    (opts: { force?: boolean; minutes?: number } = {}) => {
      const current = stateRef.current;
      const { jwt } = current.userdata;
      if (!jwt || (pageHidden() && !opts.force)) return null;
      if (favsInflight.current) return favsInflight.current;
      const { force = false, minutes = 2 } = opts;
      if (
        !current.favoritesError &&
        !force &&
        current.favoritesLastLiveUpdate &&
        Date.now() - current.favoritesLastLiveUpdate <= minutes * 60_000
      ) {
        setState((s) => ({ ...s, favoritesError: false, favoritesLoading: false }));
        return null;
      }
      setState((s) => ({
        ...s,
        favoritesLoading: s.favoritesLive.length === 0,
        favoritesError: false,
      }));
      const p = api
        .favoritesLive({ includePlaceholder: true }, jwt)
        .then((res: any[]) => {
          // `_ccv` is already injected (and offline Twitch streams dropped) by the API proxy.
          const merged = [...res];
          merged.sort(videoTemporalComparator);
          primeLiveViewerCounts(merged);
          setState((s) => ({
            ...s,
            favoritesLive:
              liveFingerprint(merged) !== liveFingerprint(s.favoritesLive)
                ? merged
                : s.favoritesLive,
            favoritesLastLiveUpdate: Date.now(),
            favoritesLoading: false,
            favoritesError: false,
          }));
        })
        .catch((e) => {
          console.error(e);
          setState((s) => ({ ...s, favoritesError: true, favoritesLoading: false }));
        })
        .finally(() => {
          favsInflight.current = null;
        });
      favsInflight.current = p;
      return p;
    },
    [stateRef, setState],
  );

  const fetchHomeLive = useCallback(
    // `force`: load even if the list loaded lately; `fresh`: and take no cached list (the API
    // route's included, see cachedApiGet), for a refresh rather than a list that is only missing.
    (opts: { force?: boolean; fresh?: boolean; minutes?: number } = {}) => {
      const current = stateRef.current;
      if (pageHidden() && !opts.force) return null;
      const { force = false, fresh = false, minutes = 5 } = opts;
      const orgTargets = homeLiveTargets(current.selectedHomeOrgs);
      const nextKey = liveCacheKey(orgTargets);
      const cacheChanged = current.homeLiveCacheKey !== nextKey;
      if (homeInflight.current && !cacheChanged) return homeInflight.current;
      const lastUpdate = cacheChanged ? 0 : current.homeLastLiveUpdate;
      if (!force && lastUpdate && Date.now() - lastUpdate < minutes * 60_000 && !current.homeError)
        return null;
      setState((s) => ({
        ...s,
        homeLive: cacheChanged ? [] : s.homeLive,
        homeLastLiveUpdate: cacheChanged ? 0 : s.homeLastLiveUpdate,
        homeLiveCacheKey: nextKey,
        homeLoading: cacheChanged || s.homeLive.length === 0,
        homeError: false,
      }));
      const seq = ++homeSeq.current;
      const isCurrent = () => seq === homeSeq.current;
      const p = api
        .allLive(orgTargets, HOME_LIVE_QUERY, { force: fresh })
        .then((res: any[]) => {
          if (!isCurrent()) return;
          // `_ccv` is already injected (and offline Twitch streams dropped) by the API proxy.
          const merged = mergeLiveLists([res]);
          primeLiveViewerCounts(merged);
          if (!isCurrent()) return;
          setState((s) => ({
            ...s,
            homeLive: liveFingerprint(merged) !== liveFingerprint(s.homeLive) ? merged : s.homeLive,
            homeLastLiveUpdate: Date.now(),
            homeLiveSource: "fetched",
            homeLoading: false,
            homeError: false,
          }));
        })
        .catch((e) => {
          if (!isCurrent()) return;
          console.error(e);
          setState((s) => ({ ...s, homeError: true, homeLoading: false }));
        })
        .finally(() => {
          if (isCurrent()) homeInflight.current = null;
        });
      homeInflight.current = p;
      return p;
    },
    [stateRef, setState],
  );

  return { fetchHomeLive, fetchFavoritesLive };
}

export function AppStateProvider({
  children,
  initialBootState,
  initialHomeState,
}: {
  children: React.ReactNode;
  initialBootState?: AppBootState | null;
  initialHomeState?: HomeUiState | null;
}) {
  const [state, setState] = useState<State>(() =>
    buildBootState(initialBootState, initialHomeState),
  );
  const stateRef = useRef(state);
  const favTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orgsInflight = useRef<Promise<any[]> | null>(null);
  const livePollFocus = useRef<"home" | "favorites" | null>(null);

  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(
    () => () => {
      if (favTimer.current) clearTimeout(favTimer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    if (stateRef.current.hydrated) return;
    // As a transition: a part of the page streamed in a Suspense boundary (the home list, the watch
    // page's video) hydrates after the rest, and a change reaching it first, as a plain update,
    // can make React throw its server HTML away and render it again in the browser (the whole
    // watch page was replaced so, in 2 of some 90 cold visits). A transition waits for it to
    // hydrate instead. Nothing on screen differs meanwhile: the page is as the server drew it.
    const hydrate = () => {
      const next = keepUnchanged(stateRef.current, loadPersisted(stateRef.current));
      stateRef.current = next;
      writeBootCookie(next);
      startTransition(() => setState(next));
    };
    // Part of the page may still be streaming in: a Suspense boundary whose server HTML waits for
    // its data. A store change before that part is in would have React render it in the browser
    // rather than hydrate it, so the saved state is loaded once no part is (see pageStreamed):
    // right away if none is.
    if (!pageStreaming()) return hydrate();
    let cancelled = false;
    void pageStreamed().then(() => {
      if (!cancelled) hydrate();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  usePersistAppState(state);

  const logout = useCallback(() => {
    setCookieJWT(null);
    sendTokenToExtension(null);
    const reset = {
      userdata: { user: null, jwt: null },
      bootUsername: null,
      favorites: [],
      favoritesLive: [],
      favoritesLastLiveUpdate: 0,
    };
    stateRef.current = { ...stateRef.current, ...reset };
    setState((s) => ({ ...s, ...reset }));
  }, []);

  const { fetchHomeLive, fetchFavoritesLive } = useLiveFetchers(stateRef, setState);

  // Single owner of the live-list poll cadence. The focused list is fully refreshed every
  // 60s; its injected counts also prime the shared watch/card CCV cache, avoiding a second
  // platform-count request. Background lists retain the lighter 5m cadence.
  const { hydrated } = state;
  useEffect(() => {
    if (!hydrated) return;
    const tick = () => {
      if (pageHidden()) return;
      const focus = livePollFocus.current;
      fetchHomeLive(focus === "home" ? { force: true, fresh: true, minutes: 1 } : { minutes: 5 });
      fetchFavoritesLive(focus === "favorites" ? { force: true, minutes: 1 } : { minutes: 5 });
    };
    const timer = setInterval(tick, 60_000);
    const first = setTimeout(() => fetchFavoritesLive({ minutes: 2 }), 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // Re-arm on login/logout so favorites are fetched promptly after a login.
  }, [hydrated, state.userdata.jwt, fetchHomeLive, fetchFavoritesLive]);

  // A count fetched by either surface is authoritative for both mounted card lists too.
  // This closes the timing gap between a watch-page poll and the central list poll.
  useEffect(() => {
    if (!hydrated) return;
    const applyYoutube = (counts: Record<string, number>) =>
      setState((s) => ({
        ...s,
        homeLive: mergeViewerCounts(s.homeLive, counts),
        favoritesLive: mergeViewerCounts(s.favoritesLive, counts),
      }));
    const applyTwitch = (counts: Record<string, number>) =>
      setState((s) => ({
        ...s,
        homeLive: mergeViewerCounts(s.homeLive, {}, counts),
        favoritesLive: mergeViewerCounts(s.favoritesLive, {}, counts),
      }));
    const unsubscribeYoutube = subscribeYoutubeViewerCounts(applyYoutube);
    const unsubscribeTwitch = subscribeTwitchViewerCounts(applyTwitch);
    return () => {
      unsubscribeYoutube();
      unsubscribeTwitch();
    };
  }, [hydrated]);

  // The on-screen live list registers itself so the central poll refreshes its CCV batch.
  const setLivePollFocus = useCallback((target: "home" | "favorites" | null) => {
    livePollFocus.current = target;
  }, []);

  const homeNav = useMemo(
    () => resolveHomeNav(state.homeNav, state.settings.defaultOpen),
    [state.homeNav, state.settings.defaultOpen],
  );

  const favoriteChannelIDs = useMemo(
    () => new Set(state.favorites.map((f) => f.id)),
    [state.favorites],
  );
  const blockedChannelIDs = useMemo(
    () => new Set(state.settings.blockedChannels.map((x: any) => x.id).filter(Boolean)),
    [state.settings.blockedChannels],
  );
  const ignoredTopicsSet = useMemo(
    () => new Set(state.settings.ignoredTopics || []),
    [state.settings.ignoredTopics],
  );
  // Actions only use setState, refs and stateRef (the latest committed state, also updated
  // eagerly by setUser/logout), so they are created once and are safe effect dependencies.
  const actions = useMemo(
    () => ({
      ...uiActions(setState),
      setLivePollFocus,
      fetchOrgs: fetchOrgsAction(setState, stateRef, orgsInflight),
      fetchHomeLive,
      fetchFavoritesLive,
      ...favoriteActions(setState, stateRef, favTimer, fetchFavoritesLive),
      ...libraryActions(setState, stateRef),
      ...accountActions(setState, stateRef, logout),
      logout,
    }),
    [logout, fetchHomeLive, fetchFavoritesLive, setLivePollFocus],
  );

  const store = useMemo(
    () => ({
      ...state,
      isLoggedIn: !!state.userdata.jwt,
      isSuperuser: ["admin", "editor"].includes(state.userdata.user?.role),
      favoriteChannelIDs,
      blockedChannelIDs,
      ignoredTopicsSet,
      homeNav,
      isFavorited: (id: string) =>
        state.stagedFavorites[id] === "add" ||
        (favoriteChannelIDs.has(id) && state.stagedFavorites[id] !== "remove"),
      ...actions,
    }),
    [state, favoriteChannelIDs, blockedChannelIDs, ignoredTopicsSet, homeNav, actions],
  );

  const latest = useRef(store);
  const listeners = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    latest.current = store;
    storeNow = store;
    for (const listener of listeners.current) listener();
  }, [store]);
  // The boot script's copy of the favorites' hearts gives way to the store's once it has them, in
  // the same frame, so a heart unfavorited later isn't still colored by it.
  useLayoutEffect(() => {
    if (state.hydrated) document.getElementById(FAVORITE_HEARTS_STYLE_ID)?.remove();
  }, [state.hydrated]);
  const subscription = useMemo(
    () => ({
      get: () => latest.current,
      subscribe: (listener: () => void) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );

  return (
    <StoreSubscription.Provider value={subscription}>
      <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
    </StoreSubscription.Provider>
  );
}

// Part of the store, for a component that renders again only when that part changes (rather than
// with any change, as with useAppState): one rendered many times over, like a video card.
// `select` must return the same value for the same store: a field, or a primitive.
export function useAppSelector<T>(select: (app: any) => T): T {
  const subscription = useContext(StoreSubscription);
  if (!subscription) throw new Error("useAppSelector must be used under AppStateProvider");
  const get = () => select(subscription.get());
  return useSyncExternalStore(subscription.subscribe, get, get);
}

export function useAppState() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useAppState must be used under AppStateProvider");
  return ctx;
}
