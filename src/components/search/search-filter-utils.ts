import type { useTranslations } from "next-intl";
import { ALL_VTUBERS_ORG } from "@/lib/consts";
import { formatOrgDisplayName } from "@/lib/functions";

// Shared by the search dropdown and its filter fields (SearchFilterFields).

export type FilterItem = { type: string; value: string; text: string };

export function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

export function formatOrgLabel(name: string, t: ReturnType<typeof useTranslations>) {
  return name === ALL_VTUBERS_ORG ? t("component.search.allVtubers") : formatOrgDisplayName(name);
}
