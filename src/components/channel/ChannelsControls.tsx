"use client";

import { useTranslations } from "next-intl";
import { useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CHANNELS_TABS,
  CHANNELS_VIEW_KEY,
  type ChannelsOrgScope,
  type ChannelsViewState,
  channelSortOptions,
  channelsOrgScope,
  channelsViewOf,
  DEFAULT_CHANNEL_SORT,
  DEFAULT_CHANNELS_VIEW,
  pickChannelSort,
} from "@/lib/channels-view";
import { patchBootCookie } from "@/lib/cookie-codec";
import { ArrowDown, Ban, Clapperboard, Heart, LayoutGrid, List, Radio } from "@/lib/icons";
import { useAppSelector } from "@/lib/store";
import { useStoredState } from "@/lib/stored-state";
import { cn } from "@/lib/utils";

// The channels view's controls, which the nav shows (see ChannelsNavControls), in a module of their
// own so the nav has them without the view's code.

const NAV_SELECT_TRIGGER_CLASS =
  "active:translate-y-px data-[popup-open]:bg-muted! data-[popup-open]:text-foreground!";

export type LabelledSort = { text: string; value: string; query_value: Record<string, any> };

// A category's sorts with their labels.
export function useChannelSortOptions(category: number, scope: ChannelsOrgScope) {
  const t = useTranslations();
  const { singleOrg, multiOrg, allVtubers } = scope;
  return useMemo<LabelledSort[]>(
    () =>
      channelSortOptions(category, { singleOrg, multiOrg, allVtubers }).map((o) => ({
        text: t(o.label),
        value: o.value,
        query_value: o.query_value,
      })),
    [t, category, singleOrg, multiOrg, allVtubers],
  );
}

// The view's choices (category, sort, grid or list), saved in the browser and mirrored into the
// boot cookie for the server, with their setters: for the view's list (see ChannelsPage) and its
// controls in the nav (see ChannelsNavControls), each in step with the other. `serverView` is the
// boot cookie's, for the server and hydration.
export function useChannelsView(serverView?: ChannelsViewState) {
  const selectedHomeOrgs = useAppSelector((app) => app.selectedHomeOrgs);
  const currentOrgName = useAppSelector((app) => app.currentOrg.name);
  const [state, setStoredState] = useStoredState<ChannelsViewState>(
    CHANNELS_VIEW_KEY,
    DEFAULT_CHANNELS_VIEW,
    undefined,
    serverView && channelsViewOf(serverView),
  );
  const setState = useCallback(
    (update: (prev: ChannelsViewState) => ChannelsViewState) =>
      setStoredState((prev) => {
        const next = update(prev);
        patchBootCookie({ channelsView: next });
        return next;
      }),
    [setStoredState],
  );
  const scope = channelsOrgScope(selectedHomeOrgs, currentOrgName);
  const category = state.category;
  const sortValue = state.sort[category];
  const sortOptions = useChannelSortOptions(category, scope);
  const currentSort = pickChannelSort(sortOptions, sortValue);
  const setCategory = useCallback(
    (v: number) => setState((p) => ({ ...p, category: v })),
    [setState],
  );
  const setSort = useCallback(
    (v: string) =>
      setState((p) => ({
        ...p,
        sort: {
          ...p.sort,
          [p.category]: sortOptions.find((o) => o.value === v) ? v : DEFAULT_CHANNEL_SORT,
        },
      })),
    [sortOptions, setState],
  );
  const setCardView = useCallback(
    (v: boolean) => setState((p) => ({ ...p, cardView: { ...p.cardView, [p.category]: v } })),
    [setState],
  );
  return {
    scope,
    category,
    sortValue,
    cardView: !!state.cardView[category],
    sortOptions,
    currentSort,
    setCategory,
    setSort,
    setCardView,
  };
}

// The view's category tabs, in the nav: rendered there with the page, they hydrate in place. Its
// sort and layout are the list's own (ChannelsSortControls, above it), as the nav keeps one size
// of controls beside its search box from view to view (see MainNav's search).
export function ChannelsNavControls({ serverView }: { serverView?: ChannelsViewState }) {
  const view = useChannelsView(serverView);
  return <ChannelsCategoryTabs category={view.category} onCategory={view.setCategory} />;
}

export function ChannelsCategoryTabs({
  category,
  onCategory,
}: {
  category: number;
  onCategory: (value: number) => void;
}) {
  const t = useTranslations();
  const tabOpts = useMemo(
    () => [
      { value: CHANNELS_TABS.VTUBER, label: t("views.channels.tabs.Vtuber"), icon: Radio },
      { value: CHANNELS_TABS.SUBBER, label: t("views.channels.tabs.Subber"), icon: Clapperboard },
      { value: CHANNELS_TABS.FAVORITES, label: t("views.channels.tabs.Favorites"), icon: Heart },
      { value: CHANNELS_TABS.BLOCKED, label: t("views.channels.tabs.Blocked"), icon: Ban },
    ],
    [t],
  );
  return (
    <ButtonGroup className="shrink-0">
      {tabOpts.map((tab) => {
        const Icon = tab.icon;
        return (
          <Button
            key={tab.value}
            type="button"
            variant="outline"
            size="lg"
            title={tab.label}
            aria-label={tab.label}
            aria-pressed={category === tab.value}
            selected={category === tab.value}
            onClick={() => onCategory(tab.value)}
          >
            <Icon className="size-4" />
            <span className="sr-only">{tab.label}</span>
          </Button>
        );
      })}
    </ButtonGroup>
  );
}

// The sort picker and the grid/list toggle, over the list (not for Blocked, which has neither).
export function ChannelsSortControls({
  sortValue,
  sortOptions,
  ascending,
  onSort,
  cardView,
  onCardView,
}: {
  sortValue: string;
  sortOptions: LabelledSort[];
  ascending: boolean;
  onSort: (value: string) => void;
  cardView: boolean;
  onCardView: (value: boolean) => void;
}) {
  const t = useTranslations();
  return (
    <Select value={sortValue} onValueChange={onSort}>
      <ButtonGroup className="shrink-0">
        <SelectTrigger buttonLike className={cn("min-w-0", NAV_SELECT_TRIGGER_CLASS)}>
          <SelectValue />
        </SelectTrigger>
        <ButtonGroupText
          className={cn("px-2 text-muted-foreground opacity-40", ascending && "[&_svg]:rotate-180")}
        >
          <ArrowDown className="h-4 w-4" />
        </ButtonGroupText>
        <Button
          type="button"
          variant="outline"
          size="lg"
          title={t("views.settings.gridSizeLabel")}
          onClick={() => onCardView(!cardView)}
        >
          {cardView ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
        </Button>
      </ButtonGroup>
      <SelectContent>
        {sortOptions.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
