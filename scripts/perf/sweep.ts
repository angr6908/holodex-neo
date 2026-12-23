// Every route × width × kind of visit, once each: what changed on screen after its first paint.
//
//   bun scripts/perf/sweep.ts <base> [--routes=a,b] [--widths=390,1440] [--jobs=6]
//       [--kinds=first,revisit,spa,back,tab] [--cold-watch=N] [--out=file] [--any-load]
//
// <base> is a production server, behind proxy.mjs (release-check.sh starts both). Every visit runs
// at 4× CPU slowdown with 100ms added latency; 390 is an iPhone, 1440 a desktop.
// Kinds: first (fresh browser), revisit (same browser: cache, cookies and storage warm), spa
// (in-app navigation from another page), back (history back to where the spa visit came from), tab
// (clicking the page's tabs). --cold-watch=N adds N first visits per width to watch pages of
// videos the server hasn't seen (past videos picked at random from Holodex), in both address forms.
// Findings per visit, after its first paint:
//   removed  a visible element that drew something taken off screen (shown for N ms)
//   text     visible text that changed (clocks and countdowns ticking are left out of the summary)
//   img      a visible image whose source changed
//   shift    a layout shift, with what moved where
//   reload   an in-app navigation that became a full page load (and why, when a request failed)
//   error    a console error or page error (hydration mismatches included), or a failed request
// Exits 1 when any visit has a finding the summary keeps.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { cpus, loadavg } from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith("--"))?.replace(/\/$/, "");
if (!base) throw new Error("usage: sweep.ts <base> [--routes=] [--widths=] [--kinds=] [--jobs=]");
const opt = (k: string, d: string) =>
  (args.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d).split(",").filter(Boolean);
const KINDS = opt("kinds", "first,revisit,spa,back,tab");
const WIDTHS = opt("widths", "390,1440").map(Number);
const JOBS = Number(opt("jobs", "6")[0]);
const ONLY = opt("routes", "");
const COLD_WATCH = Number(opt("cold-watch", "0")[0]);
const OUT = opt("out", new URL("./out/sweep.json", import.meta.url).pathname)[0];
// The browser's time zone; the proxy adds it to requests as Vercel does (its ZONE).
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CH = "UCu2n3qHuOuQIygREMnWeQWg";
const home = (tab: number, extra: object = {}) => ({
  "holodex-neo-home": encodeURIComponent(
    JSON.stringify({ viewMode: "streams", isFavPage: false, tab, ...extra }),
  ),
});

type Route = {
  name: string;
  path: string;
  from?: string;
  cookies?: Record<string, string>;
  tabs?: "home" | "channel" | "edit";
  // A route that can be visited cold only once: these kinds, at this width.
  kinds?: string[];
  width?: number;
};
const ROUTES: Route[] = [
  { name: "home-live", path: "/", from: `/channel/${CH}`, tabs: "home" },
  { name: "home-archive", path: "/", from: `/channel/${CH}`, cookies: home(1) },
  { name: "home-clips", path: "/", from: `/channel/${CH}`, cookies: home(2) },
  {
    name: "home-channels",
    path: "/",
    from: `/channel/${CH}`,
    cookies: home(0, { viewMode: "channels" }),
  },
  {
    name: "home-favorites",
    path: "/",
    from: `/channel/${CH}`,
    cookies: home(0, { isFavPage: true }),
  },
  { name: "home-org", path: "/?org=Nijisanji", from: `/channel/${CH}` },
  { name: "watch-live", path: "/watch/3KAQNVt6YIk" },
  { name: "watch-past", path: "/watch/BBUmJrGleoA" },
  { name: "watch-query", path: "/watch?v=kyyOmPWHF5I" },
  { name: "watch-t", path: "/watch/kyyOmPWHF5I?t=120" },
  { name: "multiview", path: "/multiview" },
  { name: "multiview-layout", path: "/multiview/AAMMchat0,MAMM3KAQNVt6YIk" },
  { name: "channel", path: `/channel/${CH}`, tabs: "channel" },
  { name: "channel-p2", path: `/channel/${CH}?page=2`, from: `/channel/${CH}` },
  { name: "channel-clips", path: `/channel/${CH}/clips`, from: `/channel/${CH}` },
  { name: "channel-collabs", path: `/channel/${CH}/collabs`, from: `/channel/${CH}` },
  { name: "channel-about", path: `/channel/${CH}/about`, from: `/channel/${CH}` },
  // As the app links a search (buildSearchUrl): its filters as CSV.
  { name: "search", path: "/search?q=type%2Cvalue%2Ctext%0Atopic%2Csinging%2Csinging" },
  { name: "search-empty", path: "/search" },
  { name: "library", path: "/library" },
  { name: "login", path: "/login" },
  { name: "settings", path: "/settings" },
  { name: "extension", path: "/extension" },
  { name: "addChannel", path: "/addChannel" },
  { name: "add_placeholder", path: "/add_placeholder" },
  { name: "relaybot", path: "/relaybot" },
  { name: "tlclient", path: "/tlclient" },
  { name: "scripteditor", path: "/scripteditor" },
  { name: "scriptmanager", path: "/scriptmanager" },
  { name: "edit-video", path: "/edit/video/BBUmJrGleoA", tabs: "edit" },
  {
    name: "edit-mentions",
    path: "/edit/video/BBUmJrGleoA/mentions",
    from: "/edit/video/BBUmJrGleoA",
  },
  { name: "not-found", path: "/nope" },
];

