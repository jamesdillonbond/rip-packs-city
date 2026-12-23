<!-- Extracted from CLAUDE.md on 2026-08-17 to bring that file under the memory-file
char limit. Content is VERBATIM; CLAUDE.md carries a one-line pointer to this file.
Same rules apply: every number here is a dated sample - re-measure before quoting. -->

## Architecture notes

- FMV recalc v1.5.0 live (WAP + days_since_sale + sales_count_30d).
- TopShot sets catalog: the GQL editions-catalog creates `sets` rows keyed by the TopShot UUID (`external_id`) but does NOT populate `set_id_onchain`. `ensure_topshot_edition_stub` self-heals this on the set-lookup miss path — it bridges UUID→`set_id_onchain` via a sibling edition and backfills the `sets` row (migration `audit_20260523_ensure_topshot_edition_stub_self_heal`). New TopShot sets resolve with no manual seeding.
- Pack EV pipeline v11: queue-poisoning bug fixed — `topshot_pack_ev_targets` view filters zero-priced reward distributions; sentinel rows write to `pack_ev_history` on `pool_empty` with non-NULL `pack_ev` (0 works; view has `BETWEEN -10000 AND 1000000` filter). 0% pipeline failure rate across 23 active pipelines.
- WMC backfill (May 7): TS 99.8% tier / 100% set / 89.6% mint via `UPDATE FROM editions JOIN`. 18 RPCs read `wmc.tier` directly — backfill approach preferred over per-RPC patches. **AllDay mint counts are NOT a coverage gap (corrected 2026-06-05): `editions.circulation_count` is populated for 6190/6191 AllDay editions; the old "AllDay has no circulation" note was stale — it was just a missed wmc denorm. Backfilled `wmc.mint_count` platform-wide (AllDay now 324,510/324,590) and folded `mint_count = COALESCE(wmc.mint_count, e.circulation_count)` into `backfill_wmc_metadata_from_editions` (migration `audit_20260605_backfill_wmc_metadata_add_mint_count`) so the warm/refresh path keeps it current.**
- WMC image denorm (2026-06-05): `wmc.image_url` was never populated — `/share` + `get_wallet_collection_snapshot` rendered placeholder tiles. New SECDEF fn `populate_wmc_image(collection_id, force, limit)` denormalizes `editions.thumbnail_url` (TS/AllDay/Golazos/UFC) + `pinnacle_editions.thumbnail_url WHERE LIKE 'http%'` (Pinnacle), http-only, NULL-only by default. Wired into the `wmc-fmv-populate` cron loop (50k/collection/tick) backed by partial index `idx_wmc_image_url_null`. Pinnacle images are mostly a dead-end (no per-edition on-chain art — see [docs/handoff-2026-06-04-pinnacle-image-catalog-backfill.md]); the fn fills only the ~82 legacy-http Pinnacle thumbnails.
- Flowty analytics (May 6/7): `/admin/flowty-analytics` with `RPC_ADMIN_TOKEN`. 3 materialized views (`mv_flowty_sales/loans_daily`, `mv_flowty_first_activations`) + 5 RPCs (`flowty_top_{buyers, sellers, net_marketplace, lenders, borrowers}`). `refresh_flowty_analytics()` ~1s. UFC/Golazos at 0 in MV until spork. Pinnacle uses `pinnacle_sales` separately.
- GitHub Actions cron every 20min calling `/api/ingest` with `INGEST_SECRET_TOKEN` sourced from repo secrets.
- Watchlist + FMV Alerts: tables and API routes were applied during earlier sessions; the current concierge tool set does not include watchlist/alert tools, so the user-facing path is partially decommissioned. Verify table/route status before reactivating.
- Collection sharing: `/api/collection-snapshot` + `/share/[wallet]` with OG image generation.
- Unique index on `transaction_hash` in `sales_2026` (prevents duplicate wallet-seed rows).
- Flowty relationship: CEO Mike Levy, CTO Austin Kline — aware of and supportive of RPC.

---

## Beta users (current)

- jamesdillonbond — `0xbd94cade097e50ac` (Trevor)
- RipPacksCity — `0xb5053ef95e702657`
- samwise222 — `0xa3d67b29e104e701`
- Mike Levy — `0x11859edcf2f53edd`

Watch wallets at `priority=3` in `seeded_wallets`:
- roham — `0x01d7e57aa5598e47`
- rybaguy — `0xbe9c633840e40df3`

