#!/usr/bin/env bash
# Before a release: build the working tree for production in a copy (the dev server's .next stays
# as it is), serve it as Vercel does (Bun, behind HTTP/2 with TLS and the time-zone header), check
# that the sweep still sees a flicker, and run it in full with cold watch pages. Exits non-zero
# when any visit changed after its first paint, other than time passing.
#
#   bun run perf:check [sweep options, e.g. --routes=home-live,channel --kinds=first]
#
# Environment: PORT (server, 8092), TLS_PORT (proxy, 9092), WORK (the copy; kept between runs so
# later builds are incremental), COLD_WATCH (cold watch visits per width, 10).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
port=${PORT:-8092}
tls=${TLS_PORT:-9092}
work=${WORK:-${TMPDIR:-/tmp}/holodex-neo-release-check}
zone=$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone')

for p in "$port" "$tls"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo "port $p is in use: stop what holds it, or set PORT / TLS_PORT" >&2
    exit 2
  fi
done
[ -d "$here/node_modules" ] || bun install --cwd "$here"
# A sweep that can't see a flicker would report every page clean: prove it can, first.
bun "$here/sweep-control.ts"

# The copy: a clone on APFS (cp -c) or a reflink where the file system has them, else a plain
# copy; after that only what changed is synced. A symlinked node_modules breaks Turbopack's build.
if [ ! -d "$work" ]; then
  mkdir -p "$(dirname "$work")"
  cp -cR "$root" "$work" 2>/dev/null || cp -R --reflink=auto "$root" "$work"
  rm -rf "$work/.next"
else
  rsync -a --delete --exclude .next --exclude node_modules --exclude scripts/perf/node_modules \
    --exclude scripts/perf/out --exclude .git "$root/" "$work/"
fi
(cd "$work" && bun install --frozen-lockfile >/dev/null && bun run build)

pids=()
# `bun run` starts next as a child process, so the server is also stopped by its port.
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
  lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | xargs kill 2>/dev/null || true
}
trap cleanup EXIT
mkdir -p "$here/out"
(cd "$work" && exec bun run --bun next start -p "$port") >"$here/out/server.log" 2>&1 &
pids+=($!)
ZONE="$zone" node "$here/proxy.mjs" "$tls" "$port" 2>"$here/out/proxy.log" &
pids+=($!)
for _ in $(seq 1 60); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$port/settings")" != 000 ] && break
  sleep 1
done
# The server loads the lists it keeps (instrumentation.ts) as it starts; visits come after that,
# as they would a few seconds after a deploy.
sleep 10

bun "$here/sweep.ts" "https://localhost:$tls" --cold-watch="${COLD_WATCH:-10}" "$@"
