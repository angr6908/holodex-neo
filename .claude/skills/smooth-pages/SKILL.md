---
name: smooth-pages
description: How holodex-neo pages must load and appear (no flicker, jumps or needless waits), what the server may cost, and how to prove it in a production build. Use when changing loading states, server data or caches, the store, boot script, nav, cards, watch page, fonts, images or client libraries; when asked if something is fast, cheap or flicker-free; and before a release.
---

# Smooth pages

Everything appears once, in its final place and size. Nothing waits on what it doesn't need.
Numbers so far: `docs/performance.md`.

## Done means

- The first frame is final: no placeholder swapped for content, no UTC time turning local.
- Only new content moves things, and only below what is shown.
- Waits under 300ms show nothing; a loading state and its content share one box.
- Each claim has before/after numbers from the tools below. No difference → revert.
- `bun run typecheck`, `bun run lint` pass; `bun run perf:check` passes before a release.

## Test in

- Visits: first, revisit, in-app navigation, back, tab switch, back/forward cache.
- Widths 390 and 1440 (more if the nav or a breakpoint changes); 1×, 2×, 3× for images.
- 4× CPU, +100ms latency. Warm and cold server (`--cold-watch`, a new search).
- Live/upcoming/past, clips, signed in, images refused (`broken-images.ts`), CJK titles.

Run only the check that decides the question. Never build or typecheck during a sweep.

## Rules

**First frame**
- `page.tsx` starts the data; what settled goes in the HTML (`Awaiting`, `isSettled`); the rest
  streams into reserved space. The server waits at most 2.5s.
- `$RT` is unsettable (boot script); fallbacks stay hidden for 300ms instead.
- Saved settings the server needs go in the boot cookie; the rest is set by the boot script.
  Never `useEffect` for first-frame state.
- Times use `x-vercel-ip-timezone`. Images and frames reserve their size; a failed banner keeps
  its slot.
- An infinite list's first render fills the screen and its lookahead (`initialPages`), or its
  sentinel adds a page just after hydration.
- Portals don't render on the server: a dialog open from the start draws in place
  (`DialogInPlace`, `useOpenSinceStart`).

**Hydration**
- The store applies saved state as a transition (an urgent update can discard server HTML).
- Decide a wait once, at mount (else React error #467).
- One Suspense boundary around parts that appear together.

**Speed**
- Load on intent (hover, focus, press: `lib/intent.ts`), not on scroll-into-view.
- Popups render from loaded code (`useLoadedModule`), warmed by `useWarmWhenSettled` where their
  trigger renders. `next/dynamic` suspends on a press and React holds it 300ms.
- An in-page switch that mounts code or waits for data is a transition (`navigationWait`).
- Warm a module through the same `import()` as its use, or Turbopack builds it twice.
- Popups draw whole: data requested with their code, no count-up animations.
- Watch pages render from held lists; the player is in the HTML; chat waits for playback (a
  replay's first windows are fetched meanwhile, its images wait).
- A list that grows as you watch (chat replay) glides to new rows; the next rows' images are
  fetched ahead, a few at a time (YouTube's image servers refuse bursts).

**Cost**
- One all-orgs live list on the server; viewer counts reused; lookups capped at 800ms.
- Holodex has no ETag; its `live_viewers`/`ccv` are never read.
- Grid thumbnails: `srcset` with widths + `sizes` (`videoImageSet`, `gridImageSizes`); a preload
  carries the same strings. WebP only where smaller (640px and up).
- Every client library is paid on every first visit: check `page-cost.ts`; load rare code on use.
  Judge a byte cut by hydration on a phone link (`frames.ts --mbps=9`); unthrottled hides it.
- Chat replay windows are cached a week by URL: a change to what the server sends bumps `FORMAT`
  (`lib/chat-replay.ts`). Check a window covers its 10s before tuning what draws it.
- Live danmaku ask for 1s ticks by URL, shared by the CDN: one YouTube poll per tick per server,
  however many watch; nothing asked while paused or hidden. Its own `LIVE_CHAT_FORMAT`, which the
  route checks: an old tab asking in the old shape backs off instead of retrying at once.
- Danmaku ride one animated conveyor (`chat/danmaku.ts`): an animation per message restyled every
  one flying each frame. Widths are read after layout, and messages placed in a frame.
- The player passes on only real times: YouTube's API answers undefined at first, and a NaN
  stopped a past stream's danmaku for good.
- Stop test servers: they poll Holodex and YouTube.
- Judge live danmaku per message against YouTube's chat, rows free and not: a delay held till 95%
  had come looked fine on medians and was 0.4-0.5s behind with every row free.
- Live tests in a script's Chrome: `--disable-blink-features=AutomationControlled` and a UA without
  `HeadlessChrome`, or YouTube stops the stream after ~40s and its chat asks to update the browser.
- A sweep's 502s from `/api/chat-replay` can be YouTube refusing this machine (a 403 pauses the
  replay 5 minutes): log the server's YouTube requests before blaming the app. Its startup wave
  of viewer lookups (~150 at once) drew 33 refusals in one run, none in the next.

**Fonts:** video titles in YouTube's list (Roboto Medium, Arial, system); the interface in Geist.
CJK from the system font via `lang`; Traditional Chinese is `zh-Hant-TW`. No other web fonts.

## Tools (`scripts/perf/`, see its README)

| Tool | For |
|---|---|
| `bun run perf:check` | Release check: build, serve as Vercel, full sweep (~10 min) |
| `sweep.ts` | Changes after first paint; narrow with `--routes`, `--kinds`, `--widths` |
| `frames.ts` | One page's frames and screenshots; run 5–10× |
| `page-cost.ts`, `popup-open.ts` | First-visit bytes and script; press to drawn |
| `click-to-play.ts`, `watch-html.ts`, `cold-watch-probe.ts` | Watch page timing |
| `server-meter.ts`, `holodex-cost.ts` | Server requests, CPU, memory |

## Working with the user

- Measure before answering "is it the best?"; answer with numbers and trade-offs.
- Find a limit by ramping until it fails, not by guessing one (chat images: 6 guessed, 192 passed).
- No redundant or long tests. Report from measurements, not from reading code.
- Keep docs short.
- Record each correction here.