---



---

## Preserved from the 2026-08-17 CLAUDE.md restructure

> These lines were condensed or dropped in CLAUDE.md when it was cut to fit the memory-file
> char limit. They are kept here verbatim so nothing is lost.

### Code patterns dropped from CLAUDE.md

- ⚠ **Module-level per-request state on a route is a defect the moment a SECOND caller exists (2026-09-13).** Vercel's Node runtime serves concurrent requests on one warm instance, so a `let` at module scope that a handler sets at its start and clears at its end is SHARED between overlapping invocations: the later start overwrites the earlier, the earlier end clears it under the later. The sentinel's wall-budget clock shipped that way on the premise "invocations never overlap" and the redundant cron-job.org caller overlapped the delayed GitHub tick by 50.8 s the same afternoon. Scope such state to the invocation with `AsyncLocalStorage` (`lib/sentinel/clock-store.ts` is the pattern: `withX(value, fn)` + `currentX()`, nothing to clear) and test it by running two invocations INTO each other, not one after the other.
- Branch fragmentation is a recurring issue — consolidate with cherry-pick onto one canonical branch before merging.
- `project_knowledge_search` is NOT authoritative against live repo — Claude Code's direct file inspection wins every disagreement; prompts should allow Claude Code to correct false premises.

## Displaced from CLAUDE.md 2026-09-26 (verbatim) — Next.js conventions

Moved to pay for the Disney Pinnacle grain rule in CLAUDE.md; CLAUDE.md keeps a one-line pointer here.

- `proxy.ts` is the correct Next.js 16 convention (renamed from middleware.ts). Supabase client typed `any` in API routes.
- `generateMetadata` cannot be exported from a client component — it belongs in the server `layout.tsx`. ⚠ `openGraph`/`twitter` merge SHALLOWLY: claude-md-condensed-originals.md.
  - ⚠ **Instance 2026-10-14 — a child's `openGraph` without `images` DELETES the parent's image.** `lib/seo.ts` `pageMetadata` (every collection tab, all seven `/overview` pages at sitemap priority 0.9) set `openGraph`/`twitter` with no `images`, replacing the collection layout's objects that carried the card: zero `og:image` / `twitter:image` on those pages, found only by a live audit. Same on `/about`. Any metadata that sets `openGraph` must set `images` itself; pinned by `__tests__/seo-site-description-names-every-published-collection.test.ts` (every published tab has both).
- `useSearchParams` requires a Suspense wrapper.

## ⛔ A SERVER component cannot pass a FUNCTION prop to a CLIENT component — and only a real render says so (2026-09-29, PT)

`InsightsWalletSearch` and `AccountValueSearch` are server components; the first draft of `OwnWalletLink` (a client component) took `href={(w) => …}`. That fails at render with "Functions cannot be passed directly to Client Components", which **`tsc`, vitest (jsdom renders both halves as plain React) and lint all miss** — same class as CLAUDE.md's "a green suite is not a deploy gate for segment semantics". Caught by reading the call site, not by a tool. The fix is a serializable prop: `to: "share" | "tc-report"` plus an `ownWalletHref()` helper inside the client file. Verified on the deployed build: the RSC payload carries `{"to":"tc-report","label":"Run your own report"}`. **Rule: a prop crossing server→client must be data (string/number/plain object), never a callback; build the href on the client side.**

## ⛔ A "use client" module must never reach `lib/supabase.ts`, however many hops away (2026-09-28, PT)

`lib/trophy/slab-href.ts` imported `paniniEditionUrl` from `lib/panini/edition-market.ts`, which imports `lib/supabase` — and `lib/supabase` creates the SERVICE-ROLE client at module load. `TrophySlab` is a client component, so in the browser the key was undefined, the module threw `supabaseKey is required.`, and `/dashboard` (every signed-in visit to `/`) rendered the global error page for ~20 min (7:35 → 7:57 PM PT) until another session moved the pure helper to `lib/panini/edition-url.ts`. `PaniniSniper` already had the same chain — the pattern was copied from a file that "worked" only because nothing had exercised it. `tsc`, vitest and lint were all green; jsdom mocks `@/lib/supabase`. **Guard:** `__tests__/client-modules-never-reach-lib-supabase.test.ts` walks every `"use client"` module's import graph and bans any path to `lib/supabase.ts`. **Rule: a pure helper a client needs lives in a module that imports nothing server-side; never import a URL builder from a data-fetching module.**

