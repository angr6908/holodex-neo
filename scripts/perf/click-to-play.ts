// From pressing a video card on the home page to the video playing: when the watch page renders,
// the player's frame is made, YouTube's player is ready and plays, and when the chat and the
// first video bytes are requested (all from the click). 100ms added latency.
//
//   bun scripts/perf/click-to-play.ts <base> [width=1440] [cpuSlowdown=1] [videoId]
//
// Measured with it: desktop 2171 → 1498ms and a slow phone 2139 → 1842ms once the live chat
// stopped loading alongside the player (they share a process and download at the same time).
// A bare YouTube player on an empty page takes about 1578ms, so most of what is left is YouTube's.
import { chromium } from "playwright-core";

const [base, width = "1440", cpu, want] = process.argv.slice(2);
const w = Number(width);
const phone = w < 768;
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--ignore-certificate-errors", "--autoplay-policy=no-user-gesture-required"],
});
const ctx = await browser.newContext({
  viewport: { width: w, height: phone ? 844 : 900 },
  isMobile: phone,
  hasTouch: phone,
  ignoreHTTPSErrors: true,
});
await ctx.addInitScript(() => {
  const x = window as any;
  x.__ev = [];
  new PerformanceObserver(() => {}).observe({ type: "longtask", buffered: true });
  const note = (s: string) => {
    const at = String(Math.round(performance.now() - x.__t0)).padStart(5);
    if (x.__t0 != null) x.__ev.push(`${at}ms ${s}`);
  };
  const states: Record<string, string> = {
    "-1": "unstarted", 0: "ended", 1: "PLAYING", 2: "paused", 3: "buffering", 5: "cued",
  };
  // YouTube's player reports its state to the page by postMessage.
  addEventListener("message", (e) => {
    if (!String(e.origin).includes("youtube")) return;
    try {
      const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      const st = d?.info?.playerState ?? (d?.event === "onStateChange" ? d.info : undefined);
      if (d?.event === "onReady") note("player ready");
      if (st != null && x.__st !== st) {
        x.__st = st;
        note(`player state ${st} (${states[st]})`);
      }
    } catch {}
  });
  new MutationObserver((ms) =>
    ms.forEach((m) =>
      m.addedNodes.forEach((n: any) => {
        if (n.tagName === "IFRAME" && /youtube/.test(n.src)) {
          note("player iframe created");
          n.addEventListener("load", () => note("player iframe loaded"));
        }
        if (n.querySelector?.("h1") || n.tagName === "H1") note("watch page rendered");
      }),
    ),
  ).observe(document, { subtree: true, childList: true });
});
const p = await ctx.newPage();
const cdp = await ctx.newCDPSession(p);
await cdp.send("Network.emulateNetworkConditions", {
  offline: false,
  latency: 100,
  downloadThroughput: -1,
  uploadThroughput: -1,
});
if (cpu) await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(cpu) });
await p.goto(`${base}/`, { waitUntil: "networkidle", timeout: 60000 });
await p.waitForTimeout(1500);
const titled = want
  ? p.locator(`a.video-card-title[href="/watch/${want}"]`)
  : p.locator("a.video-card-title");
const card = p.locator("article").filter({ has: titled }).first();
// A desktop visitor's pointer passes over the card first, as the app's intent preloads expect.
if (!phone) await card.hover();
await p.waitForTimeout(300);
await p.evaluate(() => {
  (window as any).__t0 = performance.now();
});
const link = card.locator("a.video-card-title");
const href = await link.getAttribute("href");
await (phone ? link.tap() : link.click());
await p.waitForFunction(() => (window as any).__st === 1, null, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(300);
const out: string[] = await p.evaluate(() => {
  const x = window as any;
  const at = (ms: number) => String(Math.round(ms - x.__t0)).padStart(5);
  const req = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter((e) => e.startTime >= x.__t0 - 400 && /live_chat|videoplayback/.test(e.name))
    .map((e) => {
      const path = e.name.replace(/^https?:\/\/[^/]+/, "").slice(0, 60);
      return `${at(e.startTime)}ms request ${path} (done ${Math.round(e.responseEnd - x.__t0)}ms)`;
    });
  const long = (performance.getEntriesByType("longtask") as any[])
    .filter((e) => e.startTime >= x.__t0)
    .map((e) => `${at(e.startTime)}ms long task ${Math.round(e.duration)}ms`);
  return [...x.__ev, ...req, ...long].sort((a, b) => parseInt(a) - parseInt(b));
});
const pick = (re: RegExp) => out.find((l) => re.test(l))?.trim().split("ms")[0] ?? "-";
console.log(
  `${href}  page ${pick(/watch page rendered/)}  iframe ${pick(/iframe created/)}  ` +
    `ready ${pick(/player ready/)}  PLAYING ${pick(/PLAYING/)}  chat ${pick(/live_chat/)}  ` +
    `first video bytes ${pick(/videoplayback/)}`,
);
await browser.close();
