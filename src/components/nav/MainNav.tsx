"use client";

import dynamic from "next/dynamic";
import Link from "@/components/common/IntentLink";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import { HomeOrgMultiSelect } from "@/components/common/HomeOrgMultiSelect";
import {
  type HomeNavMode,
  HomeNavSegments,
  type HomeNavSelection,
} from "@/components/nav/HomeNavSegments";
import { useNavUserMenu } from "@/components/nav/NavUserMenu";
import { ConnectedListControls } from "@/components/nav/VideoListTopControls";
import { SearchDropdown } from "@/components/search/SearchDropdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { musicdexURL } from "@/lib/consts";
import { api } from "@/lib/api";
import { readJSON } from "@/lib/browser";
import { CHANNELS_VIEW_KEY, channelsFirstPage, channelsViewOf } from "@/lib/channels-view";
import { type AppBootState, HOME_TABS, type HomeUiState } from "@/lib/cookie-codec";
import { setHomeListControls, useHomeListControls } from "@/lib/home-list-controls";
import { useHasBeenTrue } from "@/lib/hooks";
import { LayoutDashboard, ListVideo, Music, Search, Settings as SettingsIcon } from "@/lib/icons";
import {
  loadAboutSection,
  loadCalendarUsage,
  loadNavUserPanels,
  loadPlaylistPanel,
  loadSearchFilterFields,
  loadSettingsPage,
  preload,
  preloadOnIntent,
  useLoadedModule,
  useWarmWhenSettled,
} from "@/lib/lazy";
import { knownLiveCount, useAppState } from "@/lib/store";
import { hasTopNav } from "@/lib/top-nav";
import { cn } from "@/lib/utils";

const SettingsPage = dynamic(() => loadSettingsPage().then((m) => m.SettingsPage), {
  ssr: false,
});
const AboutSection = dynamic(() => loadAboutSection().then((m) => m.AboutSection), {
  ssr: false,
});
// Only shown in home's Channels mode, so its code (and its select's) loads only there. Not warmed:
// next/dynamic routes its import through a module of its own, and a plain import() of the same
// file was built into a second chunk holding the same code (7KB downloaded twice). A switch to
// the view waits for it as a transition (see openHomeChannels), alongside the view's first page.
const ChannelsNavControls = dynamic(() =>
  import("@/components/channel/ChannelsControls").then((m) => m.ChannelsNavControls),
);

// Starts loading the channels view's first page (as its saved choices pick it), for a switch to
// it from home: what the view waits for as it opens (see ChannelsView in app/home-client).
function loadChannelsFirstPage(app: ReturnType<typeof useAppState>) {
  const first = channelsFirstPage(
    readJSON(CHANNELS_VIEW_KEY, undefined),
    app.selectedHomeOrgs,
    app.currentOrg.name,
    app.settings.clipLangs.join(","),
  );
  for (const path of first?.paths ?? []) void api.channelsAt(path).catch(() => {});
}
const loadSettingsPopover = () => Promise.all([loadSettingsPage(), loadAboutSection()]);

// Nav buttons dip on press even when they open a popup (the Button base skips aria-haspopup).
const NAV_BUTTON_PRESS_CLASS = "active:translate-y-px";

// The home list's controls, for its sort and date (shared with the list, see home-list-controls).
function HomeListNavControls({ tab }: { tab: number }) {
  const { sortBy, toDate } = useHomeListControls();
  return (
    <ConnectedListControls
      tab={tab}
      isActive
      sortBy={sortBy}
      toDate={toDate}
      onSortByChange={(value) => setHomeListControls({ sortBy: value })}
      onToDateChange={(value) => setHomeListControls({ toDate: value })}
    />
  );
}

function homeNavModeFor(tab: number, viewMode: "streams" | "channels"): HomeNavMode {
  if (viewMode === "channels") return "channels";
  if (tab === HOME_TABS.ARCHIVE) return "archive";
  if (tab === HOME_TABS.CLIPS) return "clips";
  return "live-upcoming";
}