// Past videos the server can't hold yet: old ones, from far down Holodex's list, so no kept list
// (live, home Archive and Clips first pages) has them.
async function coldWatchRoutes(perWidth: number): Promise<Route[]> {
  const offset = 2000 + Math.floor(Math.random() * 20000);
  const res = await fetch(
    `https://holodex.net/api/v2/videos?status=past&type=stream&limit=${perWidth * WIDTHS.length}` +
      `&offset=${offset}`,
    { headers: { origin: "https://holodex.net", referer: "https://holodex.net/" } },
  );
  if (!res.ok) throw new Error(`cold-watch: Holodex answered ${res.status}`);
  const ids = ((await res.json()) as { id: string }[]).map((v) => v.id);
  return ids.map((id, i) => ({
    name: `cold-watch-${i}`,
    // Both address forms: /watch/<id> and /watch?v=<id>.
    path: i % 2 ? `/watch?v=${id}` : `/watch/${id}`,
    kinds: ["first"],
    width: WIDTHS[Math.floor(i / perWidth)],
  }));
}

// The sweep's timing is fixed (it waits set times for a page to settle), so a machine already busy
// with other work shows as findings that aren't the app's: navigations not done in time, tab clicks
// timing out. It waits for the machine to calm down first. (The sweep's own six browsers and the
// server then drive the load to 20–30 on 8 cores, with no such findings.)
const LOAD_LIMIT = cpus().length / 2;
async function waitForQuietMachine() {
  if (args.includes("--any-load")) return;
  for (let waited = 0; loadavg()[0] > LOAD_LIMIT; waited += 15) {
    if (waited >= 900) throw new Error(`load still ${loadavg()[0].toFixed(1)} after 15 minutes`);
    if (waited % 60 === 0)
      console.error(`waiting for load ${loadavg()[0].toFixed(1)} to drop under ${LOAD_LIMIT}…`);
    await new Promise((r) => setTimeout(r, 15000));
  }
}

