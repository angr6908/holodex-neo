export const APP_BOOT_COOKIE = "holodex-neo-app";
// The boot script's style coloring favorite channels' hearts until the store has read them.
export const FAVORITE_HEARTS_STYLE_ID = "boot-favorite-hearts";
export const HOME_STATE_COOKIE = "holodex-neo-home";
export const HOME_STATE_STORAGE_KEY = "holodex-home-state";

export const HOME_TABS = Object.freeze({ LIVE_UPCOMING: 0, ARCHIVE: 1, CLIPS: 2 });

export type AppBootState = {
  isMobile?: boolean;
  windowWidth?: number;
  // The viewport's height, for how many cards a list renders first (see initialLiveWindow).
  windowHeight?: number;
  // The channels view's saved choices (see ChannelsPage), for the server to render it with.
  channelsView?: unknown;
  // The browser's time zone, which the server renders times in (see lib/clock).
  timeZone?: string;
  currentOrg?: { name: string; short?: string; [key: string]: any };
  selectedHomeOrgs?: string[];
  orgFavorites?: any[];
  currentGridSize?: number;
  homeLiveCount?: number;
  favoritesLiveCount?: number;
  // Whether the user hides channels, topics or groups, which the server can't filter lists by.
  filtersVideos?: boolean;
  // Whether multiview has a layout saved (in localStorage), which it opens to.
  multiviewLayout?: boolean;
  // The signed-in user's name, which the TL tools' setup dialogs show when they open.
  username?: string;
  settings?: {
    lang?: string;
    clipLangs?: string[];
    defaultOpen?: "home" | "favorites" | "multiview";
    homeViewMode?: "grid" | "list" | "denseList";
    scrollMode?: boolean;
    hideUpcoming?: boolean;
    hideLive?: boolean;
    darkMode?: boolean;
    followSystemTheme?: boolean;
    // What video cards show, so cards the server renders are the ones the browser would.
    useEnglishName?: boolean;
    hideThumbnail?: boolean;
    redirectMode?: boolean;
    liveTlLang?: string;
    hidePlaceholder?: boolean;
    hideMissing?: boolean;
    hideCollabStreams?: boolean;
    // Whether the watch page's toolbar shows danmaku on, and its player draws them.
    archiveDanmaku?: boolean;
    // Settings' switch for merging repeated danmaku, so it renders as set.
    danmakuMerge?: boolean;
    // Which chat replay the watch page's chat panel names and shows (see ArchiveChat).
    chatReplayMode?: "top" | "live";
  };
};

// The settings the boot cookie carries (written by the inline boot script and the store).
export const BOOT_SETTING_KEYS = [
  "lang",
  "clipLangs",
  "defaultOpen",
  "homeViewMode",
  "scrollMode",
  "hideUpcoming",
  "hideLive",
  "darkMode",
  "followSystemTheme",
  "useEnglishName",
  "hideThumbnail",
  "redirectMode",
  "liveTlLang",
  "hidePlaceholder",
  "hideMissing",
  "hideCollabStreams",
  "archiveDanmaku",
  "danmakuMerge",
  "chatReplayMode",
] as const satisfies readonly (keyof NonNullable<AppBootState["settings"]>)[];

// Whether settings hide some videos by channel, topic or group (see makeVideoFilter).
export function settingsFilterVideos(settings: {
  blockedChannels?: unknown[];
  ignoredTopics?: unknown[];
  hiddenGroups?: Record<string, unknown[]>;
}) {
  return !!(
    settings.blockedChannels?.length ||
    settings.ignoredTopics?.length ||
    Object.values(settings.hiddenGroups || {}).some((groups) => groups?.length)
  );
}

export type HomeUiState = {
  viewMode?: "streams" | "channels";
  isFavPage?: boolean;
  tab?: number;
};

export function encodeCookieJson(value: unknown) {
  try {
    return encodeURIComponent(JSON.stringify(value));
  } catch {
    return "";
  }
}

function decodeCookieJson<T>(value?: string | null): T | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(value));
    return parsed !== null && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export const decodeAppBootCookie = (v?: string | null) => decodeCookieJson<AppBootState>(v);

// Where multiview saves its state (see multiview-store).
export const MULTIVIEW_STORAGE_KEY = "holodex-v2-multiview";

// Whether multiview has a layout saved, for the boot cookie.
export function storedMultiviewLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(MULTIVIEW_STORAGE_KEY) || "{}");
    return Array.isArray(saved?.layout) && saved.layout.length > 0;
  } catch {
    return false;
  }
}

// Updates fields of the boot cookie in place, for state the app's store doesn't hold.
export function patchBootCookie(patch: Partial<AppBootState>) {
  const current = document.cookie.match(new RegExp(`(?:^|; )${APP_BOOT_COOKIE}=([^;]*)`))?.[1];
  const enc = encodeCookieJson({ ...decodeAppBootCookie(current), ...patch });
  if (enc) document.cookie = `${APP_BOOT_COOKIE}=${enc}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
export const decodeHomeStateCookie = (v?: string | null) => decodeCookieJson<HomeUiState>(v);
