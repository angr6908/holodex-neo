import dayjs from "dayjs";
import advancedFormat from "dayjs/plugin/advancedFormat";
import isTomorrow from "dayjs/plugin/isTomorrow";
import localizedFormat from "dayjs/plugin/localizedFormat";
import relativeTime from "dayjs/plugin/relativeTime";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import "dayjs/locale/ja";
import "dayjs/locale/zh-tw";
import "dayjs/locale/zh-cn";
import "dayjs/locale/es";
import "dayjs/locale/ms";
import "dayjs/locale/id";
import "dayjs/locale/ru";
import "dayjs/locale/fr";
import "dayjs/locale/pt-br";
import "dayjs/locale/de";
import "dayjs/locale/it";
import "dayjs/locale/ko";
import "dayjs/locale/tr";
import "dayjs/locale/vi";
import "dayjs/locale/hu";
import "dayjs/locale/th";

[localizedFormat, isTomorrow, advancedFormat, utc, timezone].forEach((p) => {
  dayjs.extend(p);
});
// The timezone plugin looks the local zone up (a new Intl.DateTimeFormat) for every zone name
// it formats; it doesn't change while the page is open.
const guessTimeZone = dayjs.tz.guess;
let localTimeZone: string | undefined;
dayjs.tz.guess = () => (localTimeZone ??= guessTimeZone());

// dayjs checks a date with toString(), which writes out the whole date with its zone's name; it
// does so for every format() and tz(). A date is invalid exactly when its time is NaN.
dayjs.prototype.isValid = function (this: dayjs.Dayjs) {
  return !Number.isNaN((this as any).$d.getTime());
};

// The plugin's tz() formats the date in the zone with toLocaleString, which builds a new Intl
// formatter on every call, and parses the text back: the slowest part of rendering a list of
// cards, which converts each card's times. A formatter kept per zone gives the same wall time,
// which then goes through the same steps as the plugin's.
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
const ZONE_PARTS = { year: 0, month: 1, day: 2, hour: 3, minute: 4, second: 5 } as const;

function zoneWallTime(ms: number, timeZone: string) {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    zoneFormatters.set(timeZone, formatter);
  }
  const f = [0, 0, 0, 0, 0, 0];
  for (const { type, value } of formatter.formatToParts(ms))
    if (type in ZONE_PARTS) f[ZONE_PARTS[type as keyof typeof ZONE_PARTS]] = Number(value);
  f[3] %= 24;
  return f;
}

const pluginTz = dayjs.prototype.tz;
dayjs.prototype.tz = function (this: dayjs.Dayjs, timeZone?: string, keepLocalTime?: boolean) {
  if (!timeZone || keepLocalTime || !this.isValid())
    return pluginTz.call(this, timeZone, keepLocalTime);
  const ms = this.valueOf();
  const [y, mo, d, h, mi, s] = zoneWallTime(ms, timeZone);
  // Minutes from UTC, as the plugin's tzOffset counts them (to the second).
  const offset = (Date.UTC(y, mo - 1, d, h, mi, s) - (ms - (((ms % 1000) + 1000) % 1000))) / 60_000;
  const zoned = offset
    ? dayjs(new Date(y, mo - 1, d, h, mi, s, this.millisecond()), {
        locale: (this as any).$L,
      } as any).utcOffset(offset, true)
    : this.utcOffset(0);
  (zoned as any).$x.$timezone = timeZone;
  return zoned;
};

const dayjsLocaleMap: Record<string, string> = {
  zh: "zh-tw",
  "zh-CN": "zh-cn",
  "es-ES": "es",
  pt: "pt-br",
  "lol-UWU": "en",
  "lol-PEKO": "en",
};
export const getDayjsLocale = (l?: string) => dayjsLocaleMap[l || ""] || l || "en";

// A time as it reads in `timeZone` (see lib/clock), or in the local zone without one.
export const inZone = (d: ReturnType<typeof dayjs>, timeZone?: string) =>
  timeZone ? d.tz(timeZone) : d;
export const isNextDay = (a: ReturnType<typeof dayjs>, b: ReturnType<typeof dayjs>) =>
  a.format("YYYY-MM-DD") === b.add(1, "day").format("YYYY-MM-DD");

// hh:mm:ss / mm:ss timestamps in free text (comments, descriptions)
export const TIMESTAMP_REGEX = /(?:([0-5]?[0-9]):)?([0-5]?[0-9]):([0-5][0-9])/gm;
export const timestampToSeconds = (
  hours?: string | number | null,
  minutes?: string | number | null,
  seconds?: string | number | null,
) => Number(hours || 0) * 3600 + Number(minutes || 0) * 60 + Number(seconds || 0);

