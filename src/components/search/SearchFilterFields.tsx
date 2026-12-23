"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from "@/components/ui/combobox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ALL_VTUBERS_ORG } from "@/lib/consts";
import { Building } from "@/lib/icons";
import { useAppState } from "@/lib/store";
import { type FilterItem, formatOrgLabel, unique } from "./search-filter-utils";

// The search dropdown's filter fields, in a module of their own: their comboboxes and selects
// are a large part of the code a page loads, and they only show once the dropdown opens.
// (Loaded by loadSearchFilterFields.)

export function SearchFilterFields({
  channels,
  onChannels,
  channelOptions,
  channelSearch,
  onChannelSearch,
  topics,
  topicsLoading,
  topic,
  onTopic,
  onTopicsOpen,
  orgOptions,
  orgs,
  onOrgs,
  filterType,
  onFilterType,
  filterSort,
  onFilterSort,
  onKeyDown,
}: {
  channels: FilterItem[];
  onChannels: (channels: FilterItem[]) => void;
  channelOptions: FilterItem[];
  channelSearch: string;
  onChannelSearch: (value: string) => void;
  topics: { value: string }[];
  topicsLoading: boolean;
  topic: string;
  onTopic: (topic: string) => void;
  onTopicsOpen: () => void;
  orgOptions: string[];
  orgs: string[];
  onOrgs: (orgs: string[]) => void;
  filterType: string;
  onFilterType: (value: string) => void;
  filterSort: string;
  onFilterSort: (value: string) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <FieldGroup className="gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <ChannelFilterField
          channels={channels}
          channelOptions={channelOptions}
          channelSearch={channelSearch}
          onChannelSearch={onChannelSearch}
          onChannels={onChannels}
          onKeyDown={onKeyDown}
        />
        <TopicFilterField
          topics={topics}
          topicsLoading={topicsLoading}
          topic={topic}
          onTopic={onTopic}
          onOpen={onTopicsOpen}
          onKeyDown={onKeyDown}
        />
        <OrgFilterField orgOptions={orgOptions} orgs={orgs} onOrgs={onOrgs} onKeyDown={onKeyDown} />
      </div>
      <TypeAndSortFields
        filterType={filterType}
        onFilterType={onFilterType}
        filterSort={filterSort}
        onFilterSort={onFilterSort}
      />
    </FieldGroup>
  );
}

