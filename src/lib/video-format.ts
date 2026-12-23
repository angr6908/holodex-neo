import {
  decodeHTMLEntities,
  formatCount,
  getChannelPhoto,
  getLiveViewerCount,
  getVideoThumbnails,
  videoTemporalComparator,
} from "@/lib/functions";
import {
  dayjs,
  formatDuration,
  getDayjsLocale,
  inZone,
  intlLocale,
  isNextDay,
  relativeTimeFormatter,
  TIMESTAMP_REGEX,
  timestampToSeconds,
  titleTimeString,
} from "@/lib/time";
import { twitchLoginOf } from "@/lib/twitch-viewers";

type ThumbnailSize = "default" | "medium" | "standard" | "maxres";
const TWITCH_HOST = "static-cdn.jtvnw.net";
const TWITCH_SIZES: Record<ThumbnailSize, [number, number]> = {
  default: [320, 180],
  medium: [320, 180],
  standard: [640, 360],
  maxres: [1920, 1080],
};

export const channelDisplayName = (c: any, useEnglish = true) =>
  (useEnglish ? c?.english_name : null) || c?.name || "";

export const channelGroup = (c: any) => c?.group || (c?.suborg ? String(c.suborg).slice(2) : null);

const isTwitchPreview = (t: string) => {
  try {
    const u = new URL(t);
    return u.hostname === TWITCH_HOST && u.pathname.startsWith("/previews-ttv/live_user_");
  } catch {
    return false;
  }
};

const twitchPreviewUrl = (login: string, size: ThumbnailSize) => {
  const [w, h] = TWITCH_SIZES[size];
  return `https://${TWITCH_HOST}/previews-ttv/live_user_${encodeURIComponent(login.trim().toLowerCase())}-${w}x${h}.jpg`;
};

