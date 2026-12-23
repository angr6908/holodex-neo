"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { formatOrgDisplayName } from "@/lib/functions";
import { intentHandlers } from "@/lib/intent";
import { RotateCcw } from "@/lib/icons";

// The org picker's popup (see HomeOrgMultiSelect), in a module of its own: its code loads once the
// page has settled instead of with every page's first load.
// (Loaded by loadHomeOrgPickerPanel.)
export function HomeOrgPickerPanel({
  search,
  onSearch,
  showClearChip,
  selectedNames,
  selectedSet,
  quickSelectNames,
  orgs,
  clearLabel,
  onToggle,
  onIntent,
  onClear,
  onApply,
}: {
  search: string;
  onSearch: (value: string) => void;
  // Whether the quick picks start with a chip that clears the selection.
  showClearChip: boolean;
  selectedNames: string[];
  selectedSet: Set<string>;
  quickSelectNames: string[];
  orgs: { name: string }[];
  clearLabel: string;
  onToggle: (name: string) => void;
  // An org about to be picked (pointed at, pressed): its lists can start loading.
  onIntent?: (name: string) => void;
  onClear: () => void;
  onApply: () => void;
}) {
  const t = useTranslations();
  return (
    <Command>
      <CommandInput
        value={search}
        onValueChange={onSearch}
        placeholder={t("component.search.searchOrganizations")}
      />
      <CommandGroup heading={t("component.search.quickSelect")} className="pb-2">
        <div className="flex flex-wrap gap-1.5">
          {showClearChip ? (
            <Button
              type="button"
              size="sm"
              variant={selectedNames.length === 0 ? "default" : "secondary"}
              onClick={onClear}
            >
              {clearLabel}
            </Button>
          ) : null}
          {quickSelectNames.map((name) => {
            const label = formatOrgDisplayName(name);
            const selected = selectedSet.has(name);
            return (
              <Button
                key={name}
                type="button"
                size="sm"
                variant={selected ? "default" : "secondary"}
                onClick={() => onToggle(name)}
                {...intentHandlers(() => onIntent?.(name))}
              >
                {label}
              </Button>
            );
          })}
        </div>
      </CommandGroup>

      <CommandSeparator />

      <div className="px-3 pt-2 pb-1.5 text-xs font-medium text-muted-foreground">
        {selectedNames.length
          ? t("component.search.selectedCount", { count: selectedNames.length })
          : t("component.search.organizations")}
      </div>

      <CommandList className="max-h-[16rem] overscroll-contain">
        <CommandGroup className="pt-0">
          {orgs.length === 0 ? (
            <CommandEmpty>{t("component.search.noOrganizationsFound")}</CommandEmpty>
          ) : null}
          {orgs.map((org) => {
            const selected = selectedSet.has(org.name);
            return (
              <CommandItem
                key={org.name}
                value={org.name}
                data-checked={selected}
                onSelect={() => onToggle(org.name)}
                {...intentHandlers(() => onIntent?.(org.name))}
              >
                <Checkbox checked={selected} aria-label={org.name} />
                {formatOrgDisplayName(org.name)}
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
      <div className="flex items-center justify-between gap-2 border-t p-2">
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          <RotateCcw className="size-4" />
          {clearLabel}
        </Button>
        <Button type="button" size="sm" onClick={onApply}>
          {t("component.common.apply")}
        </Button>
      </div>
    </Command>
  );
}
