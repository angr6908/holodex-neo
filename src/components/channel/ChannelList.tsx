"use client";

import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ChannelCard } from "@/components/channel/ChannelCard";
import { ChannelImg } from "@/components/channel/ChannelImg";
import { ChannelInfo } from "@/components/channel/ChannelInfo";
import { ChannelSocials } from "@/components/channel/ChannelSocials";
import { SectionPanel } from "@/components/common/SectionPanel";
import { Button } from "@/components/ui/button";
import { Item } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import * as icons from "@/lib/icons";
import { Eye, EyeOff } from "@/lib/icons";
import { useAppState } from "@/lib/store";
import { cn, getBreakpoint } from "@/lib/utils";

// A long list (the channels view's pages are 100) renders the channels that fill the screen and
// the lookahead below it, then more as it scrolls: each card is a dozen components (its social
// links' tooltips), and rendering, or hydrating, a hundred of them was most of the view's load.
// The rest is a spacer of about their height, so the list's own loader (see GenericListLoader)
// goes on to its next page only once this one is shown. Rows are estimated a little short, so the
// first window errs towards a row more.
const WINDOW_LOOKAHEAD_PX = 600;
const COLUMNS = { xs: 1, sm: 2, md: 3, lg: 4, xl: 5 };

function useChannelWindow(
  windowKey: string | undefined,
  total: number,
  rowHeight: number,
  columns: number,
  windowHeight: number,
) {
  const initial = (Math.ceil((windowHeight + WINDOW_LOOKAHEAD_PX) / rowHeight) + 1) * columns;
  const [limit, setLimit] = useState(initial);
  // A new list starts from the first window again. (Adjusted during render.)
  const [shownKey, setShownKey] = useState(windowKey);
  if (shownKey !== windowKey) {
    setShownKey(windowKey);
    setLimit(initial);
  }
  const spacer = useRef<HTMLDivElement | null>(null);
  const windowed = !!windowKey && limit < total;
  useEffect(() => {
    const el = spacer.current;
    if (!windowed || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setLimit((l) => l + columns * 8);
      },
      { rootMargin: `${WINDOW_LOOKAHEAD_PX}px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [windowed, limit, columns]);
  return {
    limit: windowKey ? limit : Infinity,
    spacer: windowed ? (
      <div
        ref={spacer}
        aria-hidden="true"
        className="h-(--rest-height)"
        style={
          {
            "--rest-height": `${Math.ceil((total - limit) / columns) * rowHeight}px`,
          } as CSSProperties
        }
      />
    ) : null,
  };
}

export function ChannelList({
  channels: channelsProp,
  cardView = false,
  includeVideoCount = false,
  grouped = false,
  groupKey = "group",
  loading = false,
  windowKey,
}: {
  channels: any[];
  cardView?: boolean;
  includeVideoCount?: boolean;
  grouped?: boolean;
  groupKey?: string;
  loading?: boolean;
  // Renders the list in windows (see useChannelWindow), starting again when the key changes.
  windowKey?: string;
}) {
  const t = useTranslations();
  const app = useAppState();
  // Pages of an infinite list can overlap; show each channel once (they're keyed by id).
  const channels = useMemo(() => {
    const seen = new Set<string>();
    return (channelsProp || []).filter((c) => {
      if (!c?.id || seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
  }, [channelsProp]);
  const isXs = app.windowWidth <= 420;
  const columns = cardView ? COLUMNS[getBreakpoint(app.windowWidth)] : 1;
  const { limit, spacer } = useChannelWindow(
    windowKey,
    channels.length,
    cardView ? 220 : isXs ? 96 : 70,
    columns,
    app.windowHeight,
  );
  const panelClass = "overflow-hidden rounded-xl border border-border/60 bg-card/50";

  const isHidden = (g: string) =>
    app.settings.hiddenGroups?.[app.currentOrg.name]?.includes(g.toLowerCase()) ?? false;

  const channelsByGroup = (() => {
    const groups: any[] = [];
    let last = "";
    channels.forEach((c) => {
      const g = c?.[groupKey] || "Other";
      if (g !== last) {
        groups.push({
          title: g,
          items: [],
          allFavorited: true,
          hide: isHidden(g),
          org: app.currentOrg.name,
        });
        last = g;
      }
      const cur = groups[groups.length - 1];
      cur.items.push(c);
      if (!app.isFavorited(c.id)) cur.allFavorited = false;
    });
    return groups;
  })();

  function toggleFavAll(i: number) {
    if (!app.isLoggedIn) return;
    const allFav = channelsByGroup[i].allFavorited;
    channelsByGroup[i].items.forEach((c: any) => {
      if ((!app.isFavorited(c.id) && !allFav) || (app.isFavorited(c.id) && allFav))
        app.toggleFavorite(c.id);
    });
  }

  function toggleGroup(g: any) {
    const name = `${g.title}`.toLowerCase();
    const hg = { ...app.settings.hiddenGroups };
    hg[g.org] = [...(hg[g.org] || [])];
    const i = hg[g.org].findIndex((x: string) => x.toLowerCase() === name);
    if (i >= 0) hg[g.org].splice(i, 1);
    else hg[g.org].push(name);
    app.patchSettings({ hiddenGroups: hg });
  }

  const renderChannelItem = (channel: any) =>
    !channel ? null : (
      <Item className="flex items-center gap-3 rounded-none px-4 py-2.5 transition-colors hover:bg-muted/30">
        <div className="shrink-0">
          <ChannelImg channel={channel} size={48} />
        </div>
        <ChannelInfo channel={channel} includeVideoCount={includeVideoCount}>
          {isXs ? (
            <ChannelSocials channel={channel} className="mt-1 justify-start p-0" showDelete />
          ) : null}
        </ChannelInfo>
        {!isXs ? <ChannelSocials channel={channel} className="shrink-0" showDelete /> : null}
      </Item>
    );

  const renderCardGrid = (items: any[], className?: string) => (
    <div
      className={cn("grid grid-cols-by-width gap-2", className)}
      style={
        {
          "--cols-xs": 1,
          "--cols-sm": 2,
          "--cols-md": 3,
          "--cols-lg": 4,
          "--cols-xl": 5,
        } as CSSProperties
      }
    >
      {items.map((c: any) => (
        <div key={c.id} className={cn("h-full", c.inactive && "opacity-50")}>
          <ChannelCard channel={c} />
        </div>
      ))}
    </div>
  );

  // Same SectionPanel shell as the watch-page sections, so list and grid groups read
  // identically: title trigger, member count, hide toggle, favorite-all.
  const renderGroup = (g: any, i: number, content: ReactNode) => (
    <SectionPanel
      // Runs of one group can repeat in an unsorted list, so the first member disambiguates.
      key={`${g.title}:${g.items[0].id}`}
      title={g.title}
      count={g.items.length}
      actions={
        <>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title={
              g.hide
                ? t("component.channelList.enableGroupDisplay")
                : t("component.channelList.disableGroupDisplay")
            }
            onClick={() => toggleGroup(g)}
          >
            {g.hide ? <EyeOff className="size-4 text-primary" /> : <Eye className="size-4" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8"
            title={
              !app.isLoggedIn
                ? t("component.channelList.signInToFavorite")
                : g.allFavorited
                  ? t("component.channelList.unfavoriteAllInGroup")
                  : t("component.channelList.favoriteAllInGroup")
            }
            onClick={() => toggleFavAll(i)}
          >
            <icons.Heart
              className={cn("size-4", g.allFavorited && app.isLoggedIn && "text-primary")}
            />
            {t("views.search.type.all")}
          </Button>
        </>
      }
    >
      {content}
    </SectionPanel>
  );

  if (grouped) {
    // Groups keep their counts from the whole list; their members show as the window reaches them.
    let budget = limit;
    return (
      <>
        <div className="flex flex-col gap-3">
          {channelsByGroup.map((g, i) => {
            if (budget <= 0) return null;
            const items = g.items.slice(0, budget);
            budget -= items.length;
            return renderGroup(
              g,
              i,
              cardView
                ? renderCardGrid(items, "p-3")
                : items.map((c: any, j: number) => (
                    <div key={c.id}>
                      {j > 0 ? <Separator /> : null}
                      <div className={c.inactive ? "opacity-50" : undefined}>
                        {renderChannelItem(c)}
                      </div>
                    </div>
                  )),
            );
          })}
        </div>
        {spacer}
      </>
    );
  }

  const shown = limit < channels.length ? channels.slice(0, limit) : channels;

  if (cardView)
    return (
      <>
        {renderCardGrid(shown)}
        {spacer}
      </>
    );

  if (channels.length > 0)
    return (
      <>
        <div className={panelClass}>
          {shown.map((c, i) => (
            <div key={c.id}>
              {i > 0 ? <Separator /> : null}
              <div className={c.inactive ? "opacity-50" : undefined}>{renderChannelItem(c)}</div>
            </div>
          ))}
        </div>
        {spacer}
      </>
    );

  if (loading)
    return (
      <div className={panelClass}>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((i) => (
          <div key={i}>
            {i > 1 ? <Separator /> : null}
            <div className="flex items-center gap-3 px-4 py-2.5">
              <Skeleton className="size-12 shrink-0 rounded-full" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3 w-3/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );

  return null;
}