const resizeTwitchPreview = (t: string, size: ThumbnailSize) => {
  const [w, h] = TWITCH_SIZES[size];
  return t.replace(/-\d+x\d+(\.jpg)(?=([?#]|$))/i, `-${w}x${h}$1`);
};

// Narrow grid cards use the medium image on standard-density screens.
const densityDependent = (opts: { horizontal?: boolean; colSize?: number }) => {
  const cs = opts.colSize || 1;
  return !opts.horizontal && cs > 2 && cs <= 8;
};

const sizeForVideo = (opts: { horizontal?: boolean; colSize?: number } = {}): ThumbnailSize => {
  if (opts.horizontal) return "medium";
  if (densityDependent(opts) && typeof window !== "undefined")
    return window.devicePixelRatio > 1 ? "standard" : "medium";
  return "standard";
};

const thumbnailImage = (t: string, size: ThumbnailSize = "default") => {
  if (isTwitchPreview(t)) return resizeTwitchPreview(t, size);
  if (typeof btoa === "undefined") return t;
  const n = btoa(t).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return `/statics/thumbnail/${size === "maxres" ? "maxres" : "default"}/${n}.jpg`;
};

// Turns plain text from the API (descriptions, comments) into HTML-safe text.
// Descriptions are plain text, not HTML. Parsing them with innerHTML/textContent silently deletes
// anything that looks like a tag — Twitch stream descriptions contain literal "<name>:" lines,
// so that ate the text before each colon. Decode entities via a <textarea> (RCDATA: entities
// decode but "<...>" is kept as text), then re-escape so brackets render literally and the
// text can't inject markup.
export function escapePlainText(message: string) {
  const raw = String(message || "");
  let text: string;
  if (typeof document !== "undefined") {
    const ta = document.createElement("textarea");
    ta.innerHTML = raw;
    text = ta.value;
  } else text = decodeHTMLEntities(raw);
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function linkifyVideoTimestamps(message: string, videoId: string, redirectMode = false) {
  const escaped = escapePlainText(message);
  const url = (redirectMode ? "https://youtu.be/" : "/watch/") + videoId;
  return escaped.replace(TIMESTAMP_REGEX, (m, hr, min, sec) => {
    const t = timestampToSeconds(hr, min, sec);
    return `<a class="comment-chip inline-block rounded px-0.5 py-px no-underline hover:bg-primary hover:text-primary-foreground" href="${url}?t=${t}" data-time="${t}"> ${m} </a>`;
  });
}

export function videoTitle(v: any, useEnglish = true) {
  if (!v) return "";
  const t =
    v.type === "placeholder"
      ? useEnglish
        ? (v.title ?? v.jp_name)
        : (v.jp_name ?? v.title)
      : v.title;
  return decodeHTMLEntities(t || "");
}

// YouTube's thumbnails from 640px up as WebP, about half the bytes of its JPEG (sddefault: 45KB
// against 86KB a card, over 186 live, upcoming and past videos), and served for exactly the
// videos the JPEG is. At 320px and below the WebP is no smaller (4% larger), so those stay JPEG.
const webpSize = (size: ThumbnailSize) => size === "standard" || size === "maxres";

const youtubeThumbnail = (v: any) =>
  !!v?.id && !v.thumbnail && !twitchLoginOf(v) && v.type !== "placeholder";

// The width a card is drawn at in a grid laid out by grid-cols-by-width (globals.css), as an
// <img sizes>: the grid's columns at its breakpoints, in the page container home, search and
// channels share (at most 1600px, 20/32/40/48px of padding from 640/1024/1280px), less the 8px
// gaps. Where the padding changes within a range of columns the smaller one is used, so the image
// picked errs larger. The server's preloads use the same string, so they fetch what the card's
// <img> picks. Sizes taken a little over (without the padding) made Chrome take the 640px image
// for every card where the 480px one covers it.
type GridColumns = { xs: number; sm: number; md: number; lg: number; xl: number };
export function gridImageSizes(cols: GridColumns) {
  const card = (n: number, padding: number) => `calc((100vw - ${padding + (n - 1) * 8}px) / ${n})`;
  const capped = (n: number) => `${Math.floor((1600 - 96 - (n - 1) * 8) / n)}px`;
  return [
    `(min-width: 1904px) ${capped(cols.xl)}`,
    `(min-width: 1600px) ${capped(cols.lg)}`,
    `(min-width: 1264px) ${card(cols.lg, 80)}`,
    `(min-width: 960px) ${card(cols.md, 64)}`,
    `(min-width: 600px) ${card(cols.sm, 40)}`,
    card(cols.xs, 40),
  ].join(", ");
}

function videoImageOfSize(v: any, size: ThumbnailSize) {
  if (v.thumbnail) return thumbnailImage(v.thumbnail, size);
  const login = twitchLoginOf(v);
  if (login) return twitchPreviewUrl(login, size);
  if (v.type === "placeholder") return getChannelPhoto(v.channel_id || v.channel?.id);
  return getVideoThumbnails(v.id, webpSize(size))[size];
}

export function videoImage(v: any, opts: { horizontal?: boolean; colSize?: number } = {}) {
  if (!v) return "";
  return videoImageOfSize(v, sizeForVideo(opts));
}

// The image videoImage() picks, as the server can give it, not knowing the screen's pixel
// density: where the choice depends on it, both candidates as a density srcset, which the
// browser picks from. A card's image is given so, so that the server's and the browser's agree.
//
// A card in a grid laid out by grid-cols-by-width is given `sizes` (see gridImageSizes) and its
// YouTube thumbnail in three widths, and the browser takes the smallest that covers the card's
// device pixels: 320px on 1× screens, the 480px JPEG (25KB on average) on 2× and 3× ones, where
// the 640px image was 46KB as WebP and 88KB as JPEG, and 640px for larger cards. The 480px image
// is declared 540w, so it serves cards up to 540 device pixels (a 390px phone's at 3×, 513; a
// 1440px screen's at 2×, 530), drawn at most 1.125× its size: sharper than YouTube's own phone
// feed, which draws its 480px image across the screen. Declared at its width, the 640px image
// was taken for those cards.
const HQ_DECLARED_WIDTH = 540;
export function videoImageSet(
  v: any,
  opts: { horizontal?: boolean; colSize?: number; sizes?: string } = {},
): { href: string; imageSrcSet?: string; imageSizes?: string } {
  if (opts.sizes && !opts.horizontal && youtubeThumbnail(v)) {
    const jpg = getVideoThumbnails(v.id, false);
    const webp = getVideoThumbnails(v.id, true);
    return {
      href: jpg.medium,
      imageSrcSet: `${jpg.medium} 320w, ${jpg.high} ${HQ_DECLARED_WIDTH}w, ${webp.standard} 640w`,
      imageSizes: opts.sizes,
    };
  }
  if (!densityDependent(opts)) return { href: videoImage(v, opts) };
  const medium = videoImageOfSize(v, "medium");
  const standard = videoImageOfSize(v, "standard");
  return medium === standard
    ? { href: medium }
    : { href: medium, imageSrcSet: `${medium} 1x, ${standard} 2x` };
}

export function formattedDuration(v: any, t: any, now = Date.now()) {
  if (!v) return "";
  if (v.start_actual && v.status === "live") return elapsedLiveDuration(v.start_actual, now);
  if (v.status === "upcoming" && v.duration) return t("component.videoCard.premiere");
  return v.duration ? formatDuration(v.duration * 1000) : "";
}

const isExtendablePast = (v: any) =>
  v?.status === "past" && v?.type === "stream" && Number(v?.duration) > 0;

export function videoStartTimestamp(v: any) {
  if (!v) return 0;
  const value = videoStartTime(v);
  if (!value) return 0;
  const start = dayjs(value);
  return start.isValid() ? start.valueOf() : 0;
}

function videoStartTime(v: any) {
  return v?.start_actual || v?.available_at || v?.start_scheduled || "";
}

function videoEndTimestamp(v: any) {
  if (!v) return 0;
  const start = videoStartTimestamp(v);
  if (!start) return 0;
  return isExtendablePast(v) ? start + Number(v.duration) * 1000 : start;
}

function videoDisplayTime(v: any) {
  if (!v) return "";
  if (isExtendablePast(v)) {
    const t = dayjs(v.start_actual || v.available_at);
    if (t.isValid()) {
      const end = t.add(Number(v.duration), "second");
      // A bad/overlong duration can put an archived video's calculated end in
      // the future. Show its upload time in that case; archive ordering still
      // uses videoEndTimestamp above and therefore remains unchanged.
      if (!end.isAfter(dayjs())) return end.toISOString();
    }
  }
  return v.available_at || v.start_scheduled;
}

export function extractItems(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  return (Object.values(payload).find(Array.isArray) as any[]) || [];
}

export const extractListPayload = (p: any) => {
  const num = (v: any) => (typeof v === "number" ? v : null);
  return { items: extractItems(p), total: num(p?.total), offset: num(p?.offset) };
};

export const dedupeVideos = (videos: any[]) =>
  Array.from(new Map((videos || []).map((v) => [v.id, v])).values());

export function sortVideosForTab(items: any[], isArchive: boolean) {
  if (!isArchive) return [...(items || [])].sort((a, b) => videoTemporalComparator(b, a));
  return (items || [])
    .map((item, i) => ({ item, i, endTime: videoEndTimestamp(item), id: String(item?.id || "") }))
    .sort((a, b) => b.endTime - a.endTime || b.id.localeCompare(a.id) || a.i - b.i)
    .map(({ item }) => item);
}

export const absoluteTime = (
  v: any,
  lang: string,
  displayStartTime = false,
  timeZone?: string,
  now = Date.now(),
) =>
  titleTimeString(displayStartTime ? videoStartTime(v) : videoDisplayTime(v), lang, timeZone, now);

/**
 * Compact, space-saving time label for the video card meta row.
 *
 * Rules:
 *  - live           → ""           (caller shows a LIVE indicator instead)
 *  - upcoming
 *      < 4h         → "in 2h"      (short relative)
 *      same day     → "8:30 PM"    (clock only)
 *      tomorrow     → "Tom 8:30p"
 *      same week    → "Wed 8:30p"
 *      else         → "12/15"
 *  - past
 *      < 1h         → "5m ago"
 *      < 6h         → "2h ago"
 *      yesterday    → "Yest"
 *      same week    → "Wed"
 *      same year    → "12/15"
 *      else         → "12/15/24"
 */
export function compactVideoTime(
  v: any,
  lang: string,
  now = Date.now(),
  displayStartTime = false,
  timeZone?: string,
): string {
  if (!v) return "";
  if (v.status === "live") return "";
  const at = dayjs(
    v.status === "upcoming"
      ? v.start_scheduled || v.available_at
      : displayStartTime
        ? videoStartTime(v)
        : videoDisplayTime(v),
  );
  if (!at.isValid()) return "";
  const diffMs = at.valueOf() - now;
  const absMs = Math.abs(diffMs);
  if (v.status === "upcoming") {
    // Under a minute away is "soon" too: the server's "0m" would be the browser's "soon" a moment
    // later.
    if (diffMs < 60_000) return "soon";
    if (absMs < 4 * 3_600_000) return shortDur(absMs);
    // Only calendar days need the time zone, and each format only its own branch: a list
    // formats a label for every card as it renders.
    const target = inZone(at, timeZone);
    const n = inZone(dayjs(now), timeZone);
    const fmtTime = () => target.locale(getDayjsLocale(lang)).format("LT");
    if (isSameDay(target, n)) return fmtTime();
    if (isNextDay(target, n)) return `${shortLabel("tom", lang)} ${fmtTime()}`;
    if (absMs < 7 * 86_400_000)
      return `${target.locale(getDayjsLocale(lang)).format("ddd")} ${fmtTime()}`;
    return sameYear(target, n) ? target.format("M/D") : target.format("M/D/YY");
  }
  // past
  const loc = intlLocale(lang, "date");
  if (absMs < 60_000) return diffMs > 0 ? "soon" : "just now";
  if (absMs < 86_400_000) {
    const rtf = relativeTimeFormatter(loc);
    return absMs < 3_600_000
      ? rtf.format(Math.round(diffMs / 60_000), "minute")
      : rtf.format(Math.round(diffMs / 3_600_000), "hour");
  }
  return pastDateFormat(loc, timeZone)(at.valueOf());
}

// A past date with its time ("Dec 21, 9:00 AM"), the same in every browser and on the server.
// Engines format the two together differently (Safari and Bun, which renders the page, say
// "Dec 21 at 9:00 AM", where Chrome says "Dec 21, 9:00 AM"), and the server's text must be the
// browser's, or React renders the part of the page again. Formatted apart, the date and the time
// agree, so they're joined here: with a space where the locale joins them with one, else a comma.
const pastDateFormats: Record<string, (at: number) => string> = {};

function pastDateFormat(locale: string, timeZone?: string) {
  const key = `${locale}|${timeZone ?? ""}`;
  return (pastDateFormats[key] ||= pastDateFormatFor(locale, timeZone));
}

function pastDateFormatFor(locale: string, timeZone?: string) {
  const dateFormat = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone });
  const timeFormat = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
  // Some engines end the time with a word others leave out (Thai's "น."): it's left out.
  const time = (at: number) => {
    const parts = timeFormat.formatToParts(at);
    while (parts.at(-1)?.type === "literal") parts.pop();
    return parts.map((part) => part.value).join("");
  };
  // Where the locale puts the time, and what goes between, from how it formats them together.
  const sample = Date.UTC(2000, 0, 2, 3, 4);
  const both = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(sample);
  const [d, t] = [both.indexOf(dateFormat.format(sample)), both.indexOf(time(sample))];
  const timeFirst = t >= 0 && d > t;
  const between = timeFirst
    ? both.slice(t + time(sample).length, d)
    : both.slice(d + dateFormat.format(sample).length, t);
  const joiner = d >= 0 && t >= 0 && /^\s+$/.test(between) ? " " : ", ";
  return (at: number) =>
    (timeFirst
      ? time(at) + joiner + dateFormat.format(at)
      : dateFormat.format(at) + joiner + time(at)
    ).replace(/[\u00a0\u202f]/g, " ");
}

function isSameDay(a: any, b: any) {
  return a.format("YYYY-MM-DD") === b.format("YYYY-MM-DD");
}
function sameYear(a: any, b: any) {
  return a.format("YYYY") === b.format("YYYY");
}
function shortDur(ms: number) {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60),
    rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}
function shortLabel(key: "tom" | "yest", lang: string) {
  const en = key === "tom" ? "Tom" : "Yest";
  const l = (lang || "en").toLowerCase();
  if (l.startsWith("ja")) return key === "tom" ? "明日" : "昨日";
  if (l.startsWith("zh")) return key === "tom" ? "明天" : "昨天";
  return en;
}

export const elapsedLiveDuration = (start: string | number | Date, now = Date.now()) =>
  formatDuration(dayjs(now).diff(dayjs(start)));

export const viewerCountText = (v: any, lang: string) => {
  const n = getLiveViewerCount(v);
  return n > 0 ? formatCount(n, lang) : "";
};