function ChannelFilterField({
  channels,
  channelOptions,
  channelSearch,
  onChannelSearch,
  onChannels,
  onKeyDown,
}: {
  channels: FilterItem[];
  channelOptions: FilterItem[];
  channelSearch: string;
  onChannelSearch: (value: string) => void;
  onChannels: (channels: FilterItem[]) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const t = useTranslations();
  const channelAnchor = useComboboxAnchor();
  const selectedChannelValues = useMemo(() => channels.map((channel) => channel.value), [channels]);
  const channelLabels = useMemo(() => {
    const labels = new Map<string, string>();
    [...channels, ...channelOptions].forEach((channel) => {
      labels.set(channel.value, channel.text || channel.value);
    });
    return labels;
  }, [channels, channelOptions]);
  const channelValues = useMemo(
    () => unique([...selectedChannelValues, ...channelOptions.map((channel) => channel.value)]),
    [selectedChannelValues, channelOptions],
  );

  function updateChannels(values: string[]) {
    onChannels(
      unique(values).map((value) => ({
        type: "channel",
        value,
        text: channelLabels.get(value) || value,
      })),
    );
    onChannelSearch("");
  }

  return (
    <Field>
      <FieldLabel>{t("component.search.type.channel")}</FieldLabel>
      <Combobox
        multiple
        items={channelValues}
        value={selectedChannelValues}
        inputValue={channelSearch}
        filter={null}
        onInputValueChange={onChannelSearch}
        onValueChange={updateChannels}
      >
        <ComboboxChips ref={channelAnchor} className="gap-1.5">
          {selectedChannelValues.map((value) => (
            <ComboboxChip key={value}>{channelLabels.get(value) || value}</ComboboxChip>
          ))}
          <ComboboxChipsInput className="px-1" onKeyDown={onKeyDown} />
        </ComboboxChips>
        <ComboboxContent anchor={channelAnchor}>
          <ComboboxEmpty className="justify-start px-2 text-left">
            {channelSearch.trim().length < 2
              ? t("component.search.typeTwoCharacters")
              : t("component.search.noChannelsFound")}
          </ComboboxEmpty>
          <ComboboxList>
            {(value: string, index: number) => (
              <ComboboxItem key={value} value={value} index={index}>
                {channelLabels.get(value) || value}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

function TopicFilterField({
  topics,
  topicsLoading,
  topic,
  onTopic,
  onOpen,
  onKeyDown,
}: {
  topics: { value: string }[];
  topicsLoading: boolean;
  topic: string;
  onTopic: (topic: string) => void;
  onOpen: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const t = useTranslations();
  const topicValues = useMemo(() => topics.map((option) => option.value), [topics]);
  return (
    <Field>
      <FieldLabel>{t("component.search.type.topic")}</FieldLabel>
      <Combobox
        items={topicValues}
        value={topic || null}
        itemToStringLabel={(value) => value || ""}
        onOpenChange={(nextOpen) => {
          if (nextOpen) onOpen();
        }}
        onValueChange={(value) => {
          const next = typeof value === "string" ? value : "";
          onTopic(next);
        }}
      >
        <ComboboxInput
          placeholder={t("component.search.searchTopics")}
          showClear={!!topic}
          onKeyDown={onKeyDown}
        />
        <ComboboxContent>
          <ComboboxEmpty>
            {topicsLoading ? t("component.search.loading") : t("component.search.noTopicsFound")}
          </ComboboxEmpty>
          <ComboboxList>
            {(value: string, index: number) => (
              <ComboboxItem key={value} value={value} index={index}>
                {value}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

// Orgs to search in; the button fills them with the navigation bar's org selection.
function OrgFilterField({
  orgOptions,
  orgs,
  onOrgs,
  onKeyDown,
}: {
  orgOptions: string[];
  orgs: string[];
  onOrgs: (orgs: string[]) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const t = useTranslations();
  const app = useAppState();
  const orgAnchor = useComboboxAnchor();
  // Listed options include the chosen orgs, so an "All VTubers" chip from the navigation bar
  // still has its label.
  const displayedOrgOptions = useMemo(() => unique([...orgOptions, ...orgs]), [orgOptions, orgs]);
  const orgLabel = (name: string) => formatOrgLabel(name, t);
  return (
    <Field>
      <FieldLabel>{t("component.search.type.org")}</FieldLabel>
      <div className="flex min-w-0 items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <Combobox
            multiple
            items={displayedOrgOptions}
            value={orgs}
            onValueChange={(values) => onOrgs(unique(values))}
          >
            <ComboboxChips ref={orgAnchor} className="gap-1.5">
              {orgs.map((value) => (
                <ComboboxChip key={value}>{orgLabel(value)}</ComboboxChip>
              ))}
              <ComboboxChipsInput
                className="px-1"
                onFocus={() => {
                  void app.fetchOrgs();
                }}
                onKeyDown={onKeyDown}
              />
            </ComboboxChips>
            <ComboboxContent anchor={orgAnchor}>
              <ComboboxEmpty>{t("component.search.noOrganizationsFound")}</ComboboxEmpty>
              <ComboboxList>
                {(value: string, index: number) => (
                  <ComboboxItem key={value} value={value} index={index}>
                    {orgLabel(value)}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          pressHighlight
          onClick={() =>
            onOrgs(app.selectedHomeOrgs?.length ? unique(app.selectedHomeOrgs) : [ALL_VTUBERS_ORG])
          }
          aria-label={t("component.search.useMainOrgFilter")}
          title={t("component.search.useMainOrgFilter")}
        >
          <Building className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </Field>
  );
}

function TypeAndSortFields({
  filterType,
  onFilterType,
  filterSort,
  onFilterSort,
}: {
  filterType: string;
  onFilterType: (value: string) => void;
  filterSort: string;
  onFilterSort: (value: string) => void;
}) {
  const t = useTranslations();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field>
        <FieldLabel>{t("views.search.typeDropdownLabel")}</FieldLabel>
        <Select value={filterType} onValueChange={onFilterType}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("views.search.type.all")}</SelectItem>
            <SelectItem value="stream">{t("views.search.type.official")}</SelectItem>
            <SelectItem value="clip">{t("views.search.type.clip")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel>{t("views.search.sortByLabel")}</FieldLabel>
        <Select value={filterSort} onValueChange={onFilterSort}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">{t("views.search.sort.newest")}</SelectItem>
            <SelectItem value="oldest">{t("views.search.sort.oldest")}</SelectItem>
            <SelectItem value="longest">{t("views.search.sort.longest")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
