// A first visit at 1440 (4× CPU slowdown) with every image whose address matches a pattern failing
// to load: the layout shifts after the first paint, with what moved. A page must not move when an
// image host refuses its images; the sweep once caught a channel header moving up 8px (0.1929)
// when all its banner's variants failed and the banner's slot was taken away.
//
//   bun scripts/perf/broken-images.ts <base> <path> <urlRegExp> [runs=2]
//   e.g. … https://localhost:9092 /channel/UCu2n3qHuOuQIygREMnWeQWg 'yt3\.googleusercontent\.com'
import { chromium } from "playwright-core";

const [base, path, pattern, runs = "2"] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-certificate-errors"] });
for (let i = 0; i < Number(runs); i++) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  let failed = 0;
  await p.route(new RegExp(pattern), (r) => (failed++, r.abort()));
  await p.addInitScript(() => {
    const w = window as any;
    w.__shifts = [];
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e: any) => {
        if (e.hadRecentInput) return;
        const moved = (e.sources || []).map((s: any) => {
          const n = s.node;
          const cls = String(n?.className).slice(0, 40);
          const name = n?.nodeType === 1 ? `${n.tagName.toLowerCase()}.${cls}` : "?";
          return `${name} y${Math.round(s.previousRect.y)}→${Math.round(s.currentRect.y)}`;
        });
        w.__shifts.push(`${e.value.toFixed(4)}@${Math.round(e.startTime)}ms ${moved.join(" | ")}`);
      }),
    ).observe({ type: "layout-shift", buffered: true });
  });
  await p.goto(base + path, { waitUntil: "commit" });
  await p.waitForTimeout(4000);
  const r = await p.evaluate(() => ({
    shifts: (window as any).__shifts as string[],
    fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? -1),
  }));
  console.log(
    `run ${i + 1}: fcp ${r.fcp}ms, ${failed} requests failed, ` +
      `shifts: ${r.shifts.length ? r.shifts.join("; ") : "none"}`,
  );
  await ctx.close();
}
await browser.close();
