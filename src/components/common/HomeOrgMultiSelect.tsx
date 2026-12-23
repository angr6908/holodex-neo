"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ALL_VTUBERS_ORG, DEFAULT_ORG } from "@/lib/consts";
import { HOME_TABS } from "@/lib/cookie-codec";
import { formatOrgDisplayName } from "@/lib/functions";
import { preloadHomeOrgs } from "@/lib/home-preload";
import { Building, ChevronDown } from "@/lib/icons";
import {
  loadHomeOrgPickerPanel,
  preloadOnIntent,
  useLoadedModule,
  useWarmWhenSettled,
} from "@/lib/lazy";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";

type HomeOrgMultiSelectProps = {
  hideTrigger?: boolean;
  buttonVariant?: string;
  buttonPressHighlight?: boolean;
  iconOnly?: boolean;
  // Show the number of selected orgs as a badge when there are two or more.
  countBadge?: boolean;
  emptySelectionLabel?: string;
  clearSelectionLabel?: string;
  fallbackSelection?: string[];
  selectedNamesOverride?: string[] | null;
  manualApply?: boolean;
  className?: string;
  onApply?: (value: string[]) => void;
};

const preferredOrgNames = [
  DEFAULT_ORG,
  "Nijisanji",
  "VSpo",
  "Neo-Porte",
  "774inc",
  "Aogiri Highschool",
  "Varium",
  "MillionProduction",
  "Mixstgirls",
  "Phase Connect",
  "KAMITSUBAKI",
  "RK Music",
  "Riot Music",
  "REJECT",
  "Independents",
];

const NO_NAMES: string[] = [];

// The org icon plus, with `showCount`, a badge with the number of orgs: in the corner of an
// icon-only trigger, or in place of a full trigger's label.
function OrgTriggerContent({
  iconOnly,
  count,
  showCount,
  label,
}: {
  iconOnly: boolean;
  count: number;
  showCount: boolean;
  label: string;
}) {
  if (iconOnly)
    return (
      <>
        <Building className="size-4" />
        {showCount ? (
          <Badge variant="outline" className="absolute -right-1 -top-1">
            {count}
          </Badge>
        ) : null}
      </>
    );
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <Building className="size-4 shrink-0" />
        {showCount ? (
          <Badge variant="outline">{count}</Badge>
        ) : (
          <span className="truncate">{label}</span>
        )}
      </span>
      <ChevronDown className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
    </>
  );
}