// The live count on the Home/Favorites segment: hidden with live streams or until the list has
// loaded, and until the store hydrates, the count the boot cookie gave the server.
function navLiveCount(
  app: ReturnType<typeof useAppState>,
  initialBootState: AppBootState | null | undefined,
) {
  if (app.settings.hideLive) return undefined;
  const isFavPage = app.homeNav.isFavPage;
  if (!app.hydrated) {
    return isFavPage ? initialBootState?.favoritesLiveCount : initialBootState?.homeLiveCount;
  }
  if (isFavPage) return knownLiveCount(app.favoritesLive, app.favoritesLastLiveUpdate);
  // The count the server rendered stays until the page has a list of its own: the store's saved
  // one is older.
  const ownList = app.homeLiveSource === "server" || app.homeLiveSource === "fetched";
  return (
    (ownList ? undefined : initialBootState?.homeLiveCount) ??
    knownLiveCount(app.homeLive, app.homeLastLiveUpdate)
  );
}

// Publishes the nav's height as CSS variables for the pages laid out under it. Pages without the
// nav get 0, as the boot script (app/layout) gives them on a first load, rather than the height
// of the last page that had it.
function useNavHeightVars(
  navRoot: React.RefObject<HTMLDivElement | null>,
  showTopBar: boolean,
  mobileSearchOpen: boolean,
) {
  useLayoutEffect(() => {
    const publish = (total: number, header: number) => {
      document.documentElement.style.setProperty("--nav-total-height", `${total}px`);
      document.documentElement.style.setProperty("--nav-header-height", `${header}px`);
      document.documentElement.style.setProperty("--nav-h", `${header}px`);
    };
    if (!showTopBar) {
      publish(0, 0);
      return;
    }
    const el = navRoot.current;
    if (!el) return;
    const update = () => {
      const total = Math.ceil(el.getBoundingClientRect().height);
      publish(
        total,
        Math.ceil(el.querySelector("header")?.getBoundingClientRect().height || total),
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [navRoot, showTopBar, mobileSearchOpen]);
}

// Home/Favorites/tab segments plus the slot the active list portals its controls into. Until the
// store hydrates, a placeholder copy of the controls holds their space on the streams view.
function NavHomeControls({ initialBootState }: { initialBootState?: AppBootState | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const app = useAppState();
  const isHomePath = pathname === "/";
  const storedHomeNavState = app.homeNav;
  const { hideLive, hideUpcoming } = app.settings;
  // From 960px, with no room for the channels view's controls beside the search, they scroll.
  const stripRef = useRef<HTMLDivElement>(null);
  useEdgeFades(stripRef);
  const homeSelection: HomeNavSelection = isHomePath
    ? {
        fav: storedHomeNavState.isFavPage,
        mode: homeNavModeFor(storedHomeNavState.tab, storedHomeNavState.viewMode),
      }
    : null;
  // The home view's controls are rendered here, with the page, so they hydrate in place: from
  // the view, a portal could only put them here after hydration, in place of a stand-in.
  const homeControls = isHomePath ? storedHomeNavState.viewMode : null;

  function openHome(next: HomeUiState) {
    app.setHomeNav(next);
    if (!isHomePath) router.push("/");
  }

  const openHomeStreams = (fav: boolean) => {
    const tab = pathname === "/" ? storedHomeNavState.tab : HOME_TABS.LIVE_UPCOMING;
    openHome({ viewMode: "streams", isFavPage: fav, tab });
  };

  const openHomeTab = (tab: number) => {
    openHome({
      viewMode: "streams",
      isFavPage: pathname === "/" ? storedHomeNavState.isFavPage : false,
      tab,
    });
  };

  const openHomeChannels = () => {
    const next = {
      viewMode: "channels" as const,
      isFavPage: pathname === "/" ? storedHomeNavState.isFavPage : false,
      tab: pathname === "/" ? storedHomeNavState.tab : HOME_TABS.LIVE_UPCOMING,
    };
    // On home, a transition: React keeps the videos on screen while the view's code and first
    // page load (up to navigationWait's cap), so it appears whole. As an urgent update the page
    // went blank for ~70ms in between (the view suspends up to the page's boundary).
    if (isHomePath) startTransition(() => app.setHomeNav(next));
    else openHome(next);
  };

  return (
    <div
      id="mainNavHomeControls"
      ref={stripRef}
      className={cn(
        "-my-px flex min-w-0 shrink-0 items-center gap-1.5 overflow-x-auto py-px [scrollbar-width:none] [-ms-overflow-style:none] min-[960px]:shrink [&::-webkit-scrollbar]:hidden",
        EDGE_FADES,
      )}
    >
      <HomeNavSegments
        selection={homeSelection}
        hideBoth={hideLive && hideUpcoming}
        hideLive={hideLive}
        liveCount={navLiveCount(app, initialBootState)}
        onHome={() => openHomeStreams(false)}
        onFavorites={() => openHomeStreams(true)}
        onTab={openHomeTab}
        onChannels={openHomeChannels}
        onChannelsIntent={() => loadChannelsFirstPage(app)}
      />
      <div id="mainNavPageControls" className="flex shrink-0 items-center gap-1.5 empty:hidden">
        {homeControls === "streams" ? <HomeListNavControls tab={storedHomeNavState.tab} /> : null}
        {homeControls === "channels" ? (
          <ChannelsNavControls serverView={channelsViewOf(initialBootState?.channelsView)} />
        ) : null}
      </div>
    </div>
  );
}

function PlaylistButton({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations();
  const app = useAppState();
  const playlistCount = app.playlist.length;
  const panelUsed = useHasBeenTrue(open);
  useWarmWhenSettled(loadPlaylistPanel);
  // The panel (which draws the popup) from its loaded module, not through next/dynamic: a lazy
  // component suspends on its first render even when its code is loaded, and React then held the
  // popup back by its 300ms reveal throttle (a press took 440ms to open it on a slow phone).
  const panel = useLoadedModule(loadPlaylistPanel, panelUsed);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="lg"
            aria-label={t("component.mainNav.playlist")}
            title={t("component.mainNav.playlist")}
            className={cn("relative", NAV_BUTTON_PRESS_CLASS)}
            pressHighlight
            selected={open}
            {...preloadOnIntent(loadPlaylistPanel)}
          />
        }
      >
        <ListVideo className="size-4" aria-hidden="true" />
        {playlistCount ? (
          <Badge variant="secondary" className="absolute -right-1 -top-1">
            {playlistCount}
          </Badge>
        ) : null}
      </PopoverTrigger>
      {panel ? <panel.PlaylistPanel open={open} onOpenChange={onOpenChange} /> : null}
    </Popover>
  );
}

function SettingsButton({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations();
  useWarmWhenSettled(loadSettingsPage);
  // The About tab (code and messages) once the popover is open: a press on the tab comes later.
  useEffect(() => {
    if (open) preload(loadAboutSection);
  }, [open]);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="lg"
            aria-label={t("component.mainNav.settings")}
            title={t("component.mainNav.settings")}
            className={NAV_BUTTON_PRESS_CLASS}
            pressHighlight
            selected={open}
            {...preloadOnIntent(loadSettingsPopover)}
          />
        }
      >
        <SettingsIcon className="size-4" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="flex max-h-[min(80dvh,44rem)] w-[min(92vw,26rem)] flex-col overflow-hidden p-0"
      >
        <Tabs defaultValue="settings" className="flex min-h-0 flex-1 flex-col gap-0">
          <div className="flex items-center px-3 py-2">
            <TabsList>
              <TabsTrigger value="settings">{t("component.mainNav.settings")}</TabsTrigger>
              <TabsTrigger value="about">{t("component.mainNav.about")}</TabsTrigger>
            </TabsList>
          </div>
          <Separator />
          <TabsContent value="settings" className="min-h-0 flex-1 overflow-hidden">
            <SettingsPage />
          </TabsContent>
          <TabsContent
            value="about"
            className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]"
          >
            <AboutSection />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}

function UserMenuButton({ userMenu }: { userMenu: ReturnType<typeof useNavUserMenu> }) {
  const app = useAppState();
  const hasUser = !!app.userdata?.user;
  useWarmWhenSettled(loadNavUserPanels);
  // A signed-in user's menu shows the calendar feed's panel too.
  useWarmWhenSettled(loadCalendarUsage, hasUser);
  return (
    <Popover open={userMenu.menuOpen} onOpenChange={userMenu.setMenuOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="lg"
            className={cn(
              "cursor-pointer overflow-hidden",
              NAV_BUTTON_PRESS_CLASS,
              hasUser && "w-9 p-0",
            )}
            pressHighlight
            selected={userMenu.menuOpen}
            aria-label={userMenu.triggerLabel}
            {...preloadOnIntent(loadNavUserPanels)}
          />
        }
      >
        {userMenu.triggerContent}
      </PopoverTrigger>
      {userMenu.content}
    </Popover>
  );
}

// Search (narrow screens), Musicdex (wide screens), multiview, playlist, settings and the user
// menu. Media queries pick the first two, as the server can't know the window's width.
function NavActions({
  mobileSearchOpen,
  onToggleMobileSearch,
  playlistOpen,
  onPlaylistOpenChange,
  settingsOpen,
  onSettingsOpenChange,
  userMenu,
}: {
  mobileSearchOpen: boolean;
  onToggleMobileSearch: () => void;
  playlistOpen: boolean;
  onPlaylistOpenChange: (open: boolean) => void;
  settingsOpen: boolean;
  onSettingsOpenChange: (open: boolean) => void;
  userMenu: ReturnType<typeof useNavUserMenu>;
}) {
  const pathname = usePathname();
  const t = useTranslations();
  const onMultiview = pathname.startsWith("/multiview");
  // The search box (or, on narrow screens, the button that opens it) is in every page's nav.
  useWarmWhenSettled(loadSearchFilterFields);
  return (
    <ButtonGroup>
      <Button
        type="button"
        variant="outline"
        size="lg"
        aria-label={t("component.search.toggleSearch")}
        aria-pressed={mobileSearchOpen || undefined}
        title={t("component.search.toggleSearch")}
        onClick={onToggleMobileSearch}
        className={cn(NAV_BUTTON_PRESS_CLASS, "min-[1200px]:hidden")}
        pressHighlight
        selected={mobileSearchOpen}
      >
        <Search className="size-4" aria-hidden="true" />
      </Button>
      {/* From 1200px, with the search toggle hidden, this is the group's first button. */}
      <Button
        nativeButton={false}
        render={
          <a href={musicdexURL} target="_blank" rel="noopener noreferrer" aria-label="Musicdex" />
        }
        variant="outline"
        size="lg"
        title="Musicdex"
        className={cn(
          NAV_BUTTON_PRESS_CLASS,
          "max-[768px]:hidden min-[1200px]:rounded-l-lg! min-[1200px]:border-l!",
        )}
        pressHighlight
      >
        <Music className="size-4" aria-hidden="true" />
      </Button>
      <Button
        nativeButton={false}
        render={<Link href="/multiview" aria-label={t("component.mainNav.multiview")} />}
        variant="outline"
        size="lg"
        aria-pressed={onMultiview || undefined}
        title={t("component.mainNav.multiview")}
        className={NAV_BUTTON_PRESS_CLASS}
        pressHighlight
        selected={onMultiview}
      >
        <LayoutDashboard className="size-4" aria-hidden="true" />
      </Button>

      <PlaylistButton open={playlistOpen} onOpenChange={onPlaylistOpenChange} />
      <SettingsButton open={settingsOpen} onOpenChange={onSettingsOpenChange} />
      <UserMenuButton userMenu={userMenu} />
    </ButtonGroup>
  );
}

// A strip that scrolls sideways fades its edges where buttons are out of view (EDGE_FADES).
const EDGE_FADES =
  "[--fade-left:#000] [--fade-right:#000] [mask-image:linear-gradient(to_right,var(--fade-left),#000_1.5rem,#000_calc(100%-1.5rem),var(--fade-right))] data-overflow-left:[--fade-left:transparent] data-overflow-right:[--fade-right:transparent]";
function useEdgeFades(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    // The fades are set on the element rather than through state, so showing one renders nothing
    // again; and only once layout is done (a resize observer reports after layout, initially
    // too), since reading sizes right after hydration would force a layout of the whole page.
    const update = () => {
      strip.toggleAttribute("data-overflow-left", strip.scrollLeft > 1);
      strip.toggleAttribute(
        "data-overflow-right",
        strip.scrollLeft < strip.scrollWidth - strip.clientWidth - 1,
      );
    };
    strip.addEventListener("scroll", update, { passive: true });
    // The strip's own size and its contents' (page controls change with the page) both matter.
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    for (const child of Array.from(strip.children)) observer.observe(child);
    return () => {
      strip.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [ref]);
}

// Below 960px everything after the logo (org picker, home controls, actions) sits in one strip
// that scrolls as a whole; its edges fade where buttons are out of view. From 960px the strip
// drops out of the layout: the search bar sits between the home controls and the actions, which
// keep to the right.
function NavScrollStrip({ children }: { children: React.ReactNode }) {
  const stripRef = useRef<HTMLDivElement>(null);
  useEdgeFades(stripRef);
  // The padding keeps count badges clear of the strip's edge.
  return (
    <div
      ref={stripRef}
      className={cn(
        "-my-1.5 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1.5 [scrollbar-width:none] [-ms-overflow-style:none] sm:gap-3 min-[960px]:contents [&::-webkit-scrollbar]:hidden",
        EDGE_FADES,
      )}
    >
      {children}
    </div>
  );
}

export function MainNav({ initialBootState }: { initialBootState?: AppBootState | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const app = useAppState();
  const navRoot = useRef<HTMLDivElement>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const userMenu = useNavUserMenu();

  const showTopBar = hasTopNav(pathname);

  useNavHeightVars(navRoot, showTopBar, mobileSearchOpen);

  useEffect(() => {
    setMobileSearchOpen(false);
  }, [pathname, searchParams]);

  function goHomeFromLogo(e: React.MouseEvent) {
    e.preventDefault();
    const page = app.settings.defaultOpen;
    router.push(page === "multiview" ? "/multiview" : "/");
    void app.reloadCurrentPage({ source: "logo-home", consumed: false, defaultOpen: page });
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }

  if (!showTopBar) return null;

  return (
    <TooltipProvider>
      <div ref={navRoot} className="fixed inset-x-0 top-0 z-40 bg-background pb-1">
        <header className="relative z-10 bg-background">
          <div className="mx-auto flex max-w-[1600px] items-center gap-2 px-5 py-2 sm:gap-3 sm:px-8 lg:px-10 xl:px-12">
            <Link
              href="/"
              onClick={goHomeFromLogo}
              className="flex shrink-0 items-center gap-2 pr-1 text-left no-underline select-none"
            >
              <img
                src="/img/icons/uetchy_logo_morespace-84.png"
                width={28}
                height={28}
                className="h-7 w-7 object-contain"
                alt=""
                // Loaded with the styles rather than queued behind them as images are, so the
                // logo is there by the first paint.
                fetchPriority="high"
              />
              <span className="hidden font-brand text-base font-semibold leading-none tracking-tight text-foreground sm:inline">
                Holodex
              </span>
            </Link>

            <NavScrollStrip>
              <div className="shrink-0 sm:hidden">
                <HomeOrgMultiSelect
                  iconOnly
                  countBadge={false}
                  buttonVariant="outline"
                  className="size-9 p-0 justify-center dark:data-[popup-open]:bg-muted! active:translate-y-0!"
                  buttonPressHighlight
                />
              </div>
              <div className="hidden shrink-0 sm:block">
                <HomeOrgMultiSelect
                  buttonVariant="outline"
                  className="h-9 w-auto min-w-0 max-w-[12rem] min-[960px]:max-w-[18rem] dark:data-[popup-open]:bg-muted! active:translate-y-0!"
                  buttonPressHighlight
                />
              </div>

              <NavHomeControls initialBootState={initialBootState} />

              {/* The search box's width is the screen's to decide, not the page's: it stays where it
                  is, at its size, from page to page and tab to tab, the page's controls taking the
                  room to its left. That is what the rest of the row leaves with the widest of them
                  (the channels view's four tabs): about 60.5rem less than the row, which stops
                  growing at 1600px. Should the row hold more (a long org name, longer labels), it
                  narrows, to 16rem, before the controls' strip scrolls: it shrinks a hundred times
                  faster. Narrower screens get the search button instead. */}
              <div className="ml-auto hidden min-w-64 shrink-100 basis-[clamp(16rem,min(100vw,1600px)_-_60.5rem,40rem)] min-[1200px]:block">
                <SearchDropdown />
              </div>

              <div className="flex shrink-0 items-center min-[960px]:ml-auto min-[1200px]:ml-0">
                <NavActions
                  mobileSearchOpen={mobileSearchOpen}
                  onToggleMobileSearch={() => setMobileSearchOpen((v) => !v)}
                  playlistOpen={playlistOpen}
                  onPlaylistOpenChange={setPlaylistOpen}
                  settingsOpen={settingsOpen}
                  onSettingsOpenChange={setSettingsOpen}
                  userMenu={userMenu}
                />
              </div>
            </NavScrollStrip>
          </div>

          {mobileSearchOpen ? (
            <div className="border-t border-border px-3 py-3 min-[1200px]:hidden">
              <SearchDropdown />
            </div>
          ) : null}
        </header>
      </div>
    </TooltipProvider>
  );
}