// Runs in the page: remembers when each element was first in a drawn frame, and reports what
// visible content went away or changed after that.
function probe() {
  const w = window as any;
  w.__t0 = 0;
  w.__f = [];
  w.__seen = new WeakMap<Element, number>();
  const desc = (e: Element) => {
    const r = e.getBoundingClientRect();
    const cls =
      typeof e.className === "string" ? e.className.split(/\s+/).slice(0, 4).join(".") : "";
    const txt = (e.textContent || (e as HTMLImageElement).alt || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 70);
    const [x, y, wd, ht] = [r.x, r.y, r.width, r.height].map(Math.round);
    const name = `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${cls ? "." + cls : ""}`;
    return `<${name}> ${wd}x${ht}@${x},${y} "${txt}"`;
  };
  const visible = (e: Element) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return (
      r.width * r.height >= 16 &&
      r.bottom > 0 &&
      r.top < innerHeight &&
      r.right > 0 &&
      r.left < innerWidth &&
      cs.visibility !== "hidden" &&
      Number(cs.opacity) > 0.05
    );
  };
  const sizes = new WeakMap<Element, string>();
  // Whether an element draws anything itself: text of its own, a replaced element (image, frame,
  // field), a background, a border, a shadow. A box that draws nothing leaving changes no pixel.
  const painted = new WeakMap<Element, boolean>();
  const drawsItself = (e: Element) => {
    if (/^(img|svg|video|iframe|canvas|input|textarea|select|picture)$/i.test(e.tagName))
      return true;
    for (const n of e.childNodes) if (n.nodeType === 3 && n.nodeValue!.trim()) return true;
    const cs = getComputedStyle(e);
    if (cs.backgroundImage !== "none" || cs.boxShadow !== "none") return true;
    if (!/rgba\([^)]*,\s*0\)$|transparent/.test(cs.backgroundColor)) return true;
    return ["Top", "Right", "Bottom", "Left"].some(
      (side) =>
        parseFloat((cs as any)[`border${side}Width`]) > 0 &&
        (cs as any)[`border${side}Style`] !== "none",
    );
  };
  // An image that never loaded (still loading, or failed: a banner host refusing it) drew nothing,
  // so taking it away changes no pixel either.
  const drew = (el: Element) =>
    painted.get(el) && !(el instanceof HTMLImageElement && el.naturalWidth === 0);
  const drewSomething = (root: Element) =>
    (w.__seen.has(root) && drew(root)) ||
    [...root.querySelectorAll("*")].some((el) => w.__seen.has(el) && drew(el));
  const frame = () => {
    const now = performance.now();
    if (document.body)
      for (const e of document.body.getElementsByTagName("*")) {
        if (w.__seen.has(e)) continue;
        const r = e.getBoundingClientRect();
        // Seen once drawn: in the viewport and not hidden (a placeholder kept hidden for its first
        // 300ms isn't).
        if (
          r.width * r.height >= 16 &&
          r.bottom > 0 &&
          r.top < innerHeight &&
          e.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        ) {
          w.__seen.set(e, now);
          sizes.set(e, desc(e));
          painted.set(e, drawsItself(e));
        }
      }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const push = (kind: string, s: string, extra?: object) =>
    w.__f.push({ t: Math.round(performance.now() - w.__t0), kind, s, ...extra });
  // The frame from another site drawn over a point, if any: what was under it showed only until
  // that frame first painted (collect asks the frame when that was).
  let frames = 0;
  const frameOver = (rect: string | undefined) => {
    const m = rect?.match(/ (\d+)x(\d+)@(-?\d+),(-?\d+) /);
    if (!m) return undefined;
    const top = document.elementFromPoint(+m[3] + +m[1] / 2, +m[4] + +m[2] / 2);
    if (top?.tagName !== "IFRAME") return undefined;
    return ((top as HTMLElement).dataset.sweepFrame ??= String(++frames));
  };
  const shownSinceStart = (el: Element) => w.__seen.get(el) >= w.__t0 && visible(el);
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === "characterData") {
        // A comment (React's markers for its streamed parts) is never drawn.
        if (m.target.nodeType === 8) continue;
        const el = m.target.parentElement;
        if (el && shownSinceStart(el) && m.oldValue !== m.target.nodeValue)
          push(
            "text",
            `"${(m.oldValue || "").slice(0, 50)}" → ` +
              `"${(m.target.nodeValue || "").slice(0, 50)}" in ${desc(el).slice(0, 90)}`,
          );
      } else if (m.type === "attributes") {
        const el = m.target as Element;
        if (shownSinceStart(el))
          push(
            "img",
            `${m.attributeName}: ${(m.oldValue || "").slice(-50)} → ` +
              `${(el.getAttribute(m.attributeName!) || "").slice(-50)} ${desc(el).slice(0, 80)}`,
          );
      } else {
        const textOf = (nodes: NodeList) =>
          [...nodes]
            .filter((n) => n.nodeType === 3)
            .map((n) => n.nodeValue)
            .join("");
        const removedText = textOf(m.removedNodes);
        const addedText = textOf(m.addedNodes);
        const el = m.target as Element;
        if (
          removedText.trim() &&
          removedText !== addedText &&
          el.nodeType === 1 &&
          shownSinceStart(el)
        )
          push(
            "text",
            `"${removedText.slice(0, 50)}" → "${addedText.slice(0, 50)}" in ` +
              desc(el).slice(0, 90),
          );
        for (const n of m.removedNodes) {
          if (n.nodeType !== 1) continue;
          const e = n as Element;
          if (/^(SCRIPT|STYLE|LINK|TEMPLATE|META|NOSCRIPT)$/.test(e.tagName)) continue;
          const at = w.__seen.get(e);
          // Shown in a frame after the visit started (the old page leaving on navigation is
          // expected).
          if (at === undefined || at < w.__t0) continue;
          if (!drewSomething(e)) continue;
          push("removed", `(on screen ${Math.round(performance.now() - at)}ms) ${sizes.get(e)}`, {
            under: frameOver(sizes.get(e)),
            seenAt: at,
            removedAt: performance.now(),
          });
        }
      }
    }
  }).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    characterDataOldValue: true,
    attributes: true,
    attributeFilter: ["src", "srcset"],
    attributeOldValue: true,
  });
  new PerformanceObserver((l) =>
    l.getEntries().forEach((e: any) => {
      if (e.hadRecentInput || e.value < 0.001) return;
      const rect = (r: DOMRectReadOnly) =>
        `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      const moved = (e.sources || []).map(
        (s: any) =>
          `${s.node?.nodeType === 1 ? desc(s.node).slice(0, 80) : s.node?.nodeName} ` +
          `[${rect(s.previousRect)} → ${rect(s.currentRect)}]`,
      );
      push("shift", `${e.value.toFixed(4)} at ${Math.round(e.startTime)} ${moved.join(" | ")}`, {
        at: e.startTime,
      });
    }),
  ).observe({ type: "layout-shift", buffered: true });
}

type Finding = { t: number; kind: string; s: string };
type Visit = { route: string; width: number; kind: string; fcp?: number; findings: Finding[] };
const results: Visit[] = [];
const destroyed = (e: unknown) =>
  /Execution context was destroyed|Cannot find context/.test(String(e));

async function collect(p: Page, route: Route, width: number, kind: string, errors: string[]) {
  const loads = kind === "first" || kind === "revisit";
  await p.waitForTimeout(loads ? 3000 : 2500);
  const visit: Visit = { route: route.name, width, kind, findings: [] };
  try {
    const r = await p.evaluate(() => ({
      f: (window as any).__f.filter((x: any) => x.t >= 0),
      fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? -1),
    }));
    // Something removed from under another site's frame showed until that frame's first paint.
    const origin = await p.evaluate(() => performance.timeOrigin);
    const paintOf = async (id: string) => {
      for (const f of p.frames()) {
        const el = await f.frameElement().catch(() => null);
        if ((await el?.getAttribute("data-sweep-frame").catch(() => null)) !== id) continue;
        const at = await f
          .evaluate(() => {
            const e = performance.getEntriesByName("first-contentful-paint")[0];
            return e ? performance.timeOrigin + e.startTime : 0;
          })
          .catch(() => 0);
        return at ? at - origin : Infinity;
      }
      return Infinity;
    };
    for (const x of r.f) {
      if (x.kind !== "removed" || !x.under) continue;
      const shown = Math.round(Math.min(x.removedAt, await paintOf(x.under)) - x.seenAt);
      const until = `(on screen ${shown}ms, then under its frame's paint)`;
      x.s = shown < 17 ? "" : x.s.replace(/^\(on screen \d+ms\)/, until);
    }
    visit.fcp = loads ? r.fcp : undefined;
    // A revisit is a same-origin navigation: Chrome holds the previous page on screen until the new
    // one's first contentful paint, so a shift before it was never seen (one was, at 232ms with the
    // first paint at 244ms, while the HTML was still being parsed under the sweep's load).
    const unseen = (x: any) => kind === "revisit" && x.kind === "shift" && x.at < r.fcp;
    visit.findings = r.f.filter((x: any) => x.s !== "" && !unseen(x));
    await p.evaluate(() => {
      (window as any).__f = [];
    });
  } catch (e) {
    if (!destroyed(e)) throw e;
    // The document was replaced under the measurement: Next turns an in-app navigation into a
    // full page load when its request for the page fails.
    visit.findings.push({ t: -1, kind: "reload", s: `document replaced, now at ${p.url()}` });
    await p.waitForLoadState("load").catch(() => {});
  }
  visit.findings.push(...errors.splice(0).map((s) => ({ t: -1, kind: "error", s })));
  results.push(visit);
}
const startVisit = (p: Page) =>
  p.evaluate(() => {
    const w = window as any;
    w.__t0 = performance.now();
    w.__f = [];
  });
// In-app navigations are done when the address is the one asked for: under load they take longer
// than any fixed wait, and going back before one has landed leaves the app instead.
const atPath = (p: Page, path: string) =>
  p
    .waitForFunction((want) => location.pathname + location.search === want, path, {
      timeout: 10000,
    })
    .catch(() => {});

async function run(route: Route, width: number, browser: Browser) {
  const mobile = width < 768;
  const kinds = route.kinds ?? KINDS;
  const ctx: BrowserContext = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 900 },
    isMobile: mobile,
    hasTouch: mobile,
    ignoreHTTPSErrors: true,
    timezoneId: ZONE,
    ...(mobile ? { userAgent: IPHONE } : {}),
  });
  if (route.cookies)
    await ctx.addCookies(
      Object.entries(route.cookies).map(([name, value]) => ({ name, value, url: base })),
    );
  await ctx.addInitScript(probe);
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on("console", (m) => {
    if (m.type() === "error" && !/401|Failed to load resource/.test(m.text()))
      errors.push(m.text().slice(0, 300));
  });
  p.on("pageerror", (e) => errors.push(`pageerror ${e.message.slice(0, 300)}`));
  // Failed requests to the app itself (a failed page request is what turns a navigation into a
  // reload); requests cut off by a navigation are expected.
  p.on("response", (r) => {
    if (r.status() >= 500 && r.url().startsWith(base))
      errors.push(`HTTP ${r.status()} ${r.url().slice(base.length, base.length + 120)}`);
  });
  p.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (r.url().startsWith(base) && !/ERR_ABORTED/.test(why))
      errors.push(`request failed (${why}) ${r.url().slice(base.length, base.length + 120)}`);
  });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 100,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  const go = (path: string) =>
    p
      .goto(base + path, { waitUntil: "load", timeout: 60000 })
      .catch((e) => errors.push(`goto ${e.message.slice(0, 100)}`));
  try {
    if (kinds.includes("first")) {
      await go(route.path);
      await collect(p, route, width, "first", errors);
    }
    if (kinds.includes("revisit")) {
      await go(route.path);
      await collect(p, route, width, "revisit", errors);
    }
    if (kinds.includes("spa") || kinds.includes("back")) {
      const from = route.from ?? "/";
      await go(from);
      await p.waitForTimeout(2500);
      errors.splice(0);
      await startVisit(p);
      await p.evaluate((path) => (window as any).next.router.push(path), route.path);
      await atPath(p, route.path);
      await collect(p, route, width, "spa", errors);
      if (kinds.includes("back")) {
        await startVisit(p).catch(() => {});
        await p.evaluate(() => history.back()).catch(() => {});
        await atPath(p, from);
        const backRoute = { ...route, name: `${route.name}→back(${from})` };
        await collect(p, backRoute, width, "back", errors);
      }
    }
    if (kinds.includes("tab") && route.tabs) {
      await go(route.path);
      await p.waitForTimeout(2500);
      errors.splice(0);
      const targets = {
        home: ["Archive", "Clips", "Channels", "Live / Upcoming"],
        channel: ["clips", "collabs", "about", ""],
        edit: ["Mentions", "Music", "Topic"],
      }[route.tabs];
      for (const name of targets) {
        const el =
          route.tabs === "home"
            ? p.locator(`#mainNavHomeControls [aria-label="${name}"]`).first()
            : route.tabs === "channel"
              ? p.locator(`a[href="/channel/${CH}${name ? "/" + name : ""}"]`).first()
              : p.getByRole("tab", { name: new RegExp(name, "i") }).first();
        const tabRoute = { ...route, name: `${route.name} tab:${name}` };
        if (!(await el.count())) {
          results.push({
            route: tabRoute.name,
            width,
            kind: "tab",
            findings: [{ t: -1, kind: "error", s: "tab not found" }],
          });
          continue;
        }
        await startVisit(p);
        // As long as an in-app navigation may take under load (atPath). The last line of
        // Playwright's log says what held the click: something over the tab, or the tab moving.
        await el.click({ timeout: 10000 }).catch((e: Error) => {
          const held = e.message.trim().split("\n").pop()?.trim() ?? "";
          errors.push(`tab click ${name}: ${e.message.split("\n")[0].slice(0, 60)} (${held})`);
        });
        await collect(p, tabRoute, width, "tab", errors);
      }
    }
  } finally {
    await ctx.close();
  }
}