export function HomeOrgMultiSelect({
  hideTrigger = false,
  buttonVariant = "secondary",
  buttonPressHighlight,
  iconOnly = false,
  countBadge = true,
  emptySelectionLabel = ALL_VTUBERS_ORG,
  clearSelectionLabel = ALL_VTUBERS_ORG,
  fallbackSelection = [],
  selectedNamesOverride = null,
  manualApply = false,
  className = "",
  onApply,
}: HomeOrgMultiSelectProps) {
  const app = useAppState();
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draftSelectedNames, setDraftSelectedNames] = useState<string[]>([]);
  const draftSelectedNamesRef = useRef<string[]>([]);
  const allVtubersLabel = t("component.search.allVtubers");
  // The picker opens once its panel's code is there, whole (see useLoadedModule).
  const picker = useLoadedModule(loadHomeOrgPickerPanel, open);
  useWarmWhenSettled(loadHomeOrgPickerPanel);

  const formatSelectionLabel = useCallback(
    (name: string) => (name === ALL_VTUBERS_ORG ? allVtubersLabel : formatOrgDisplayName(name)),
    [allVtubersLabel],
  );

  const { fetchOrgs } = app;
  const orgCount = app.orgs.length;
  useEffect(() => {
    if (!orgCount) void fetchOrgs();
  }, [orgCount, fetchOrgs]);

  const orgs = useMemo(
    () => (app.orgs || []).filter((org) => org.name !== ALL_VTUBERS_ORG),
    [app.orgs],
  );
  const selectedNames: string[] = selectedNamesOverride || app.selectedHomeOrgs || NO_NAMES;
  const workingSelectedNames = open ? draftSelectedNames : selectedNames;
  const selectedSet = useMemo(() => new Set(workingSelectedNames), [workingSelectedNames]);
  const quickSelectOrgNames = useMemo(() => {
    const available = new Set(orgs.map((org) => org.name));
    return preferredOrgNames.filter((name) => available.has(name));
  }, [orgs]);
  const showQuickSelectAll = fallbackSelection.length === 0;
  const filteredOrgs = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return orgs;
    return orgs.filter((org) =>
      [org.name, org.short, org.name_jp]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }, [orgs, search]);

  const triggerLabel = useMemo(() => {
    if (selectedNames.length === 0) {
      return emptySelectionLabel === ALL_VTUBERS_ORG ? allVtubersLabel : emptySelectionLabel;
    }
    if (selectedNames.length === 1) return formatSelectionLabel(selectedNames[0]);
    return t("component.search.selectedOrgCount", { count: selectedNames.length });
  }, [selectedNames, emptySelectionLabel, allVtubersLabel, t, formatSelectionLabel]);
  // Two or more orgs show as a count (a badge unless turned off); the label names the count for
  // screen readers.
  const multipleSelected = selectedNames.length > 1;
  const showCountBadge = countBadge && multipleSelected;

  const clearLabel =
    clearSelectionLabel === ALL_VTUBERS_ORG ? allVtubersLabel : clearSelectionLabel;

  function applySelection(nextRaw: string[]) {
    const nextSelection = [...new Set(nextRaw)];
    const prevSelection = [...selectedNames];
    const changed =
      nextSelection.length !== prevSelection.length ||
      nextSelection.some((name, index) => name !== prevSelection[index]);
    if (!changed) return;
    if (manualApply) onApply?.(nextSelection);
    else app.setSelectedHomeOrgs(nextSelection);
  }

  // The ref mirrors the draft for handlers that read it right after updating.
  function setDraftSelection(next: string[] | ((prev: string[]) => string[])) {
    const value = typeof next === "function" ? next(draftSelectedNamesRef.current) : next;
    draftSelectedNamesRef.current = value;
    setDraftSelectedNames(value);
    // Home applies the selection as the picker closes: its lists start loading now.
    if (!manualApply)
      preloadHomeOrgs(value, app.homeNav?.tab ?? HOME_TABS.LIVE_UPCOMING, app.settings.clipLangs);
  }

  async function openSelector() {
    if (!app.orgs.length) await app.fetchOrgs();
    const nextDraft = selectedNames.length ? [...selectedNames] : [...fallbackSelection];
    draftSelectedNamesRef.current = nextDraft;
    setDraftSelectedNames(nextDraft);
    setSearch("");
    setOpen(true);
  }

  function closeSelector(nextOpen: boolean) {
    if (nextOpen) {
      void openSelector();
      return;
    }
    applySelection(draftSelectedNamesRef.current);
    setOpen(false);
    setSearch("");
  }

  // An org pointed at in the picker starts loading before it's picked: a list the server doesn't
  // have yet takes the API 1-2s (picking it would start it too, see setDraftSelection).
  function preloadOrg(name: string) {
    if (!manualApply && !draftSelectedNamesRef.current.includes(name))
      preloadHomeOrgs([name], app.homeNav?.tab ?? HOME_TABS.LIVE_UPCOMING, app.settings.clipLangs);
  }

  function toggleName(name: string) {
    setDraftSelection((prev) =>
      prev.includes(name) ? prev.filter((value) => value !== name) : [...prev, name],
    );
  }

  function clearSelection() {
    setDraftSelection([...fallbackSelection]);
  }

  if (hideTrigger) return null;

  return (
    <Popover open={open && !!picker} onOpenChange={closeSelector}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant={buttonVariant as any}
            pressHighlight={buttonPressHighlight}
            aria-label={multipleSelected ? triggerLabel : undefined}
            {...preloadOnIntent(loadHomeOrgPickerPanel)}
            className={cn(
              "justify-between transition-colors",
              className,
              showCountBadge && iconOnly && "relative",
              selectedNames.length > 0 && buttonVariant !== "outline" && "bg-muted dark:bg-muted",
            )}
          />
        }
      >
        <OrgTriggerContent
          iconOnly={iconOnly}
          count={selectedNames.length}
          showCount={showCountBadge}
          label={triggerLabel}
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        positionMethod="fixed"
        initialFocus={false}
        className="w-[min(92vw,26.5rem)] p-0"
      >
        {picker ? (
          <picker.HomeOrgPickerPanel
            search={search}
            onSearch={setSearch}
            showClearChip={showQuickSelectAll}
            selectedNames={workingSelectedNames}
            selectedSet={selectedSet}
            quickSelectNames={quickSelectOrgNames}
            orgs={filteredOrgs}
            clearLabel={clearLabel}
            onToggle={toggleName}
            onIntent={preloadOrg}
            onClear={clearSelection}
            onApply={() => closeSelector(false)}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
