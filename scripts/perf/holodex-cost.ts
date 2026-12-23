// The server's cost of keeping the all-orgs live list (lib/server/live-list.ts): CPU per fetch of
// it by connection and encoding, and per reload as the server does it, with and without the
// forced collection that follows an idle reload.
//
//   bun scripts/perf/holodex-cost.ts
//
// Measured with it: zstd over a kept connection, what Bun's fetch does by default, is the cheapest
// (16.4ms a fetch, against gzip 20.5 and br 21.7; a fresh connection adds about 5ms). The forced
// collection costs 19–30ms a reload and keeps memory 7–12MB lower; the server keeps it.
const url = "https://holodex.net/api/v2/live?limit=3000&type=placeholder%2Cstream&include=mentions";
const H = {
  origin: "https://holodex.net",
  referer: "https://holodex.net/",
  accept: "application/json",
};

async function perFetch(name: string, init: RequestInit & { keepalive?: boolean }, n = 5) {
  await (await fetch(url, { headers: H, ...init })).json();
  const c0 = process.cpuUsage();
  for (let i = 0; i < n; i++) await (await fetch(url, { headers: H, ...init })).json();
  const c = process.cpuUsage(c0);
  console.log(`${name}: ${((c.user + c.system) / 1000 / n).toFixed(1)}ms CPU a fetch`);
}
await perFetch("kept connection, zstd (Bun's default)", {});
await perFetch("fresh connection each time, zstd", { keepalive: false });
await perFetch("kept connection, gzip", { headers: { ...H, "accept-encoding": "gzip" } });
await perFetch("kept connection, br", { headers: { ...H, "accept-encoding": "br" } });

// A reload as the server does it: fetch, parse, filter, replace the old list, then (or not) a
// full collection; with a heap about the server's size, 10 rounds after one to warm up.
const ballast: object[] = [];
for (let i = 0; i < 4000; i++) ballast.push({ i, s: "x".repeat(300), a: [i, i + 1] });
let kept: unknown[] = [];
const reload = async (collect: boolean) => {
  const data = (await (await fetch(url, { headers: H })).json()) as { status: string }[];
  kept = data.filter((v) => v.status !== "missing");
  if (collect) Bun.gc(true);
};
for (const collect of [false, true]) {
  await reload(collect);
  const c0 = process.cpuUsage();
  for (let i = 0; i < 10; i++) await reload(collect);
  const c = process.cpuUsage(c0);
  const ms = ((c.user + c.system) / 10000).toFixed(1);
  console.log(`reload ${collect ? "with" : "without"} a forced collection: ${ms}ms CPU`);
}
void ballast;
void kept;
export {};
