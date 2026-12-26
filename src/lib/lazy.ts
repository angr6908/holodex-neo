import { useEffect, useSyncExternalStore } from "react";
import { runWhenSettled } from "@/lib/idle";

// UI that isn't on the first screen (popovers, dialogs, menus, other views), split out of the
// startup bundle: each is loaded where it renders (via next/dynamic) and, once the page has
// settled, warmed so it opens without waiting for its code, where the page can open it (see
// useWarmWhenSettled).

export const loadSettingsPage = () => import("@/components/setting/SettingsPage");
// The About panel's messages come with its code: pages aren't given them (see i18n-sections).
export const loadAboutSection = () =>
  Promise.all([import("@/components/setting/AboutSection"), loadAboutMessages()]).then(
    ([module]) => module,
  );

// The About panel's messages for the page's language (its locale cookie, which the server's
// messages follow), by language, so a change of language loads them again. Each promise is marked
// settled once it is, so use() reads it without suspending.
type Settling<T> = Promise<T> & { status?: "fulfilled"; value?: T };
const aboutMessages = new Map<string, Settling<Record<string, any>>>();
export function loadAboutMessages(): Promise<Record<string, any>> {
  const lang = document.cookie.match(/(?:^|; )locale=([^;]*)/)?.[1] || "en";
  let request = aboutMessages.get(lang);
  if (!request) {
    const loading: Settling<Record<string, any>> = fetch(`/i18n/about?lang=${lang}`).then(
      (response) => {
        if (!response.ok) throw new Error(`About messages: ${response.status}`);
        return response.json();
      },
    );
    request = loading;
    aboutMessages.set(lang, loading);
    loading.then(
      (value) => Object.assign(loading, { status: "fulfilled", value }),
      () => aboutMessages.delete(lang),
    );
  }
  return request;
}
export const loadPlaylistPanel = () => import("@/components/nav/PlaylistPanel");
export const loadCalendarUsage = () => import("@/components/nav/CalendarUsage");
export const loadCalendar = () => import("@/components/ui/calendar");
export const loadReportDialog = () => import("@/components/app/ReportDialog");
export const loadVideoCardMenu = () => import("@/components/common/VideoCardMenu");
// Only search results show comments, so their code isn't warmed on every page.
export const loadComment = () => import("@/components/video/Comment");
export const loadSearchFilterFields = () => import("@/components/search/SearchFilterFields");
export const loadVideoListFilters = () => import("@/components/video/VideoListFilters");
export const loadHomeOrgPickerPanel = () => import("@/components/common/HomeOrgPickerPanel");
export const loadNavUserPanels = () => import("@/components/nav/NavUserPanels");
// The watch page's parts only some visits show: the script upload dialog, the editors' quick
// editor and a playlist. With them, Base UI's select, combobox and the cards' menu loaded with
// every watch page.
export const loadUploadScript = () => import("@/components/tl/UploadScript");
export const loadWatchQuickEditor = () => import("@/components/watch/WatchQuickEditor");
export const loadWatchPlaylist = () => import("@/components/watch/WatchPlaylist");
// Danmaku draw nothing until playback brings a message, so their code comes as the player starts,
// not with every watch page: only where they can fly (not Twitch or members-only) and are on (as
// they are unless turned off). A past stream's or a live one's.
export const loadArchiveDanmaku = () => import("@/components/chat/ArchiveDanmaku");
export const loadLiveDanmaku = () => import("@/components/chat/LiveDanmaku");
export const loadLiveTranslationsSettingDialog = () =>
  import("@/components/chat/LiveTranslationsSettingDialog");


// Modules that have loaded, by loader, for useLoadedModule to render them in the same frame.
const loadedModules = new Map<() => Promise<unknown>, unknown>();
const loadListeners = new Set<() => void>();
const track = <T>(load: () => Promise<T>) =>
  load().then((mod) => {
    if (!loadedModules.has(load)) {
      loadedModules.set(load, mod);
      for (const listener of loadListeners) listener();
    }
    return mod;
  });
const subscribeToLoads = (listener: () => void) => {
  loadListeners.add(listener);
  return () => {
    loadListeners.delete(listener);
  };
};
const noSubscription = () => () => {};

// A loader's module once it has loaded, else null, starting the load when `wanted`. For a popup
// that should open whole: it stays closed until its code is there (normally already, see
// useWarmWhenSettled), rather than opening empty or in parts. Only a component that
// wants its module listens for it, so the page's warming renders nothing again; and a load that
// failed, retried by any later load (pointing at the trigger, say), still opens the popup.
export function useLoadedModule<T>(load: () => Promise<T>, wanted: boolean): T | null {
  const mod = useSyncExternalStore(
    wanted ? subscribeToLoads : noSubscription,
    () => (loadedModules.get(load) as T | undefined) ?? null,
    () => null,
  );
  useEffect(() => {
    if (wanted && !mod) void track(load).catch(() => {});
  }, [wanted, mod, load]);
  return mod;
}

// Starts loading a module now: for what opens from inside a popup that has just opened (the report
// dialog from a card's menu), which a press can't reach in less time than it takes to load.
export const preload = (load: () => Promise<unknown>) => void track(load).catch(() => {});

// Starts loading a popup's code when its trigger is pointed at or focused, in case it is opened
// before the page has warmed it.
export const preloadOnIntent = (load: () => Promise<unknown>) => {
  const start = () => preload(load);
  return { onPointerEnter: start, onFocus: start };
};

// Warms a popup's or view's code once the page has settled, called where its trigger renders, so
// only what this page can open is loaded. Warming every one on every page cost 176–203KB of
// scripts on each first visit, mostly for what the page couldn't open (home's Channels view on a
// watch page) or what opens only from inside another popup (warmed when that one opens, see
// preload). The same loads ran either way where the page shows their triggers.
const toWarm = new Set<() => Promise<unknown>>();
let warmScheduled = false;
function warmWhenSettled(load: () => Promise<unknown>) {
  if (loadedModules.has(load)) return;
  toWarm.add(load);
  if (warmScheduled) return;
  warmScheduled = true;
  runWhenSettled(() => {
    warmScheduled = false;
    for (const each of toWarm) preload(each);
    toWarm.clear();
  }, 1000);
}
export function useWarmWhenSettled(load: () => Promise<unknown>, wanted = true) {
  useEffect(() => {
    if (wanted) warmWhenSettled(load);
  }, [load, wanted]);
}