// Text that changed only because time passed: a clock or duration moving on a little ("1:02:03" →
// "1:02:04"), a countdown crossing a unit ("2h 1m" → "2h", "1h" → "59m"), a card's start time
// turning into a countdown 4h before it ("12:00 PM" → "4h"), or other text differing only in its
// numbers (a viewer count). A time of day changing to another ("10:00 AM" → "6:00 PM") is no tick:
// that is times drawn in the wrong zone and redrawn, which production must never do.
const DURATION = /^\d+(:\d{2}){1,2}$/;
const COUNTDOWN = /^(\d+h( \d+m)?|\d+m|soon)$/;
const TIME_OF_DAY = /^\d{1,2}:\d{2} ?[AP]M$/;
const seconds = (t: string) => t.split(":").reduce((s, n) => s * 60 + Number(n), 0);
const minutes = (t: string) =>
  Number(t.match(/(\d+)h/)?.[1] ?? 0) * 60 + Number(t.match(/(\d+)m/)?.[1] ?? 0);
function timePassing(f: Finding) {
  const m = f.kind === "text" && f.s.match(/^"(.*?)" → "(.*?)"/);
  if (!m) return false;
  const [, a, b] = m;
  if (DURATION.test(a) && DURATION.test(b)) return Math.abs(seconds(b) - seconds(a)) <= 300;
  if (COUNTDOWN.test(a) && COUNTDOWN.test(b)) return Math.abs(minutes(b) - minutes(a)) <= 5;
  if ((TIME_OF_DAY.test(a) || DURATION.test(a)) && COUNTDOWN.test(b)) return true;
  if (/\d{1,2}:\d{2}/.test(a + b)) return false;
  return a.replace(/\d+/g, "#") === b.replace(/\d+/g, "#");
}

