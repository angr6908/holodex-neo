# Performance record

Measured numbers, so later work starts from them. Rules: `.claude/skills/smooth-pages/`. Tools:
`scripts/perf/`. Local production build under Bun, HTTP/2 proxy, Chrome, 4× CPU, +100ms latency,
unless noted.

## Flicker (sweep: 32 routes × 390/1440 × visit kinds, 278 visits)

| Stage | Visits changing after first paint |
|---|---|
| Before (first visits only) | 76 of 80 |
| First full sweep | 118 of 278 |
| Since the chat-pane fix | 0 of 278 |

| Finding | Fix |
|---|---|
| Content shown 300ms late | `$RT` unsettable (React's reveal throttle) |
| Watch page replaced after hydration | Saved state applied as a transition |
| Card times shifting by hours | Time zone from Vercel's header, then the boot cookie |
| Header moving when a banner failed | Banner slot kept |
| Search box width changing | Width from the screen only |
| White chat box on dark phones | Frame see-through until it draws |
| Placeholders swapped for content | Reserved empty space |
| Editor spinner shown 157ms on a cold visit | Empty reserved space, as other pages |
| Archive/Clips adding a page after hydration | First pages fill the screen in the HTML |
| TL client/script editor dialog after hydration | Drawn in place in the HTML |

## Load and hydration

| | Before | After |
|---|---|---|
| Home at 1440, LCP | 4.2s | 2.2s |
| Channel, LCP | 2.4s | 1.4s |
| Home after a server restart | 3.18s, placeholders | 0.25s |
| Any org's home, first open | ~1.7s | 10–14ms |
| Home on a phone: script / longest task | ~970 / ~280ms | ~680 / ~180ms |
| Card press to playing, desktop | 2171ms | 1498ms |
| Cold watch page: player in the HTML | 249–703ms | 9–42ms |

A bare YouTube player takes ~1578ms to play, so most of what's left after a press is YouTube's.

## First-visit cost per page (`page-cost.ts`, phone, 4× CPU, median of 3)

| Page | JS KB | Main-thread ms | Heap MB |
|---|---|---|---|
| `/` | 665 → 544 | 857 → 812 | 11.0 → 10.3 |
| `/?org=` | 665 → 544 | 907 → 793 | 11.3 → 10.0 |
| `/watch` past / live | 640 → 486 | 779–842 → 706–787 | 9.6–11.7 → 10.0–11.9 |
| `/channel` / about | 664 / 580 → 524 / 421 | 888 / 622 → 821 / 584 | 10.4 / 9.8 → 9.9 / 9.0 |
| `/search` | 665 → 525 | 875 → 878 | 10.2 → 9.6 |
| `/multiview` | 641 → 436 | 575 → 482 | 10.2 → 9.7 |
| `/library` | 571 → 412 | 507 → 430 | 7.4 → 7.1 |
| `/settings` | 524 → 365 | 452 → 410 | 6.8 → 7.1 |
| `/edit/video` | 618 → 460 | 879 → 807 | 11.4 → 11.4 |
| `/tlclient` | 635 → 430 | 639 → 573 | 8.2 → 7.3 |

Other pages: 329–544KB JS, 395–836ms main thread, 6.5–12MB heap (`/login` redirects home).

Cut: warming every popup on every page, axios, sonner until a toast, cmdk. Left: React DOM
(70KB) and Next's router (44KB) on every page; core-js (38KB) is `noModule`, never downloaded.
Home also loads the watch page's code once settled, on purpose (card press to playing).

Watch page popups (card menu, upload, playlist, quick editor, TL settings) now load on use or once
settled: script before hydration 421 → 378KB; usable on a 9Mbps phone 2270 → 2147ms (median of
5). Without a bandwidth limit it measures the same, so judge byte cuts with `frames.ts --mbps=9`.

The first layout of Japanese titles is the largest layout cost: search 186ms, 41ms with the text
made ASCII. Naming the system's Japanese font doesn't change it; YouTube pays the same.

## Press to drawn (4× CPU)

| | Before | After | Cause |
|---|---|---|---|
| Playlist (phone) | 440ms | 175ms | `next/dynamic` suspends in a press's render; held 300ms |
| Report dialog | 345ms | 58–69ms | Same |
| About tab | totals moved links, counted up ~3s | 58–66ms, once | Totals now load with its code |
| About tab, redesigned | 90–116ms (median 102) | 94–108ms (median 99) | Same JS (53ms) per press |
| Home → Channels | blank ~70ms | videos until channels draw (~0.2s) | Now a transition |

The Channels view's code was also downloaded twice (two import sites → two chunks); fixed.

## Thumbnails (average KB per card)

| Width | JPEG | WebP |
|---|---|---|
| 320px | 16.5 | 16.9 |
| 480px | 25.3 | 30.4 |
| 640px | 88.2 | 46.4 |

| First visit | Before | After |
|---|---|---|
| Home, 36 cards, 2× desktop / 3× phone | ~3.2MB (640 JPEG) | 907KB (480 JPEG) |
| Channel, 23 cards, phone | ~1.9MB | 496KB |

480px is declared `540w` (≤1.125× upscale). WebP and JPEG exist for exactly the same videos.

## Fonts

| | Before | After |
|---|---|---|
| Font files per page | 30–45 (up to 1MB) | 2–4: Geist 69.8KB, Roboto Latin 16.7KB, and Roboto's other ranges a page's titles use (7–35KB each) |
| Blocking stylesheet | 60.6KB | 27.5–29KB |

## Server

| Per minute, idle | Before | After |
|---|---|---|
| Holodex requests | 16.9 | 1.7 |
| CPU | 96ms | ~96ms |
| RSS | 63–67MB | 58–61MB |

Warm render: 5–9ms per page. New search: Holodex 463–665ms, ours 15–22ms after the first.

## Chat replay images

YouTube's image servers, chat photos never asked for before, all at once in Chrome: none refused
up to 192. 48 photos load in 2141ms 6 at a time, 859ms 16 at a time, 426ms all at once; past 48
at once each comes later. Messages still to come have theirs fetched 48 at a time.

Watch page, from the video starting: the chat's first row 164–375ms → 15–32ms, its photos
675–799ms → 452–699ms, with its first windows fetched while the player starts (video start
1544–2224ms → 1419–2213ms). Images still wait for the video.

## Danmaku

Server, one busy stream, five browsers asking for each tick at once: one YouTube poll per tick
(150–260ms), answers a tenth of YouTube's 20–50KB. The page's clock was set by when the server
asked YouTube, not when it answered: every danmaku flew ~150ms late.

YouTube's chat beside the video keeps a push channel open (signaler-pa.youtube.com) that only says
there's more, then fetches it as the server does: 68 times a minute in an 11k-viewer chat. It
shows a batch over a median 717ms (sent over 814ms). Against it, per message (matched by id),
builds alternated on a 34k-viewer chat (Subaru) and an 11k one (Vivi):

| Rule | Danmaku after the chat, median | p90 | Danmaku first |
|---|---|---|---|
| Fixed 4s, 2s ticks | 1.46–1.71s | — | — |
| Held till 95% had come, 1s ticks | 0.19s, 0.77s (Vivi); 0.44s rows free (Subaru) | 1.0–1.5s | 22–41% |
| On arrival, as far apart as sent | −0.26 to −0.54s (Subaru replayed: −0.02s) | 0.31–0.33s | 73–76% |

The last: each answer's new messages fly as it comes, squeezed into 1s if sent further apart; one
after a gap (the first, a pause, a stall) flies only its newest second, else the start had 9 in
its first second against 2/s. Starts as bunched as sent (most in 250ms 4–5, both); 5 of 336 wait
for a lane (95%: 28–81 of 152–420). 1s ticks: twice the requests and polls, the same bytes (each
answer covers 2s, not 4.5s); the page's handling 1.2ms an answer at 4x CPU with the 95% rule,
whose sort (0.1ms) is gone.

Watch page, 4x CPU, main thread over danmaku off, old engine and new served side by side: live
11.6–11.7ms per message flown → 2.2–4.0ms (one conveyor, not an animation per message); a past
stream's +2220ms → +1550ms in 45s (77–80 flown). There the chat panel's glide draws ~35 frames/s
and the conveyor's upkeep is ~0.3ms of each. Video start to first live danmaku 36–42ms (the first
tick is fetched while the player starts). Heap 9.3MB on, 9.7MB off.

## Tried, no gain

- Holding first paint for content: paint 312–428ms → 360–832ms.
- Brotli from Holodex: Bun already takes zstd.
- Fewer live cards on first load; `Date.parse` sorting; GC thread count.
- Trimming fields from pages: 1.1%.
- Moving translation sections per page: 3–4KB per page, but used by every-page components.
- Removing the card image preloader: Chrome's lazy load fetches most of them anyway.
- `content-visibility: auto` on cards: layout 186 → 187ms (search), 205 → 200ms (channel).
- Preconnecting to the chat's image servers: Chrome connected again anyway (133–216ms).
- Placing danmaku 200ms apart, not 100ms: 1053–1089 → 1078–1168ms per 30s.

## Known gaps

- Cold desktop watch pages and new searches wait for Holodex.
- Controls work only after hydration (~0.8–1.3s on a slow phone); early taps replay.
- Nav Channels controls (7KB) load on the press: warming would download them twice.
