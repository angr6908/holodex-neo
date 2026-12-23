// What each page costs the browser on a first visit, as a phone (390, 4× CPU slowdown): bytes over
// the network by kind (compressed, as sent), and Chrome's own counters 4s after load: script,
// style and layout time, the JS heap and the DOM size. Medians of --runs fresh browsers.
//
//   bun scripts/perf/page-cost.ts <base> [--runs=3] [--width=390] [--paths=/,/library]
//
// Point it at the server itself (http://localhost:8092), not the proxy: the proxy passes bodies on
// decoded, so its byte counts would be the uncompressed sizes.
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith("--"))?.replace(/\/$/, "");
const opt = (k: string, d: string) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const RUNS = Number(opt("runs", "3"));
const WIDTH = Number(opt("width", "390"));
const CH = "UCu2n3qHuOuQIygREMnWeQWg";
const PATHS = opt(
  "paths",
  [
    "/",
    "/?org=Nijisanji",
    "/watch/BBUmJrGleoA",
    "/watch/3KAQNVt6YIk",
    `/channel/${CH}`,
    `/channel/${CH}/about`,
    "/search?q=type%2Cvalue%2Ctext%0Atopic%2Csinging%2Csinging",
    "/multiview",
    "/library",
    "/settings",
    "/edit/video/BBUmJrGleoA",
    "/tlclient",
  ].join(","),
).split(",");
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const browser = await chromium.launch({ channel: "chrome" });
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const kb = (n: number) => (n / 1024).toFixed(0).padStart(5);
const ms = (n: number) => n.toFixed(0).padStart(5);
console.log(
  `${"page".padEnd(28)} html KB   js KB  css KB  data KB | script  style layout  task ms | heap MB nodes`,
);
for (const path of PATHS) {
  const rows: Record<string, number>[] = [];
  for (let i = 0; i < RUNS; i++) {
    const phone = WIDTH < 768;
    const ctx = await browser.newContext({
      viewport: { width: WIDTH, height: phone ? 844 : 900 },
      isMobile: phone,
      hasTouch: phone,
      ...(phone ? { userAgent: IPHONE } : {}),
    });
    const p = await ctx.newPage();
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Performance.enable");
    await p.goto(base + path, { waitUntil: "load", timeout: 60000 });
    await p.waitForTimeout(4000);
    const net = await p.evaluate(() => {
      const sum: Record<string, number> = { html: 0, js: 0, css: 0, data: 0 };
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      sum.html = nav.transferSize;
      for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
        if (!e.name.startsWith(location.origin)) continue;
        const kind = /\.js(\?|$)/.test(e.name)
          ? "js"
          : /\.css(\?|$)/.test(e.name)
            ? "css"
            : e.initiatorType === "fetch" || /_rsc=|\/api\//.test(e.name)
              ? "data"
              : "";
        if (kind) sum[kind] += e.transferSize;
      }
      return sum;
    });
    const { metrics } = await cdp.send("Performance.getMetrics");
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    rows.push({
      ...net,
      script: m.ScriptDuration * 1000,
      style: m.RecalcStyleDuration * 1000,
      layout: m.LayoutDuration * 1000,
      task: m.TaskDuration * 1000,
      heap: m.JSHeapUsedSize / 1048576,
      nodes: m.Nodes,
    });
    await ctx.close();
  }
  const md = (k: string) => median(rows.map((r) => r[k]));
  console.log(
    `${path.slice(0, 28).padEnd(28)}${kb(md("html"))}  ${kb(md("js"))}  ${kb(md("css"))}   ` +
      `${kb(md("data"))} | ${ms(md("script"))} ${ms(md("style"))} ${ms(md("layout"))}   ` +
      `${ms(md("task"))} | ${md("heap").toFixed(1).padStart(6)} ${String(md("nodes")).padStart(5)}`,
  );
}
await browser.close();
