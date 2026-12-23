// Cold desktop visits to watch pages (4× CPU slowdown, 100ms latency): the main column's parts
// (tag, class, position, height, text), each time they change until 3.5s, marked before or after
// the first paint. For seeing what moved when the sweep flags a shift on a watch page: it showed
// the title drawn before the toolbar, which then pushed it down 49px, when the part below the
// player streamed in two Suspense boundaries. Use videos the server hasn't seen.
//
//   bun scripts/perf/cold-watch-probe.ts <base> <videoId>…
import { chromium } from "playwright-core";

const [base, ...ids] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-certificate-errors"] });
for (const id of ids) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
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
  await p.addInitScript(() => {
    const snap = () => {
      // The watch page's main column (see watch-page.tsx's mainClass).
      const main = document.querySelector("div.relative.z-0.box-border > div > div");
      if (!main) return "no main column yet";
      const out: string[] = [];
      const walk = (e: Element, depth: number) => {
        for (const c of e.children) {
          const r = c.getBoundingClientRect();
          const cls = (c.getAttribute("class") || "").split(" ").slice(0, 3).join(".");
          const text = (c.textContent || "").trim().slice(0, 40);
          if (r.height > 0)
            out.push(`${"  ".repeat(depth)}${c.tagName.toLowerCase()}.${cls} y${Math.round(r.y)} ` +
              `h${Math.round(r.height)} "${text}"`);
          if (depth < 2) walk(c, depth + 1);
        }
      };
      walk(main, 0);
      return out.join("\n");
    };
    const w = window as any;
    w.__snaps = [];
    let last = "";
    const each = () => {
      const now = snap();
      const painted = performance.getEntriesByName("first-contentful-paint").length > 0;
      if (now !== last) {
        const when = painted ? "after paint" : "before paint";
        w.__snaps.push([when, Math.round(performance.now()), now]);
        last = now;
      }
      if (performance.now() < 3500) requestAnimationFrame(each);
    };
    requestAnimationFrame(each);
  });
  await p.goto(`${base}/watch/${id}`, { waitUntil: "commit" });
  await p.waitForTimeout(4500);
  const snaps: [string, number, string][] = await p.evaluate(() => (window as any).__snaps);
  console.log(`=== ${id}`);
  for (const [when, t, s] of snaps) console.log(`--- ${when} (${t}ms)\n${s}`);
  await ctx.close();
}
await browser.close();
