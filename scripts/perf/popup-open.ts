// How long the nav's popups take to open after a press, and the code each loads at that moment, on
// a page that has just settled (as a phone: 390, 4× CPU slowdown, 100ms latency). A popup's code
// that isn't loaded yet is fetched when it's pressed; this shows what that wait costs.
//
//   bun scripts/perf/popup-open.ts <base> [--runs=3] [--path=/library] [--settle=2500]
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith("--"))?.replace(/\/$/, "");
const opt = (k: string, d: string) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const RUNS = Number(opt("runs", "3"));
const PATH = opt("path", "/library");
const SETTLE = Number(opt("settle", "2500"));
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
// Each popup's trigger in the nav, by its accessible name.
const POPUPS = ["Playlist", "Settings", "Login"];

const browser = await chromium.launch({ channel: "chrome" });
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
for (const name of POPUPS) {
  const opens: number[] = [];
  const bytes: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent: IPHONE,
    });
    const p = await ctx.newPage();
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 100,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await p.goto(base + PATH, { waitUntil: "load" });
    await p.waitForTimeout(SETTLE);
    const trigger = p.getByRole("button", { name, exact: true }).first();
    const t0 = await p.evaluate(() => performance.now());
    await trigger.tap();
    // Open: a popup (dialog or popover) with content is on screen.
    await p
      .waitForFunction(
        () =>
          [...document.querySelectorAll('[role="dialog"], [data-slot="popover-content"]')].some(
            (e) => (e as HTMLElement).offsetHeight > 40,
          ),
        null,
        { timeout: 10000, polling: "raf" },
      )
      .catch(() => {});
    const r = await p.evaluate((start) => {
      const loaded = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter((e) => e.startTime >= start - 50 && /\.js(\?|$)/.test(e.name))
        .reduce((s, e) => s + e.transferSize, 0);
      return { open: performance.now() - start, loaded };
    }, t0);
    opens.push(r.open);
    bytes.push(r.loaded);
    await ctx.close();
  }
  console.log(
    `${name.padEnd(9)} opens in ${Math.round(median(opens))}ms ` +
      `(${opens.map(Math.round).join(", ")}), code loaded on press ${Math.round(median(bytes) / 1024)}KB`,
  );
}
await browser.close();
