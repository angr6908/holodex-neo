# Perf tools

Run against a production build; the dev server hides flicker. Install once:
`bun install --cwd scripts/perf`.

## Before a release

`bun run perf:check` (~10 min): builds a copy, serves it under Bun behind `proxy.mjs`, runs
`sweep-control.ts` then the full sweep. Exits non-zero on any finding. Sweep options pass through.
Env: `PORT` (8092), `TLS_PORT` (9092), `WORK`, `COLD_WATCH` (10). It waits for a quiet machine.
Logs: `out/server.log`, `out/proxy.log` (requests the server failed).

## Tools

| Tool | Answers |
|---|---|
| `sweep.ts <base> [--routes= --kinds= --widths= --cold-watch=N]` | What changed after first paint |
| `sweep-control.ts` | Does the sweep still see flicker (run after editing it) |
| `frames.ts <url> [dir] [--width --cpu --latency --mbps --warm]` | One page frame by frame; run 5–10× |
| `page-cost.ts <base> [--runs --paths]` | First-visit bytes, script time, heap |
| `popup-open.ts <base> [--runs]` | Press to drawn for nav popups |
| `click-to-play.ts <base>` | Card press to playing |
| `watch-html.ts <base> <id>…` | When the player is in the HTML |
| `cold-watch-probe.ts <base> <id>…` | Cold watch page changes |
| `broken-images.ts <base> <path> <regexp>` | Page with images refused |
| `server-meter.ts` (bun `--preload`) | Server requests, CPU, memory every 30s |
| `holodex-cost.ts` | CPU of the all-orgs list |
| `proxy.mjs <port> <upstream>` | HTTP/2, TLS, time-zone header, as Vercel |

`page-cost` and `popup-open` go to the server directly (the proxy decodes bodies).

## By hand

```sh
cp -cR . /tmp/prod && rm -rf /tmp/prod/.next   # APFS clone; symlinked node_modules breaks Turbopack
(cd /tmp/prod && bun run build && bun run --bun next start -p 8092) &
ZONE=$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone') node scripts/perf/proxy.mjs 9092 8092 &
bun scripts/perf/sweep.ts https://localhost:9092 --routes=home-live --kinds=first
```

Stop the servers after: they poll Holodex and YouTube.
