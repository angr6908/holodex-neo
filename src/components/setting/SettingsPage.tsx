"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type CSSProperties, useEffect, useId, useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { setLocaleCookie } from "@/lib/browser";
import { langs } from "@/lib/consts";
import { useAppState } from "@/lib/store";
import themeSet, { applyThemeColor, readStoredThemeId } from "@/lib/themes";
import { cn } from "@/lib/utils";

export function SettingsPage({ className = "" }: { className?: string }) {
  const app = useAppState();
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const id = useId();
  const [themeId, setThemeId] = useState<number | string>(() => readStoredThemeId());
  const overrideLanguage = searchParams.get("lang") || undefined;

  const themeOptions = useMemo(() => themeSet, []);
  // A stored theme that no longer exists draws as the default one (see resolveThemeById).
  const selectedTheme =
    themeOptions.find((theme) => theme.id === Number(themeId)) ??
    themeOptions.find((theme) => theme.name === "Default");
  const themeName = (name?: string) =>
    name === "Default"
      ? t("views.settings.defaultTheme")
      : name || t("views.settings.defaultTheme");
  const defaultOpenChoices = useMemo(
    () =>
      [
        { text: t("component.mainNav.home"), value: "home" },
        { text: t("component.mainNav.favorites"), value: "favorites" },
        { text: t("component.mainNav.multiview"), value: "multiview" },
      ] as const,
    [t],
  );

  useEffect(() => {
    api.topics().catch(() => {});
  }, []);
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) return;
    requestAnimationFrame(() => {
      try {
        document.querySelector(hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch {
        // Not a valid selector (e.g. "#1"): nothing to scroll to.
      }
    });
  }, []);
  useEffect(() => {
    try {
      const theme = themeOptions.find((t) => t.id === Number(themeId));
      localStorage.setItem("theme", `${themeId}`);
      if (theme) {
        localStorage.setItem("theme-color", theme.computedColor);
        applyThemeColor(theme.computedColor);
      }
    } catch {}
  }, [themeId, themeOptions]);

  function setScrollMode(enabled: boolean) {
    app.patchSettings({ scrollMode: enabled });
    // Infinite scroll has no pages, so drop a stale ?page= from the home list's URL.
    if (!enabled || pathname !== "/" || !searchParams.has("page")) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("page");
    const query = params.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }

  function clearOverrideLanguage() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("lang");
    window.dispatchEvent(new Event("holodex-clear-lang-override"));
    router.replace(params.toString() ? `${pathname}?${params.toString()}` : pathname, {
      scroll: false,
    });
  }

  return (
    <div className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4", className)}>
      {/* One row per setting, its name and its control: the controls say what they hold, so
          there are no headings or labels above them. */}
      <FieldGroup className="gap-3">
        <Field orientation="horizontal">
          <FieldLabel htmlFor={`${id}-lang`}>{t("views.settings.languageSettings")}</FieldLabel>
          {/* The button names the language; the list also credits its translators. */}
          <Select
            modal={false}
            items={langs.map((lang) => ({ value: lang.val, label: lang.display }))}
            value={app.settings.lang}
            onValueChange={(value) => {
              app.patchSettings({ lang: value });
              setLocaleCookie(value);
              if (overrideLanguage) clearOverrideLanguage();
              router.refresh();
            }}
          >
            <SelectTrigger id={`${id}-lang`} className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="w-auto min-w-(--anchor-width)">
              {langs.map((lang) => (
                <SelectItem key={lang.val} value={lang.val}>
                  {(lang as any).credit
                    ? `${(lang as any).display} - ${(lang as any).credit}`
                    : (lang as any).display}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {overrideLanguage ? (
          <Alert onClick={clearOverrideLanguage}>
            <AlertDescription>
              {t("views.settings.languageOverrideActive", {
                language:
                  langs.find((x) => x.val === overrideLanguage)?.display || overrideLanguage,
              })}
            </AlertDescription>
          </Alert>
        ) : null}

        <Field orientation="horizontal">
          <FieldLabel htmlFor={`${id}-theme`}>{t("views.settings.theme")}</FieldLabel>
          <Select
            modal={false}
            value={String(selectedTheme?.id)}
            onValueChange={(value) => setThemeId(value)}
          >
            {/* The chosen theme's row, as the menu draws it: the menu lines that row up with
                this one when it opens, so it opens on the current theme. */}
            <SelectTrigger id={`${id}-theme`} className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {themeOptions.map((theme) => (
                <SelectItem key={theme.id} value={String(theme.id)}>
                  <span className="flex min-w-0 items-center gap-2">
                    <ThemeSwatch color={theme.computedColor} />
                    <span className="truncate">{themeName(theme.name)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field orientation="horizontal">
          <FieldLabel htmlFor={`${id}-open`}>{t("views.settings.defaultPage")}</FieldLabel>
          <Select
            modal={false}
            value={app.settings.defaultOpen}
            onValueChange={(value) => value && app.patchSettings({ defaultOpen: value as any })}
          >
            <SelectTrigger id={`${id}-open`} className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {defaultOpenChoices.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.text}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <FieldSeparator />

        <SettingSwitch
          label={t("views.settings.openOnHolodexLabel")}
          checked={!app.settings.redirectMode}
          onCheckedChange={(v) => app.patchSettings({ redirectMode: !v })}
        />
        <SettingSwitch
          label={t("views.settings.followSystemThemeLabel")}
          checked={app.settings.followSystemTheme}
          onCheckedChange={(v) => app.patchSettings({ followSystemTheme: v })}
        />
        {/* Set by the system while following it. */}
        <SettingSwitch
          label={t("views.settings.darkModeLabel")}
          checked={app.settings.darkMode}
          disabled={app.settings.followSystemTheme}
          onCheckedChange={(v) => app.patchSettings({ darkMode: v })}
        />
        <SettingSwitch
          label={t("views.settings.scrollModeLabel")}
          checked={app.settings.scrollMode}
          onCheckedChange={setScrollMode}
        />
        <SettingSwitch
          label={t("views.settings.useEnglishNameLabel")}
          checked={app.settings.useEnglishName}
          onCheckedChange={(v) => app.patchSettings({ useEnglishName: v })}
        />
        <SettingSwitch
          label={t("views.settings.danmakuMergeLabel")}
          checked={app.settings.danmakuMerge}
          onCheckedChange={(v) => app.patchSettings({ danmakuMerge: v })}
        />
      </FieldGroup>
    </div>
  );
}

// An on/off setting: its name, and its switch at the end of the row.
function SettingSwitch({
  label,
  checked,
  disabled = false,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal" data-disabled={disabled}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value)}
      />
    </Field>
  );
}

function ThemeSwatch({ color }: { color?: string }) {
  return (
    <span
      className="size-3 shrink-0 rounded-full border border-border bg-(--swatch) shadow-sm"
      style={{ "--swatch": color ?? "var(--primary)" } as CSSProperties}
    />
  );
}