## ⚠ A page-level gate is unreachable when the segment's `layout.tsx` answers first (2026-10-03, PT)

The fossil-308 ship put `lookupTopShotFossilRedirect` + `permanentRedirect` in BOTH gates of `app/(collections)/[collection]/edition/[slug]/page.tsx` (generateMetadata and the body), pinned both by test, deployed READY — and the live URL still 404'd. The sibling `layout.tsx` is the existence gate (`if (collection === "nba-top-shot" && slug.includes("-")) notFound()`) and runs BEFORE the page; it exists so the 404 is a real status, not a soft one. The lookup now lives in the layout gate too (`dd057f708`), with a third source pin. **Before editing a `notFound()` / `redirect()` in a `page.tsx`, grep the segment's layout and every ancestor layout for the same gate — a test pinning the page is silent about the layout by construction.** Verify by a LIVE request after the deploy is READY, with a cache-busting query (`?v=2`): the first request can still serve the pre-fix cached status (`x-vercel-cache: HIT` with a large `age` is the tell). Footnote: a hand-rolled `Promise.race` bound is bounded but invisible to `check-unbounded-server-reads` — use `withBoardBudget` (`lib/insights/board-page-fetch`), which the guard recognises and which clears its timer on a fast read.

## ⛔ An inline `<style>` reset must sit in `@layer base` — unlayered, it silently kills every Tailwind spacing utility beneath it (2026-10-03 PM, PT)

Eight client files (`app/(collections)/layout.tsx`, `DashboardClient`, `LoginClient`, `ProfileClient`, `ProfileEditClient`, both admin clients, `HomePageMarketing`) injected `*{box-sizing:border-box;margin:0;padding:0;}` through a `<style>` element with no `@layer`. In the cascade an unlayered rule outranks EVERY layered rule regardless of specificity, so under those layouts every Tailwind `p-*` / `px-*` / `m-*` / `mt-*` … computed to **0** for as long as the files existed — the pack table's `p-3` cells, the collection-analytics cards, the packs filter bar, the header nav's `md:px-1.5` fix of the same morning. `w-4` and `gap-4` worked (preflight resets no width/gap), which is why it never read as "Tailwind is broken". `/analytics` has no such reset and was fine.

How it was established, so the next person does not re-derive it: in Chrome, a fresh `<div class="p-4">` → `padding 0px`; a brand-new `@layer zz{.x{padding:5px}}` → 0; an unlayered `.x{padding:9px}` → 9 px. The served CSS was correct — `curl` + grep of the chunk says "shipped" and is the wrong instrument for a cascade defect. **Preview a cascade fix on production DOM before pushing:** `deleteRule` the offending `*` rule from `document.styleSheets`, `insertRule('@layer base{'+cssText+'}')`, diff every spaced element's `getBoundingClientRect()` and `document.documentElement.scrollHeight` (the packs page went 25.6k → 56.8k px — that is how the PackTable name-cell follow-up was found before the push, not after).

Fix `8b18dccc6`: the reset wrapped in `@layer base{…}` (Tailwind preflight already keeps the same declarations in that layer). Guard: `__tests__/no-unlayered-universal-reset.test.ts` walks `app/` + `components/`. Consequence: any "verified live" layout fix under those layouts that leaned on a Tailwind spacing class was verified against a page where the class did nothing — re-measure before trusting it.

### Function region = database region (2026-10-14)
⚠ **Vercel functions must run in the database's region.** Supabase is AWS `us-west-2`; Vercel's `pdx1` is the same region. Until 10-14 `vercel.json` named none, so everything ran in `iad1` and ~99 % of a trivial read was the cross-country hop (0.14 ms in the DB vs ~118 ms at the function). `__tests__/functions-run-in-the-database-region.test.ts` pins the pair and bans a per-route `preferredRegion`; **if the DB ever moves, move both constants together.** ⓘ The runtime-log `region=` field is the request's EDGE PoP; the execution region is the second segment of `x-vercel-id` (`pdx1::pdx1::…`).

## ⛔ A popup trigger inside a `<label>` re-opens itself on every pick — and jsdom cannot see it (2026-10-21, PT)

