// Checks the sweep itself, so a clean sweep can be trusted: serves a page with known changes after
// its first paint and runs the sweep on it. The sweep must report the placeholder swapped for
// taller content, the layout shift that causes, and a time of day redrawn (as times drawn in the
// wrong zone would be); and must leave out a clock ticking and a broken image taken away (neither
// changes what the eye sees as a flicker). Run it after changing sweep.ts.
//
//   bun scripts/perf/sweep-control.ts
import { readFileSync } from "node:fs";

const page = `<!doctype html><html><body style="margin:0;font:16px sans-serif">
<div id="placeholder" style="height:40px;background:#ccc">Loading…</div>
<p id="time">10:00 AM</p>
<span id="clock">1:00:01</span>
<img id="broken" src="/missing.png" style="width:50px;height:50px">
<script>
const $ = (id) => document.getElementById(id);
setTimeout(() => { $("clock").textContent = "1:00:02"; }, 600);
setTimeout(() => { $("time").textContent = "6:00 PM"; }, 700);
setTimeout(() => { $("broken").remove(); }, 800);
setTimeout(() => {
  const content = document.createElement("div");
  content.style.cssText = "height:120px;background:#9c9";
  content.textContent = "Content";
  $("placeholder").replaceWith(content);
}, 900);
</script></body></html>`;
const server = Bun.serve({
  port: 0,
  fetch: (req) =>
    new URL(req.url).pathname === "/missing.png"
      ? new Response("", { status: 404 })
      : new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }),
});
const out = new URL("./out/sweep-control.json", import.meta.url).pathname;
const sweep = Bun.spawn(
  [
    "bun", new URL("./sweep.ts", import.meta.url).pathname, `http://localhost:${server.port}`,
    "--routes=library", "--widths=1440", "--kinds=first", "--jobs=1", "--any-load", `--out=${out}`,
  ],
  { stdout: "pipe", stderr: "inherit" },
);
const printed = await new Response(sweep.stdout).text();
await sweep.exited;
server.stop(true);

const [visit] = JSON.parse(readFileSync(out, "utf8")) as { findings: { kind: string; s: string }[] }[];
const has = (kind: string, re: RegExp) => visit.findings.some((f) => f.kind === kind && re.test(f.s));
const checks: [string, boolean][] = [
  ["reports the placeholder taken away", has("removed", /Loading…/)],
  ["reports the layout shift", has("shift", /./)],
  ["reports the time of day redrawn", has("text", /10:00 AM.*6:00 PM/)],
  ["leaves the ticking clock out of its summary", !/1:00:01/.test(printed)],
  ["leaves the broken image out", !has("removed", /<img/)],
  ["exits with findings", sweep.exitCode === 1],
];
for (const [what, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