await waitForQuietMachine();
const routes = [
  ...ROUTES.filter((r) => !ONLY.length || ONLY.includes(r.name)),
  ...(COLD_WATCH > 0 ? await coldWatchRoutes(COLD_WATCH) : []),
];
const jobs = routes.flatMap((r) => (r.width ? [r.width] : WIDTHS).map((w) => [r, w] as const));
const startLoad = loadavg()[0];
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required"],
});
let next = 0;
await Promise.all(
  Array.from({ length: JOBS }, async () => {
    while (next < jobs.length) {
      const [r, w] = jobs[next++];
      await run(r, w, browser).catch((e) =>
        results.push({
          route: r.name,
          width: w,
          kind: "crash",
          findings: [{ t: -1, kind: "error", s: String(e).slice(0, 200) }],
        }),
      );
    }
  }),
);
await browser.close();
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(results, null, 1));

results.sort((a, b) => a.route.localeCompare(b.route) || a.width - b.width);
const flagged = results
  .map((r) => ({ ...r, kept: r.findings.filter((f) => !timePassing(f)) }))
  .filter((r) => r.kept.length);
for (const r of flagged) {
  console.log(`\n${r.route} @${r.width} ${r.kind}${r.fcp ? ` fcp=${r.fcp}` : ""}`);
  for (const f of r.kept.slice(0, 8))
    console.log(`  ${String(f.t).padStart(5)} ${f.kind.padEnd(7)} ${f.s}`);
  if (r.kept.length > 8) console.log(`  … ${r.kept.length - 8} more`);
}
const load = `load ${startLoad.toFixed(1)} on ${cpus().length} cores at the start`;
console.log(
  `\n${results.length} visits: ${results.length - flagged.length} with nothing changing after ` +
    `first paint but time passing, ${flagged.length} with findings (${load}). Saved to ${OUT}`,
);
process.exit(flagged.length ? 1 : 0);