A browser forwards a click on any non-interactive descendant of a `<label>` to the label's first labelable control. Wrap a button-triggered list in a label and clicking an option row fires a SECOND click on the trigger, so the list closes and re-opens. Live on the Sniper Team filter 10-21 ~8:53–11:28 AM PT; confirmed in Chromium, invisible to every vitest click test because jsdom does not implement the forwarding. Use a `<div>` for the visual label. Full case + six sibling traps (phone `innerWidth`, transforms and overflow, accessible names, accent-sensitive search): [filter-controls.md](filter-controls.md).

## ⛔ A server component that imports a VALUE from a `"use client"` module gets a stub, not the value (2026-10-25, PT)

Across the RSC boundary every export of a `"use client"` module becomes a client reference. A component that is a client reference is fine. A string, number or object becomes a function that throws when called, and in a template literal it stringifies to its source. `SkipToContent.tsx` (server, root layout) read `PAGE_CONTENT_ANCHOR_ATTR` from `SkipToContentLink.tsx` (client). Every page then shipped `[function(){throw Error("Attempted to call PAGE_CONTENT_ANCHOR_ATTR() from the server…")}]:focus` in its CSS, and the anchor's attribute carried that name, so the 10-24 skip-link fix found no anchor. **tsc, vitest, lint and the build were all green:** vitest renders both halves in one process, where the import is a plain string. Only the served HTML shows it. **Rule:** put a constant shared by both halves in a plain module. Guard: `__tests__/server-never-reads-a-value-from-a-client-module.test.ts` (tree walk over app/components/lib, ban at zero).

🔁 **RECURRED 2026-10-26 as a FUNCTION the server CALLS.** `app/special-serial-owners/page.tsx` called `boardSeed()` exported from `SpecialSerialOwnersClient.tsx`; the call hit the stub and the page 500'd for signed-in visitors for ~50 min (fixed in `e37989a`, helper moved to `board-seed.ts`). The guard exempted every function initializer, so it was silent; `tsc`, vitest, lint and local preflight were green — only CI's `build-render` and the live page saw it. The guard now also bans a server import of any camelCase function (hooks included) from a `"use client"` file — PascalCase components stay allowed (54 client files export such a function; 0 server imports).

## ⛔ A query-param toggle cannot change what a crawler or a link unfurler sees — one collection, one URL (2026-10-27, PT)

`/insights/squeeze?collection=nfl-all-day` switched the board to NFL All Day in the browser, but metadata comes from the route's `layout.tsx` (a layout never sees `searchParams`), and the server seed was Top Shot's. So the All Day "Share on Twitter" link previewed **Top Shot's** title and top three, and no crawler ever saw an All Day row. Making `generateMetadata` read `searchParams` would make the page dynamic (no ISR, a DB read per request). The fix was a page per collection: `/insights/allday-squeeze` and `/insights/allday-set-squeeze`, each with its own metadata, canonical, OG path and server-rendered rows, with the shared client taking `initialCollection`. **Rule:** when a board gains a second collection, give that collection its own URL before anything links to the toggle. Links go through `squeezeBoardPath()` / `setSqueezeBoardPath()` (`lib/insights/squeeze-collections.ts`), and `__tests__/squeeze-links-use-each-collections-own-board.test.ts` bans building the toggle URL. ⚠ That guard's first regex missed a nested template literal (`${cond ? "" : \`collection=${c}&\`}`); prove a source-scanning guard against every real shape it bans, not just a planted literal.

## ⚠ An `opacity` keyframe on a 3D-flipping element shows its face mirrored through the back (2026-11-10, PT)

The giveaway card flip (`rpcGwFlip`, `app/rpc-tokens.css`) briefly animated `opacity` on `.rpc-gw-flip-inner`, the `transform-style: preserve-3d` element whose two children are the card back and the card face (`backface-visibility: hidden`). Any `opacity` below 1 is a grouping property: it flattens the 3D context for as long as it applies, so `backface-visibility` stops hiding the face and it renders mirrored for the first part of the flip. Nothing fails and no test sees it — it was caught in a headless-browser frame capture. **Animate `transform` only on a `preserve-3d` element** (the same goes for `filter`, `overflow` other than visible, `mix-blend-mode` and `clip-path`); put a fade on a wrapper or on the children instead.

## ⚠ Next's data cache answers STALE once — an OG read that feeds a posted number uses `cache: "no-store"` (2026-11-22, PT)