// The locale `kind` of Intl formatter formats `lang` in (the app's name, or dayjs's), or English:
// looked up once per language, as every card's time asks.
const intlLocales = new Map<string, string>();
export function intlLocale(lang?: string, kind: "relative" | "date" = "relative") {
  const key = `${kind}|${lang || ""}`;
  let locale = intlLocales.get(key);
  if (!locale) {
    const wanted = [lang || "", getDayjsLocale(lang)].filter(Boolean);
    const api = kind === "relative" ? Intl.RelativeTimeFormat : Intl.DateTimeFormat;
    locale = api.supportedLocalesOf(wanted)[0] || "en";
    intlLocales.set(key, locale);
  }
  return locale;
}

const relativeTimeFormatters: Record<string, Intl.RelativeTimeFormat> = {};

export function relativeTimeFormatter(locale: string) {
  relativeTimeFormatters[locale] ||= new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  return relativeTimeFormatters[locale];
}

export function formatRelativeTime(target: ReturnType<typeof dayjs>, lang?: string, now = dayjs()) {
  const diff = target.valueOf() - now.valueOf();
  const abs = Math.abs(diff);
  const fmt = relativeTimeFormatter(intlLocale(lang));
  const [unit, div]: [Intl.RelativeTimeFormatUnit, number] =
    abs < 45_000
      ? ["second", 1000]
      : abs < 45 * 60_000
        ? ["minute", 60_000]
        : abs < 22 * 3_600_000
          ? ["hour", 3_600_000]
          : abs < 25 * 86_400_000
            ? ["day", 86_400_000]
            : abs < 345 * 86_400_000
              ? ["month", 30 * 86_400_000]
              : ["year", 365 * 86_400_000];
  return fmt.format(Math.round(diff / div), unit);
}

export const configureDayjsLocale = (l?: string) => dayjs.locale(getDayjsLocale(l));

dayjs.extend(relativeTime, {
  thresholds: [
    { l: "s", r: 1 },
    { l: "m", r: 1 },
    { l: "mm", r: 59, d: "minute" },
    { l: "h", r: 1 },
    { l: "hh", r: 24, d: "hour" },
    { l: "d", r: 1 },
    { l: "dd", r: 29, d: "day" },
    { l: "M", r: 1 },
    { l: "MM", r: 11, d: "month" },
    { l: "y" },
    { l: "yy", d: "year" },
  ],
});

export function formatDuration(ms: number) {
  const s = Math.abs(ms) / 1000;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${ms < 0 ? "-" : ""}${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

// Each list render formats every card's time in two zones, which is slow; the result only
// changes with the day (for "tomorrow"), so it is kept per day.
const titleTimes = new Map<string, string>();

export function titleTimeString(at: string, lang?: string, timeZone?: string, now = Date.now()) {
  const today = inZone(dayjs(now), timeZone);
  if (titleTimes.size > 2000) titleTimes.clear();
  const key = at ? `${at}|${lang ?? ""}|${timeZone ?? ""}|${today.format("YYYY-MM-DD")}` : "";
  const cached = key ? titleTimes.get(key) : undefined;
  if (cached !== undefined) return cached;
  const loc = getDayjsLocale(lang);
  const ts = inZone(dayjs(at), timeZone).locale(loc);
  const fmt = `${isNextDay(ts, today) ? "ddd " : ""}LT zzz`;
  const a = ts.format(fmt),
    b = ts.tz("Asia/Tokyo").locale(loc).format(fmt);
  const text = a === b ? a : `${a}\n${b}`;
  if (key) titleTimes.set(key, text);
  return text;
}

export function formatDistance(
  time: string | null,
  lang: string | undefined,
  $t: (k: string, a?: Record<string, string | number | Date>) => string,
  allowNeg = true,
  now = dayjs(),
  timeZone?: string,
) {
  if (!time) return "?";
  const loc = getDayjsLocale(lang);
  const n = inZone(now, timeZone).locale(loc);
  const t = inZone(dayjs(time), timeZone).locale(loc);
  const minDiff = n.diff(t, "minutes");
  if (Math.abs(minDiff) < 1 || (!allowNeg && minDiff > 0)) return $t("time.soon");
  const hrDiff = n.diff(t, "hour");
  if (hrDiff < -23)
    return $t("time.diff_future_date", { arg0: t.format("l"), arg1: t.format("LT") });
  if (hrDiff > 23) return `${t.format("l")} (${t.format("LT")})`;
  if (t.isAfter(n))
    return $t("time.diff_future_date", {
      arg0: formatRelativeTime(t, lang, n),
      arg1: t.format(`${isNextDay(t, n) ? "ddd " : ""}LT`),
    });
  return $t("time.distance_past_date", { arg0: formatRelativeTime(t, lang, n) });
}

export const secondsToHuman = (s: number) => new Date(s * 1000).toISOString().slice(11, 19);

export const formatDurationShort = (s: number) =>
  s < 0 ? "0m" : s >= 3600 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 60)}m`;

export { dayjs };
