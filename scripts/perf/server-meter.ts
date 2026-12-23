// What the production server costs: every 30s, one COST line on stderr with its outgoing requests
// per host, the bytes they brought, its CPU time and its memory. Loaded before the server:
//
//   cd <production copy> && bun --preload <repo>/scripts/perf/server-meter.ts \
//     node_modules/next/dist/bin/next start -p 8094 2> meter.log
//
// Leave it idle for 6 minutes or more and read the rows after the first 30s (the startup loads
// come first). Idle figures it measured: about 96ms of CPU a minute (26 with nothing kept), 1.7
// Holodex requests a minute, about 121KB of list data a minute, RSS 58–61MB, heap 15.3MB average.
// Counting bytes copies each body, which measured no CPU difference (96 either way).
const meter = globalThis as { __costMeter?: boolean };
if (!meter.__costMeter) {
  meter.__costMeter = true;
  const original = globalThis.fetch;
  let counts: Record<string, number> = {};
  let bytes = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const res = await original(input, init);
    if (/^https?:/.test(url)) {
      const host = new URL(url).host;
      counts[host] = (counts[host] ?? 0) + 1;
      res
        .clone()
        .arrayBuffer()
        .then((b) => (bytes += b.byteLength), () => {});
    }
    return res;
  }) as typeof fetch;
  let cpu = process.cpuUsage();
  const t0 = Date.now();
  setInterval(() => {
    const used = process.cpuUsage(cpu);
    cpu = process.cpuUsage();
    const m = process.memoryUsage();
    const row = {
      s: Math.round((Date.now() - t0) / 1000),
      reqs: counts,
      kb: Math.round(bytes / 1024),
      cpuMs: Math.round((used.user + used.system) / 1000),
      rssMB: Math.round(m.rss / 1048576),
      heapMB: Math.round(m.heapUsed / 1048576),
    };
    console.error("COST", JSON.stringify(row));
    counts = {};
    bytes = 0;
  }, 30_000).unref?.();
}