`fetch(url, { next: { revalidate: N } })` serves the cached entry and revalidates in the background, so the FIRST request after expiry gets the old value — however old (the entry survives deploys). The share card image's first render after the single-number ship drew a 410-pack `/api/public/wallet-packs` entry: **$72,376.50 · 20,563 assets** vs **$66,024.03 · 20,641** live; the second render was right. A social crawler caches exactly that first render, so the image's pack read is `cache: "no-store"` (the PNG itself stays CDN-cached via `ogCacheHeaders`). The snapshot read there keeps its deliberate `revalidate: 300`.

## ⛔ Offset pages must share ONE page size — a smaller follow-up page re-reads rows already loaded (2026-11-29, PT)

`/api/collection-moments` pages by OFFSET (`(page-1)*limit`) and computes `total_pages` at the limit it was asked for. The binder loaded page 1 at 50, then the mobile auto-paginator asked for page 2 at **25** — offset 25, so rows 26–50 arrived twice and the tail was never reached. Nothing errored: every phone binder carried 25 duplicate Moments, held counts doubled ("×2 (2🔒)" on a single copy), and two cards sharing one React `key` could outlive a filter that removed both (Trevor's screenshot: a Locked card under "Unlocked"). Fix `6d6f126`: one `pageLimit` (50) for every viewport, and both append paths go through `lib/collection/append-rows.ts` → `appendUniqueRows`, which drops a Moment already loaded. Verified on production at 390 px: every request `limit=50`, 800 cards, 0 duplicates, Unlocked → 11 cards all unlocked. **Any client that appends offset pages must request every page at the page size `total_pages` was computed with.**

**2026-12-22 — chunks, and the list's own scope.** The auto-loader now reads 200 rows at a time from the top of the list (page 1 stays 50): the first chunk repeats rows already on screen and `appendUniqueRows` drops them, so the "one page size" rule above holds per reader, not per list. The dead mobile 150-row cap is gone; phones load everything on purpose, because the lock / set / badge filters read only loaded rows. Four rules that loop broke before:

- **Send `totals=0` on every read but the search's first.** `/api/collection-moments` recomputes the wallet total and acquisition stats per request otherwise; `totals=0` answers null for both, never 0.
- **A new list must stop the old list's loop.** The effect depends on `loading` and `listGeneration` for that. Without them a sort picked mid-load kept appending the OLD order and then said "All N loaded" with rows missing.
- **Every page of one list carries the filters page 1 was read with** (`listScopeRef`), or its offsets count a different list. Clearing a filter the list was read with reads the list again.
- **A reload made because something CHANGED must bypass the 30 s warm copy and the browser's copy** (`fresh`), or it shows the list from before the change.

## ⛔ A new collection's binder must open the signed-in collector's wallet, and its art host must be in the CSP (2026-11-29, PT)

Two MFL go-live defects, both invisible to signed-out QA and to every unit test (Trevor hit both on his phone the next evening):

1. **Saved wallets are scoped PER COLLECTION** (`saved_wallets.collection_id`), and a collector's one Dapper wallet is saved under Top Shot / All Day / Pinnacle — nobody saves it "under MFL". `fetchSavedWalletForCollection(slug)` therefore returns null for a new Dapper-wallet collection, and a binder that relies on it (or reads only `?wallet=`, as `components/item-collection/ItemBinder.tsx` did) shows a signed-in collector the address box. Item-grain binders now use `fetchSavedFlowWalletForItems(slug)` (`lib/profile/saved-wallet-for-collection.ts`): a wallet saved under this collection, else any saved Flow (0x + 16 hex) wallet; no address box on the collector's own binder (2026-11-07 rule). Pinned by `__tests__/component-ItemBinder.test.tsx`.
2. **An image on a host `proxy.ts` img-src does not name renders as nothing** (see the img-src bullet in database.md). MFL Player art is on `d13e14gtps4iwl.cloudfront.net`; add a new host to BOTH the page CSP and `CSP_ALLOWED_IMAGE_HOSTS` (`__tests__/avatar-proxy-hosts.test.ts` keeps them in step; `__tests__/csp-allows-mfl-player-art.test.ts` pins this one). Measure the host from the data (`image_url` across held items), never from a single sample.

⭐ For any new collection: QA the Binder and Dashboard tile SIGNED IN on a real account before calling it live.

- ⚠ **A NEW URL SHAPE ON AN EXISTING PUBLIC ROUTE IS GATED UNTIL `proxy.ts` SAYS OTHERWISE (2026-12-06).** The Baller page gained a second id form (`/ballerz/item/baller/t<template>`); the route, its metadata and its component were all tested, and every catalog card linked to it — and the proxy's public-path rule matched digits only, so a signed-out visitor got 307 → /login for 13 minutes (10:38–10:51 AM PT). Component and metadata tests cannot see the proxy. **When a route's params widen, add the new shape to `__tests__/proxy-item-collections-public.test.ts` (or the matching proxy test) in the same commit, and request the URL signed out, by status code, the moment the deploy is READY.**

## ISR windows and their cost (2026-12-13, PT)

Vercel bills every ISR regeneration as an **ISR Write**: $42.29 for Nov 28 – Dec 12 PT, about **$2.82/day (~$85/month)**, the second-largest Vercel line after Observability Events. Each regeneration of each cached path is one write, so cost scales with **(paths crawlers reach) × (regenerations per day)**. The window is the only lever that does not change what a page shows. ⚠ These figures are dated samples, so re-derive them before quoting.

- ⛔ **A `revalidate` on a route that is served DYNAMIC is inert, so read the live headers before tuning one.** A prerendered page answers `x-nextjs-prerender: 1` and `cache-control: public, max-age=0, must-revalidate`. A dynamic one answers `private, no-cache, no-store` with no prerender header and writes no ISR at all. Measured 12-13: `/[collection]/overview`, `/collection`, `/packs` and `/market` are dynamic, so overview's `revalidate = 3600` does nothing; `/analytics` and `/analytics/wallets` are `export const dynamic = "force-dynamic"`. Raising a value there saves nothing.
- ⚠ **A route's effective window is the LOWEST of its segment `revalidate` and every `fetch(…, { next: { revalidate } })` it makes.** `/analytics` read as "600 s" but also fetched the 24 h pulse at 60 s and listings at 300 s. Grep the page's fetches before you claim its window.
- ⚠ **A longer window caches a DEGRADED render for longer** (#33). The team hubs, whose cold renders have timed-out panels, now keep one for up to 1 h instead of 10 min. A board read through `readBoardOrLive` (Candy MLB, pack-drops) serves its last good snapshot instead, so a long window is safe there. Prefer the ladder over a short window as the remedy.
- **A client dashboard's "refreshes every N minutes" copy describes its API's cache, not the page's ISR.** The sales, loans and FMV dashboards fetch the 600 s `/api/analytics/*` routes in the browser, so a page window of 1800 caches only the shell and the copy stays true.
- **No `revalidatePath` / `revalidateTag` exists in the repo** (12-13 grep across app/, lib/, scripts/). Every write is time-based.

**Windows after the 12-13 raises** (`e2e388d`, `b348eb4`; ledger 4:20 PM and 4:54 PM PT): `/insights`, `/market`, `/insights/candy-mlb`, `/teams/[league]/[slug]` and `/[collection]/team/[slug]` are **3600**; `/teams` is **21600**; `[collection]/{character,edition,pack/dist,player,series,set}/[slug]`, `/players/[slug]`, `/analytics/{sales,loans}/[collection]` and `/analytics/wallets/[address]` are **1800**. Left at 300 s on purpose (live prices): the sniper, deals, hot-floor and squeeze boards. Not yet reviewed: the 900 s `/insights/*` boards, the 300 s profile and trophy-case pages, and `/analytics`'s 60 s / 300 s fetches.

The follow-up is a one-shot scheduled task, **"RPC: ISR-write cost read after the revalidate raises (Mon 12-21)", Mon 12-21 1:23 PM PT**, which starts a FRESH session (moved off the holding session on 12-13 ~6:45 PM PT so that session could be archived; the bound copy is disabled, not deleted). ⚠ A fresh-session task created through the Claude Code Remote tools stores NO connectors, and those tools cannot add one (`connectors` is refused for this organization). **Add Vercel by hand on the task's page at claude.ai/code/routines** — without it the run reports "Vercel tools missing" instead of a number. It pushes its result to Trevor's phone. It reads Dec 14–20 PT billing against the $2.82/day baseline, controls for traffic with CDN requests ($2.04/day baseline), and appends its verdict below. Setup read 12-13: Dec 12 PT alone was $2.33 ISR Writes, from $21.50 total.
