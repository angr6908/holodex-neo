# holodex-neo

Next.js front end for Holodex (streams, archives, clips, channels, multiview, search, TL tools),
deployed on Vercel. Data from the Holodex API; live viewer counts from YouTube and Twitch.

## Stack and commands

- Next.js 16 (App Router, Turbopack), React 19, next-intl, Tailwind v4, shadcn/ui on Base UI,
  dayjs, oxlint. Production runs under Bun (`vercel.json`).
- `bun run dev` (port 8080), `bun run build`, `bun run start`.
- `bun run typecheck` and `bun run lint` before a commit; `bun run perf:check` before a release.
- No tests, no formatter. Wrap at ~100 columns. A clean `bun run build` means it deploys.

## How it fits

- Each route: a server `page.tsx` starts its data; a client `*-page.tsx` draws it. Settled data
  is in the HTML (`lib/server/in-hand.tsx`); pending data streams into reserved space.
- Server caches (`processCache`): `live-list.ts` (one all-orgs list), `api-seed.ts` (Holodex
  responses, 2.5s wait), `video-search.ts`, `live-viewers.ts`. `instrumentation.ts` warms them.
  Chat: `chat-replay.ts` (10s windows), `live-chat.ts` (each live chat followed per 2s tick).
- Holodex: `lib/server/holodex.ts`. No ETag. Its `live_viewers`/`ccv` are never read.
- Settings live in localStorage; what the first frame needs is mirrored in the boot cookie
  (`lib/store.tsx` → `lib/server/boot-state.ts`). The boot script sets the rest before paint.
- Translations: `messages/<locale>.json`; page-only sections split in `lib/i18n-sections.ts`.
- `next.config.ts` puts the last commit's date in `CODE_UPDATED` (shown in Settings → About).

## Rules

- Every new string goes in all 20 `messages/*.json` files.
- Use `src/components/ui`. Lint enforces: layout-only classes on components, inline styles only
  for CSS variables, no raw colors, arbitrary values listed in `.oxlintrc.json`.
- Fonts: video titles as YouTube sets them (Roboto Medium, Arial, system; CJK from the system
  font); the interface in Geist; the wordmark in the brand stack. No other web fonts.
- Loading, flicker and cost follow the `smooth-pages` skill. Measure what you fetch early.
- Comments say why.

## Verifying

- Production build only (`bun run perf:check`, tools in `scripts/perf/`).
- Real pages and data; cold checks need unseen videos (`--cold-watch`).
- One decisive check; the full sweep only at the end of a wide change. Nothing heavy during it.
- Stop test servers: they poll Holodex and YouTube (YouTube once blocked this machine).
- Locally, times need the proxy's `x-vercel-ip-timezone` or they flip from UTC.

## Working together

- Work on `main`. Commit or push only when asked.
- Commit: plain title on what users get, short body, Co-Authored-By line.
- Answer "is it the best?" with measurements and trade-offs. Correct wrong claims at once.
- When told to decide, decide, and say what it costs.
- Keep docs short. Record corrections here or in the skill.
