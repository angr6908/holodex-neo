// Record what a page shows, frame by frame, in the installed Chrome: for finding what the sweep
// flagged, and for proving a fix (run it 5–10 times: a frame painted before hydration shows up in
// only some runs).
//
//   bun scripts/perf/frames.ts <url> [shotDir] [--width=1440] [--cpu=4] [--latency=100]
//       [--mbps=<download limit, for judging byte cuts>] [--reopen] [--warm] [--before='<js run in the page before the measured visit>'] [--quiet]
//
// Logs each change in what the page shows, every layout shift and paint, LCP and React's first
// commit (hydration), on the page's own clock (ms since navigation). With shotDir, saves every
// composited frame as f###-at<ms>ms.png on the same clock.
// --warm: visit once in the same tab first (HTTP cache warm). --reopen: visit, close the tab, open
// a new one (same cache and storage). --before: run JS in a first visit, then measure a reload.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const option = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const [url, shotDir] = args.filter((a) => !a.startsWith("--"));
const width = Number(option("width") ?? 1440);
const quiet = args.includes("--quiet");
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--ignore-certificate-errors"],
});
const context = await browser.newContext({
  viewport: { width, height: width < 768 ? 844 : 900 },
  isMobile: width < 768,
  hasTouch: width < 768,
  ignoreHTTPSErrors: true,
});

await context.addInitScript(() => {
  const w = window as any;
  const log: string[] = (w.__log = []);
  w.__sum = { cls: 0, shifts: 0 };
  const note = (msg: string) =>
    log.push(`${String(Math.round(performance.now())).padStart(5)}ms ${msg}`);
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    inject(r: any) {
      this.renderers.set(1, r);
      return 1;
    },
    onCommitFiberRoot() {
      if (w.__sum.hydrated == null) {
        w.__sum.hydrated = performance.now();
        note("REACT first commit (hydration)");
      }
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as any[]) {
      if (e.hadRecentInput) continue;
      w.__sum.cls += e.value;
      w.__sum.shifts++;
      const moved = e.sources?.map((s: any) => {
        const n = s.node;
        const cls = String(n?.className ?? "").slice(0, 40);
        const name = n ? `${n.nodeName}${n.id ? `#${n.id}` : ""}.${cls}` : "?";
        const [a, b] = [s.previousRect, s.currentRect];
        const r = Math.round;
        return `${name} x${r(a.x)}→${r(b.x)} y${r(a.y)}→${r(b.y)} h${r(a.height)}→${r(b.height)}`;
      });
      note(`LAYOUT SHIFT ${e.value.toFixed(4)} ${moved?.join(" | ")}`);
    }
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) =>
    list.getEntries().forEach((e) => {
      if (e.name === "first-contentful-paint") w.__sum.fcp = e.startTime;
      note(`PAINT ${e.name}`);
    }),
  ).observe({ type: "paint", buffered: true });
  new PerformanceObserver((list) =>
    list.getEntries().forEach((e: any) => {
      w.__sum.lcp = e.startTime;
      const cls = String(e.element?.className ?? "").slice(0, 30);
      note(`LCP ${e.element?.nodeName}.${cls} ${e.url ? e.url.slice(0, 60) : ""}`);
    }),
  ).observe({ type: "largest-contentful-paint", buffered: true });

  let last: Record<string, any> = {};
  const text = (el: Element | null) =>
    (el as HTMLElement | null)?.innerText?.replace(/\s+/g, " ").trim() ?? "";
  const hash = (s: string) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  };
  const inView = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.width > 0 && r.height > 0;
  };
  const tick = () => {
    const h = document.documentElement;
    const header = document.querySelector("header, nav");
    const main = document.querySelector("main") ?? document.body;
    const mainText = text(main);
    const imgs = [...document.querySelectorAll("img")].filter(inView) as HTMLImageElement[];
    const state: Record<string, any> = {
      theme:
        `${h.classList.contains("dark") ? "dark" : "light"}` +
        `${document.getElementById("holodex-theme-vars") ? "+custom" : ""}` +
        ` bg=${getComputedStyle(document.body).backgroundColor}`,
      navVars: `${getComputedStyle(h).getPropertyValue("--nav-total-height").trim()}`,
      nav: text(header).slice(0, 140),
      main: `${mainText.length}ch #${hash(mainText)} "${mainText.slice(0, 70)}"`,
      cards: document.querySelectorAll('a[href^="/watch/"]').length,
      pictures: `${imgs.filter((i) => i.complete && i.naturalWidth).length}/${imgs.length} loaded`,
      skeletons: document.querySelectorAll('[data-slot="skeleton"], .animate-pulse').length,
      spinners: [
        ...document.querySelectorAll('[data-slot="spinner"], .animate-spin, [role="progressbar"]'),
      ].filter(inView).length,
      height: Math.round(document.documentElement.scrollHeight),
    };
    for (const [k, v] of Object.entries(state)) if (last[k] !== v) note(`${k}: ${v}`);
    last = state;
    if (performance.now() < 8000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

if (args.includes("--reopen") || option("before") || args.includes("--warm")) {
  const first = await context.newPage();
  await first.goto(url, { waitUntil: "networkidle" }).catch(() => {});
  if (option("before")) {
    await first.evaluate(option("before")!);
    await first.reload({ waitUntil: "networkidle" }).catch(() => {});
  }
  await first.waitForTimeout(1000);
  if (!args.includes("--warm")) await first.close();
}

const page = await context.newPage();
const cdp = await context.newCDPSession(page);
if (Number(option("cpu") ?? 1) > 1)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(option("cpu")) });
if (option("latency") || option("mbps"))
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: Number(option("latency") ?? 0),
    downloadThroughput: option("mbps") ? (Number(option("mbps")) * 1e6) / 8 : -1,
    uploadThroughput: -1,
  });
const frames: { data: string; at: number }[] = [];
if (shotDir) {
  mkdirSync(shotDir, { recursive: true });
  cdp.on("Page.screencastFrame", ({ data, sessionId, metadata }) => {
    frames.push({ data, at: metadata.timestamp! });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1 });
}
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
await page.goto(url, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
await page.waitForTimeout(3000);
const { log, sum } = await page.evaluate(() => ({
  log: (window as any).__log,
  sum: (window as any).__sum,
}));
if (!quiet) console.log(log.join("\n"));
console.log(
  `SUMMARY fcp=${Math.round(sum.fcp)} lcp=${Math.round(sum.lcp)} ` +
    `hydrated=${Math.round(sum.hydrated)} cls=${sum.cls.toFixed(4)} shifts=${sum.shifts}` +
    (errors.length ? ` errors=${errors.join(";")}` : ""),
);
if (shotDir) {
  const origin = await page.evaluate(() => performance.timeOrigin);
  frames.forEach((f, i) => {
    const name = `f${String(i).padStart(3, "0")}-at${Math.round(f.at * 1000 - origin)}ms.jpg`;
    writeFileSync(`${shotDir}/${name}`, Buffer.from(f.data, "base64"));
  });
  console.log(`${frames.length} frames saved to ${shotDir}`);
}
await browser.close();
