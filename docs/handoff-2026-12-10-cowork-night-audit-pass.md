# Cowork night audit pass — Thu 2026-12-10, 8:22 PM PT → 12-11 5:40 AM PT

**GREEN (1 trust breach, a known watch) · 5 shipped (3 migrations, 2 code deploys) · no reverts · scope: Trevor's 8:22 PM ask ("health check, full audit, and full QA… cybersecurity and SEO… good link previews… Fix any issues you encounter") plus his 9:35 PM additions (concierge feedback, user flows and sources, onboarding funnel).**

Cloud session with the repo attached; pushes went straight to `main`. Chrome was reachable and used signed in as Trevor. No laptop folder work was needed. The 1:11 AM nightly pass ran separately; this pass did not touch its watches.

## What shipped

| When (PT) | What | Why |
|---|---|---|
| 8:30 PM | Migration `20261211042953`: pg_cron jobs 982, 960, 235 moved off minute :06/:07 | Eight jobs failed with `job startup timeout` at 8:07 PM (seven such episodes in 14 days, all at :07). The Vercel insights-cache cron lands 13+ board reads in the same seconds. |
| 9:16 PM | Migration `20261211051627`: job 633 from :29 to :04 | It shared 4:29 AM with the daily Panini holder job and was killed twice in six mornings. |
| 9:20 PM | Code `a8d32fa`: robots.txt group for link-preview fetchers; folded tabs, Trade Block and trade invites show their own card; My Teams keeps the half of a card that answered | X, Facebook and LinkedIn could not fetch `/share/<wallet>`, its image, the challenge link or a trade invite. Shared tab links opened the Overview. |
| 9:26 PM | Migration `20261211052601`: `atlas_await_owner_page` | The All Day wallet walk pulled 490 kB a page through Postgres to read three fields: 1.3 GB in the 5 PM hour. |
| 11:00 PM | Code `7e05c8b`: cards for player and team hubs; static pages, the blog and the methodology page share as themselves; links to signed-in tools name the tool; the All Day walk uses the slim await; Sign Out is the quiet control and is counted; the FMV haircut runs Top Shot before Panini; the demand-read script stops counting a crawler's link loads | See the ledger entry for each. |

Ledger entries carry the revert for every row. Docs: `cron-and-schedulers.md` (startup timeouts, pg_net body sizes), `insights-and-seo.md` (link previews: what shipped, the rule, what is left), inbox `2026-12-11T0600Z` (the Atlas finding, for the 5:01 PM read).

## Health

- `rpc_ops_snapshot()` 8:23 PM: security invariants, anon write holes, RLS-off and secdef-anon all `[]`; WHEN-OTHERS blind 0; search_path drift `[]`. Trust breach: `public_board_slow_count` 1 (the known watch).
- Stalled: `topshot-active-listings-ingest`, last ok 5:13 AM PT (laptop lane; 911 min at 8:23 PM against a 900 min line). Not acted on: it is the residential runner.
- Statement-timeout kills since 8:23 PM: 5 by 11:07 PM (prior three nights, same window: 4 / 0 / 0 to 10:45 PM). The one before 9 PM was `analytics-smoke` at 8:43 PM, while my 258-page preview sweep was running. Three came between 10:22 and 10:28 PM (the insights-cache Panini leg, `pinnacle-metadata-backfill` discovery, `refresh_wmc_fmv_changed`), with a pg_cron statement timeout on `rpc-topshot-lock-events` at 10:19 PM. They are the same lanes the 12-10 morning handoff listed for the night before (its insights-cache kill was also at 10:22 PM). My five-fetcher sweep ran 10:18 to 10:21 PM, so it cannot be ruled out as a contributor.
- pg_cron: 0 failed runs from 8:30 PM to 11:07 PM, apart from one: `rpc-topshot-lock-events` hit its 120 s statement timeout at 10:19 PM. No `job startup timeout` at the :07 ticks read (9:07, 10:07 and 11:07 PM); at 10:07 PM the slowest start in the minute was 0.4 s.
- Vercel runtime errors, 24 h at 8:25 PM: 46 groups, none above 8. Nothing new in kind. After the two deploys: two groups, one occurrence each (the Blazers hub panel's 10 s bound on my own cold verification fetch at 11:02 PM; a `wallet-summary` 20 s timeout at 11:04 PM), both known kinds.
- CI: `7e05c8b` green at 11:07 PM (CI, E2E DOM Smoke, Smoke Tests, Cadence type-check). `a8d32fa` green earlier. One CI failure in the last 200 runs before tonight (12-09).
- Supabase security advisor: no ERROR. `npm audit --omit=dev` 0. Dependabot 0 open. No key-shaped string in tracked files. Headers: HSTS preload, CSP, frame deny, nosniff present; apex and http redirect to www.
- 28 admin and cron endpoints probed without credentials (GET and POST): 41 answered 401, 11 405, 2 404. Two answered 200 to GET: `/api/admin/backfill-topshot-offers` and `/api/cron/offers-sweep`. Both are read-only status handlers (a block cursor; a count). They change nothing. See item 9.

## QA

- **Link previews, Twitterbot, 258 pages** (8:43 PM): 257 answered 200; all 138 card images are PNGs, 136 at 1200×630. Defects found are in "What shipped".
- **Five more fetchers, 37 pages each** (10:20 PM; Facebook, Slack, Discord, WhatsApp, LinkedIn): 37 of 37 pages 200 with title and image for every one; 26 of 26 images 200; no bot challenge.
- **Real phone-width browser, 206 pages** (9:52–10:11 PM, two at a time): every page 200; no sideways scroll, no broken image, no stuck loader. One console error: `/api/market` for Candy answered 503 once (cold, 8.5 s), then 200 (item 8). `/mfl` showed "Couldn't load… Try again" once and loaded clean on a second run; not filed. The two "clipped control" flags are pack names cut with an ellipsis by design.
- **Structured data, 16 page types:** JSON-LD parses on all; one `<h1>`, a title and a description on each.
- **Signed in, in Chrome:** dashboard, binder, alerts, trades and the trophy tab rendered with no console error and no overflow at 767 px. My Teams showed "Checklist count unavailable" on a cold load; fixed in `a8d32fa`.
- **Sitemap:** index and 11 children 200, 150,915 URLs.

## Concierge feedback, user flows, new-member ramp

Full read: Project doc `claude/activity-onboarding-concierge-review-2026-12-10.md`. In short:
- Feedback queue 0 open; no thumbs-down or escalation since 12-01. Five of six outside conversations were the same in-page question about the Wallet FMV tile.
- Google visits doubled week on week (26 → 53) and 50 of the 53 left after one page; edition pages are the door. ChatGPT → `/insights/account-value` is the door that produced accounts.
- Six signups in five days, five saved a wallet, one came back. Of 32 accounts since 11-08, one has an alert.
- One new member was signed out 17 seconds after signing in, from the account panel whose only red button was Sign Out. Fixed and now counted.

## Post-ship watch

| Change | Read | Verdict |
|---|---|---|
| Jobs off :07 | 9:07, 10:07 and 11:07 PM ticks: 0 startup timeouts; slowest start in the minute 0.4 s (6 to 10 s at 8:07 PM). Job 982 ran in 33 s at :28 (78 s at :06), 960 in 24 s at :44 (38 s), 235 in 31 s at :34 (95 s) | working: 0 startup timeouts at any :07 tick through 5:07 AM; falsifier runs to 12-24 |
| Job 633 at :04 | 4:04 AM run 57 s, succeeded (98 to 104 s and two kills at 4:29 AM over the six mornings before). Slower than the 27 to 42 s predicted | working, less than predicted; revert rule stands (90 s+ on 3 of 7 mornings) |
| Preview robots group, share tags | live robots.txt and tags re-read after each deploy; five-fetcher sweep | working |
| `atlas_await_owner_page` | 104 runs since the deploy, 101 of 103 `studio_ok`; morning seed pass 97.6 % ok. Large wallets were not faster (429 ms per 100 Moments against 307 to 349). Database cost per page is the same as before; the saving is transfer only | correct; the speed claim did not hold |
| Haircut leg order | first run 2:35 PM PT 12-11 | not yet exercised |
| Sign Out event | `sign-out-click` rows | not yet exercised |

## Queued for Trevor / Claude Code

**As of 12-11 9 AM PT, still open from this list: item 14 only (Fast Break's card, when the page launches).** Items 4, 10 and 11 were worked in round three (bottom of this doc). Everything else below is marked with what happened to it.

1. **✅ Done 12-11 (round two below).** ~~[Trevor, 1 min]~~ **Delete the scheduled task "RPC: Candy prune-proof + tier-median week read (12-13)"** (`trig_01KbkWBB5UeNjagmgQEsukCB`). It was saved with no connectors and would stop at "no Supabase tools". Its replacement, "…, with database access" (`trig_01AkvYP3sP2iwq4ypqZTFLMi`, Sun 12-13 10:43 AM PT), is in place. I did not delete the original.
2. **✅ Shipped 12-11 (round two below).** ~~[Trevor's call]~~ **The first-alert card never reaches new members.** It waits 12 hours after a first dashboard view (an 11-10 rule from the Dame Time week); five of six new members this week never had a second day, and it was shown once. Showing it in session one, after the wallet save, is a one-constant change. Numbers in the review doc, proposal R1.
3. **✅ Answered 12-11 (morning section below).** ~~[Trevor, 5 min]~~ **Search Console queries for `/panini-blockchain/edition/*` and `/nba-top-shot/edition/*`.** 45 of 47 Google landings on those pages since 11-17 left after one page. The queries say whether that is a satisfied look-up or a missing next step.
4. **[Trevor's call] The Wallet FMV explainer.** The same concierge question five times from one link; a two-line explainer under the tile would answer it. Proposal C1.
5. **✅ Shipped 12-11 (round two below).** ~~[P3, Claude Code]~~ **Cold `/share/<wallet>` for large wallets** takes as long as its snapshot read (2.4 to 20.5 s across five seeded wallets tonight); a preview fetcher gives up first. Lever: bound the metadata read and let the card image carry the numbers.
6. **✅ Pin pages shipped 12-11; the rest closed (round two below).** ~~[P3, Claude Code]~~ **Card polish:** Candy entity cards render in 4.5 to 5.5 s cold; Pinnacle pin pages use the raw 2880×2880 art (about 1.9 MB) as the card; `/teams`, `/leagues` and `/analytics/*` use the default card; 77 `og:title`s run past 70 characters.
7. **✅ Fixed 12-11 (morning section below).** ~~[P3, Claude Code]~~ **Why the Panini haircut leg takes 37 to 125 s to examine 0 rows.** Tonight's change only stops it starving Top Shot.
8. **✅ Shipped 12-11; one slower read remains, measured (round two below).** ~~[P3, any session]~~ **Candy Market cold read** (the morning handoff's item 9): measured tonight. Warm, the board read is 146 ms and 56k buffer hits (20.6k of them the per-row holder look-up, 15.5k the price history merge). Cold it took 8.5 s and the route answered 503, then 6.5 s. That was my sweep, not a visitor; the rule to act (a visitor's `candy fetch err`) has not fired.
9. **✅ Closed 12-11, nothing to fix (morning section below).** ~~[P3, Claude Code]~~ **Two unauthenticated status GETs** on admin and cron routes (above), plus `backfill-offer-fill-sales`, `backfill-topshot-missing-fill-offers` and `price-snapshots`, which have the same shape. They disclose a block cursor, a row count and the name of an environment variable. Putting them behind the bearer check is a few lines each.
10. **[watch] `net._http_response` holds 4.8 GB** for six hours of pg_net responses. Lowering `pg_net.ttl` is a config change for an attended session. `SearchMarketplaceTransactions` stores 1.6 GB of bodies per six hours.
11. **[watch] `rpc-wmc-metadata-reconcile`: 4 deadlocks in 72 h** (read 8:40 PM PT). Not investigated.
12. **✅ Done 12-11 (morning section below).** ~~[not done]~~ **The concierge panel was not exercised in a live browser tonight** (Chrome was in use by the MFL task when I got to it). Its answers were read from stored conversations.
13. **✅ Four more read 12-11; the rest go to a one-time task at 10:17 AM PT (round two below).** ~~[not done]~~ **The older recurring scheduled tasks were not re-read.** I read the 12 newest tasks and the two recurring ones at the top of the list (MFL read, daily lineups; both ran today). The listing returns each task's whole prompt, and paging all of it was not worth what it would have displaced.
14. **[not done] Fast Break's canonical and card.** `/nba-top-shot/fast-break` is not launched; revisit when it is. spitehouse found it and opened it five times.

## Failed / blocked / reverted

Nothing reverted. One pre-push run failed and was fixed before anything was pushed: seven static pages carried the brand in a `title:` literal, which the double-suffix guard bans; the brand is now appended inside the helper.

## Overnight reads

Appended by the same session as they are taken.

- **11:08 PM PT, answering the daytime monitor's 11:04 PM filing (`2026-12-11T0706Z`, item 1).** `run_portfolio_snapshot_job` is pg_cron job 546, `rpc-portfolio-snapshot-primary`, daily at 11:01 PM PT. Its last six runs took 7, 27, 247, 8, 48 and 300 s (12-05 → 12-10). So it is there every night at that minute and is long on some nights (12-07 as well as tonight). Tonight my code deploy went live at 11:02 PM PT, one minute into it, and a new deployment starts with cold caches; my verification fetches followed. That overlap is a fact; which of the three made tonight's run 300 s is not established. At 11:08 PM: 4 active sessions, 4 in IO wait. **No further code push or page sweep from this session tonight.** For the next unattended pass: keep code pushes out of 10:55–11:10 PM PT as well as the seed-wallet hours.
- **12:21 AM PT.** First real runs through `atlas_await_owner_page`: 20 `wallet-backfill-allday` runs since the 11:02 PM deploy, 20 ok, `studio_ok` on all 20; the largest custody walk was 506 Moments and the slowest run 2.9 s. No wallet with 1,000 or more yet, so the duration half of the watch is still unread. 12:07 AM tick: 0 startup timeouts, slowest start 0.5 s. Statement-timeout kills since 8:23 PM: 7 (prior three nights to the same minute: 7 / 0 / 0); the three after 10:45 PM were `daily-portfolio-snapshot` at 11:01 and 11:05 PM (the nightly job in the entry above) and the insights-cache Panini leg at 11:37 PM. Vercel since 11:10 PM: six groups, one occurrence each, all known kinds (Lakers hub panels' 10 s bound, three pack-detail 5 s bounds at 11:38 PM, the Panini board in the cron). No `sign-out-click` rows yet.
- **4:12 AM PT.** **Job 633 at its new minute: 57.1 s, succeeded** (4:04 AM). At 4:29 AM the six mornings before were 97.6, 101.4, killed at 120, 104.0, 102.8 and killed at 120 s. So the run roughly halved and was not killed, but it is above the 27 to 42 s I predicted (the 1:04 AM run was 37.6 s): something else still costs it at that hour. The falsifier stands as written (90 s or more on 3 of the next 7 mornings: revert). **Startup timeouts: 0 at every :07 tick from 9:07 PM to 4:07 AM;** the slowest start at any of them was 1.8 s. pg_cron failures since 8:30 PM: still the one at 10:19 PM. Statement-timeout kills since 8:23 PM: 9. `wallet-backfill-allday` since the deploy: 21 runs, 21 ok, 21 `studio_ok`, still none with 1,000+ Moments. **The 1:11 AM nightly pass** (`docs/handoff-2026-12-11-overnight-pass.md`) was GREEN and shipped nothing, leaving the night's shipping to this session; it re-read the five ships and found no regression. It adds one number to item 10: `net._http_response` was 5,445 MB at 1 AM (4,803 MB at 9 PM) and the database grew 1.77 GB in a day.
- **5:40 AM PT, final.** The morning seeded-wallet pass (4:45 to 5:30 AM) was the first large pass on the slim await.
  - **Correctness held:** 83 `wallet-backfill-allday` runs, 83 ok, `studio_ok` on 97.6 % (the three mornings before: 95.1, 100, 97.4 %). Since the deploy: 104 runs, 101 of 103 `studio_ok`. No statement-timeout kill in the window (1 / 0 / 0 on the three mornings before).
  - **It was not faster, and I predicted it would be.** Runs with 1,000+ custody Moments: 11 runs averaging 18.0 s for 4,187 Moments, which is 429 ms per 100 Moments. The three mornings before: 349, 310 and 307 ms per 100 Moments (8.9 to 10.9 s for 2,545 to 3,516 Moments). One morning, eleven runs, larger wallets, so this does not show the change made it slower either; it does mean the "elapsed time should fall" line in the ledger is unsupported.
  - **Why, measured:** inside the database the two awaits cost the same. On 40 pages from this morning, `atlas_await_owner_page` took 496 ms (with 1,205 cold page reads) and `atlas_await_response` 531 ms (warm): about 12 ms a page either way, because parsing the 490 kB body dominates and both do it. What the change removes is the transfer to the function and the parse there (about 490 kB a page down to about 6 kB), not database work. So the inbox filing's guess that this was a database CPU cost in the 5 PM hour is **wrong**, and the 5:01 PM read should not expect the spell to move because of it. The filing carries this correction.
  - pg_net stored 802 owner pages, 352 MB, for the window: unchanged by design.
  - Startup timeouts at :07: 0 all night (9:07 PM to 5:07 AM). pg_cron failures since 8:30 PM: 1. Statement-timeout kills since 8:23 PM: 11. `sign-out-click`: 0 rows yet. Vercel since 12:25 AM: six groups, none above 2, all known kinds. CI green on `f0d7859`; no CI failure since 12-10.

## 12-11 morning, after Trevor's "Keep going" (6:22 AM PT)

- **Item 3, answered.** Search Console, 28 days, read in Trevor's Chrome (I had said I could not read it). Whole site: 40 clicks, 2,090 impressions, average position 14. Panini edition pages: 15 clicks, 798 impressions; the queries are price questions ("price", "value", "how much is this worth", "will it drop", "where else can i buy") or a card's name. Top Shot edition pages: 1 click, 102 impressions. The one-page visits are mostly satisfied look-ups, not a missing next step. Detail in the Project review doc.
- **Item 4, resolved without action.** `topshot-active-listings-ingest` ran at 2:13 AM and 5:13 AM PT on 12-11. Over four days it runs at :13 past 11 PM, 2 AM, 5 AM and 8 AM and misses the daytime slots, so the 900-minute line is crossed on any evening after a missed 8:13 AM run. That is the desktop asleep or in use, not a failing task.
- **Item 7, fixed** (ledger 12-11, code). Panini records no floor price on any thin row, so the haircut could never examine one there. The route now asks `edition_fmv_current` first and does not run a leg that has nothing to cut.
- **Item 9, closed: nothing to fix.** The repository is public, so the route source and the environment variable's name already are; the block cursor and row counts are chain-derived. The GETs change nothing. Gating them risks an unseen cron-job.org caller for no gain.
- **Item 10, corrected.** `net._http_response` is not growing day on day. It was 5,445 MB at 1 AM and **1,852 MB at 6:41 AM**: the 1:17 AM autovacuum on its toast table released the space, and the database went from 68.7 GB to 64 GB with it. The table swells through the evening seed pass and is given back overnight. The "+1.77 GB in a day" in the 12-11 overnight handoff was mostly this high-water mark.
- **Item 12, done.** The concierge panel opened signed in on production at 6:45 AM PT and answered the "Top sales today" preset in under 20 seconds, saying plainly that nothing had sold at the top end today and that the table was the 7-day board.
- **Item 5, sharpened, not fixed.** The share page's body awaits the snapshot at the top level and its metadata awaits the same read, so bounding the metadata alone would not get the `<head>` to a fetcher sooner. It needs the snapshot-dependent body under Suspense, or a stored snapshot.
- **One red CI run, mine, nothing lost.** `745ed4b` failed the `Ledger no-clobber guard`: I had committed the 6:54 AM entry with a placeholder in its heading and corrected the heading in the next commit, which the guard reads as a deleted entry. The code commit `65acebc` and the tip `cfddc05` are green, and `65acebc` is the production deployment (READY). Rule recorded in `docs/reference/ledger-discipline.md`.

## 12-11 morning, round two, after Trevor's "Keep going and do it all" (7:15 AM PT)

Trevor's reply covered the two decisions put to him and the open items. Ledger entries for 12-11 carry the detail and each revert.

- **Scheduled task deleted** (decision 1): "RPC: Candy prune-proof + tier-median week read (12-13)", the copy with no connectors. Its replacement with database access runs Sun 12-13 at 10:43 AM PT.
- **First-alert card shows in a new member's first session** (decision 2; reverses the 11-10 rule). The 12-hour wait is gone. It still needs a saved wallet, still stops after 3 dashboard loads per browser, still has "Not now". Read on 12-18: shows against clicks and new alerts among accounts created after 12-11.
- **Item 6 (card polish), the part worth doing:** `/pinnacle/moment/<render_id>` (2,812 sitemap pages) named the pin's raw 2880×2880 art as its card, declared as 512×512; wide previews cut the top and bottom off the pin. It now names the drawn 1200×630 edition card. `/teams` and `/leagues` keep the default card (index pages, no single subject). `/analytics/*` is behind sign-in, so its card is never read: closed.
- **Item 5 (share page), fixed.** The head waits at most 2.5 s for the snapshot and a loading boundary lets it go out before the card body. A snapshot that has not answered is treated as a read that did not answer (still indexable), never as an empty wallet.
- **Candy market's first read, fixed at the source.** The view builds ~4,100 listings before the route keeps 500 (62,991 buffers). The first cold request answered 503 at the 8 s bound on 12-10 and again at 7:24 AM on 12-11. The route now reads a stored copy (`mv_candy_market_board`, same rows) while a one-row refresh stamp is under 90 minutes old, and the live view otherwise. Refreshed hourly at :31 (first scheduled every 15 minutes; re-timed 11 minutes later once a refresh measured 2.8 to 13.5 s and ~81k buffers).
- **Older recurring scheduled tasks:** see the final report for which were re-read. The listing returns each task's whole prompt, about two tasks a page.

**Watch, added:**

| what | read | holds if | otherwise |
|---|---|---|---|
| job 994 `rpc-candy-market-board-stored` | `cron.job_run_details` for jobid 994, a day of runs | 0 failures, runs under ~30 s | re-time or drop it; the route falls back to the view by itself |
| Candy market first read | `curl` `/api/market?collectionId=candy-mlb` after an hour with no visit | 200 (not 503), in roughly 4 s | check the stamp's age: `select now() - refreshed_at from mv_candy_market_board_stamp` |
| first-alert card | `usage_events` `first-alert-prompt-shown` / `-click` / `-dismissed`, accounts created after 12-11, on 12-18 | shows on first-day dashboards and at least one click or alert | the card's offer, not its timing, is the problem (11-10: 84 shows, 2 clicks) |
| `/share/<wallet>` head | fetch a large seeded wallet's share page cold as a preview fetcher | first byte within ~3 s, `og:title` and `og:image` present | the bound is `SHARE_METADATA_SNAPSHOT_BOUND_MS` |

**After the 7:58 AM PT deploy (`789ee6a`), read on production:**

- **CI:** green on `789ee6a` at 8:05 AM PT (CI, E2E DOM Smoke, Smoke Tests, Cadence type-check). Live about two minutes after the push.

- **Candy market:** three uncached requests answered 200 in 3.6, 4.6 and 0.8 s. The route is reading the stored copy: the stamp relation's scan count rose by exactly one per request and the stored board's with it (`pg_stat_all_tables`, 5 → 9 and 8 → 12 across three requests plus one probe each). The first scheduled refresh ran at 7:31 AM (13.5 s); the hourly schedule's first run is 8:31 AM.
- **What is still slow there, measured:** after the board, the route reads `candy_listing_floor` for the "# Listed" count, and that view costs **31,660 buffers** however few editions are asked for (it rebuilds the newest snapshot per Candy edition first). That is the 3 to 4 s on a request shape nobody has asked for recently. It is under the 8 s bound and the route already treats a failure of that read as "count unknown", so it no longer produces the 503. Lever if it matters: store that view's rows beside the board and refresh them in the same function (`refresh_candy_market_board_stored`). Not done: one deploy an hour, and the 503 is the part a visitor saw.
- **Pinnacle pin page:** `/pinnacle/moment/OEV1-BATB-DUST-S4` names `/api/og/edition?collection=disney-pinnacle&slug=…` at 1200×630.
- **Share page:** a large seeded wallet's page as a preview fetcher: first byte at 2.8 s with the title, canonical and `og:image` inside `<head>`; the body finished at 16.9 s. Before, nothing arrived until the body did.
- **First-alert card:** not exercised on production (it needs a brand-new account with a saved wallet and no alerts); covered by its tests, and by the 12-18 read.
- **Scheduled tasks:** four recurring ones re-read this morning (MFL API read, daily lineups, daytime monitor, monthly deep audit): all have their connectors, the three that have run succeeded on their last run, and nothing in their prompts is out of date. The rest are read by a one-time task today at 10:17 AM PT ("RPC: read every recurring scheduled task (one-time audit)"), which files what it finds to the inbox and changes nothing.

## 12-11 morning, round three, after Trevor's "Work through anything still open" (8:09 AM PT)

- **Item 4, the Wallet FMV question: shipped, without a caption.** The 11-24 rule for that tile is one number and no subtext, so the two-line explainer I proposed would have broken it. Instead the "?" beside Collection value now opens the answer in place ("adds up the current FMV of every Moment here, priced by its edition. A low or special serial adds no premium to this total."), with "Ask about this wallet" leading on to the concierge. Hidden until asked. Both claims were checked against `get_wallet_summary` on 12-10.
- **Item 11, the reconcile deadlocks: diagnosed and fixed.** The other side, from the Postgres log, is the per-wallet metadata fill the wallet backfill calls. Both update many `wallet_moments_cache` rows in one statement in different orders. The reconcile now locks its rows first with SKIP LOCKED and updates only those. First run on the new body by pg_cron: 8:15 AM PT, 45.6 s, 2,090 rows, the same range as the four runs before.
- **Item 10, `pg_net.ttl`: decided, left at 6 hours.** About 60 functions read `net._http_response`, several on a later tick than the one that sent the request. A shorter ttl silently drops responses for any lane that collects later than it. The table returns its space every night, so the only gain is a lower evening peak.
- **The Candy market's remaining slow read: fixed.** The "# Listed" count now comes from a stored copy refreshed with the board (`mv_candy_listing_floor`); the view cost 31,660 buffers a request.
- **New this morning, from the 8:05 AM daytime monitor filing:** `espn-athlete-bio` read as stalled while its job succeeded every 10 minutes. Its idle ticks wrote no row; they now write one a day. The filing's second item (the daily wallet-price resync was killed at 600 s for the first time since 12-04) is a three-morning watch by the monitor's own read and was left as one.
- **Proposal F2 from the review (a "What is a collection worth?" link on edition pages): not shipped, and I no longer propose it.** Search Console showed the one-page Google visits to edition pages are mostly satisfied price look-ups, so there is no leak there for a link to fix.
- **Not done:** Fast Break's card (the page is not launched). The older recurring scheduled tasks are read by the one-time task at 10:17 AM PT.

**After the 8:58 AM PT deploy (`79a5430`), read on production:**

- **CI:** green on `79a5430` (CI, E2E DOM Smoke, Smoke Tests, Cadence type-check).
- **Candy market, an hour after its last visit (8:59 AM PT):** first request 200 in 4.0 s (it was 503 at 8.2 s at 7:24 AM; this one also carried a new deployment's cold start); two more uncached shapes 0.87 and 0.74 s (3.6 and 4.6 s at 8:00 AM, before the listed count had its stored copy). All 60 rows carried a listed count. The three stored relations' scan counts rose with the three requests, so the route is reading them. The hourly refresh ran at 8:31 AM: 15.6 s for all three.
- **Collection value "?", in a real browser at 390 and 320 px** (a seeded wallet's binder, $122,696): no answer shown before the click; the click opens the two sentences and "Ask about this wallet"; no sideways scroll at either width; a second click closes it; no console error.
- **Reconcile on its new body:** 8:15 AM (45.6 s, 2,090 rows) and 8:45 AM (46.2 s, 976 rows), both succeeded; 0 pg_cron failures of any job since 7:20 AM.
- **`espn-athlete-bio`:** the 8:22 AM tick wrote its idle row (`ok`, 7,911 answered, 0 stuck) and the lane left the stalled list.

## 12-11 morning, round four, after Trevor's "Keep going" (9:44 AM PT)

Worked the 12-11 overnight handoff's queue (`docs/handoff-2026-12-11-overnight-pass.md`) and what it led to.

- **Its item 13, "two counts that went down": both explained, neither a fault.** All Day lost 116 MEDIUM editions because the sales of its three busiest days (11-10 to 11-12) are leaving the 30-day window this week; it will fall again on 12-11 and 12-12 and then stop. Candy lost 18 editions to the daily alias dedupe. The steer now says not to file a second day of decline.
- **Found on the way and fixed (ledger 9:51 AM PT):** the Candy alias-edition retire job had reported about 34 rows deleted on every 15-minute run for at least 60 hours while deleting none (it counted before a rollback), and two alias editions could never be retired because of a duplicate price bucket it did not clear. First run after the fix: both deleted, 0 left, counts real.
- **Its "DB +1.77 GB" item:** per-table sizes are recorded in the steer so tomorrow's pass can diff. The database is 66.2 GB at 9:45 AM against 68.7 GB at 11 PM last night; the evening swell is the pg_net response table.
- **Its items 9 and 12** (Candy market cold read; the Top Shot listings feeder) were closed earlier this morning.
- **Health at 9:45 AM PT, after both deploys:** 0 pg_cron failures since 7:20 AM; nothing in the stalled list; the reconcile has run three times on its new body (45 to 46 s each, no deadlock); the hourly stored-board refresh 13.5 / 15.6 / 17.4 s; 1 of 2 active sessions in IO wait.
- **Its item 2, the UFC price-withdrawal rule after a full weekly re-price: PASS** (read 10:00 AM PT). 552 priced, 73 without a price, 29 withdrawn; no withdrawn edition has a live ask or a sale in a year, no priced edition lacks both, and every edition has been re-priced since the rule shipped. One edition regained a price through a new ask. The watch is closed in the steer.
- **The monitor's second item this morning (the daily wallet-price resync killed at 600 s):** the job now logs how long each collection took (ledger 10:00 AM PT), so tomorrow's 4:33 AM run says which leg spends the time instead of three mornings of watching.
- **Its item 8 (stop `candy-editions-ingest` re-fetching the same ~266 Team Ball cards): shipped in a narrower shape than queued** (after Trevor's 10:13 AM "Keep going"). Not the census's whole reuse path, only its no-change case: a card that arrives without metadata, whose stored row already names its current owner and a complete edition, is marked seen and not fetched. It writes no edition key, label, serial or owner, so there is nothing for the three census guards to protect except eligibility, and each of them (split key, alias key, name-keyed 1-of-1) simply sends the card to the fetch as before. All 946 stored Team Ball holdings have a complete edition, none an alias or a 1-of-1. First real runs are 5:10 and 8:10 PM PT tonight; a one-time task reads them at 8:47 PM PT.
- **Its items 7 and 11:** nothing to act on (the client-error beacon has had 0 rows for that page in 24 h; the UFC "Hype" series question is Trevor's call).


## 12-11 late morning, round five (10:13 AM "Keep going"), close-out at 10:55 AM PT

- **`candy-editions-ingest` seen-unchanged change is live** (ledger 10:43 AM PT): CI, E2E DOM Smoke, Smoke Tests and Cadence type-check green on the code commit; Vercel build succeeded. Not yet exercised by its real caller: the first runs are 5:10 PM and 8:10 PM PT today, read by the standalone 8:47 PM task (steer item 18 carries the falsifier and the baseline: fetched 219 to 266 per run, 305 to 652 s).
- **Health at 10:55 AM PT:** 0 pg_cron failures and 0 Vercel runtime errors in the last hour; nothing in IO wait; the stored Candy board refreshed at 10:31 AM in 11.1 s. `refresh_wmc_fmv_changed` had 7 statement-timeout kills in 14 hours out of about 168 runs (the same rate the overnight handoff recorded; every kill is followed by a clean run five minutes later). Left as is.
- **The one-time recurring-task audit ran** and filed `docs/overnight/inbox/2026-12-11T1822Z-scheduled-task-audit.md`: 19 recurring tasks read (14 enabled, 5 disabled), 10 findings, none failing. Nothing on the account was changed at that point. Every item below waited on Trevor, because each is a delete or a prompt rewrite of a task he owns. **⏱ 12:25 PM PT: he said "Do all 10" at 10:56 AM and all ten are done; see round six below.**
  1. The nightly pass, context hygiene and the daytime monitor run in the cloud and cannot see the laptop folders, so the mount lock, the FREEZE check and the stranded-output sweep have been skipped for eight nights. Fix: make the prompts cloud-first (the repo push route they already use), and check `docs/FREEZE.md` on `main`.
  2. `Rpc flow ecosystem watch` has not put its log on `main` by itself since 11-25 (its prompt says not to commit).
  3. Five disabled duplicate tasks are still on the account and can be deleted (ids in the filing).
  4. `Rpc dependency advisory digest` is the only unattended task allowed to `DROP INDEX`, and it has no push route for the migration file. Suggested: report-only.
  5. The Fast Break sync, the MFL read and the lineups task drive the one Chrome within minutes of each other. Suggested: move the MFL read to 4:17 PM and 10:17 PM PT.
  6. `Rpc weekly health check` flags against a database ceiling of about 64 GB that was passed this week (66.2 GB at 9:45 AM). Re-base it.
  7. `Rpc data quality sweep`: two instructions name a column and a CLAUDE.md schema block that no longer exist.
  8. Eight recurring tasks are still pinned to `claude-opus-4-8`; changing that means recreating them from a chat with the repo attached.
  9. `Rpc daytime monitor`: two job times in its prompt are stale, and its 5:00 PM and 11:00 PM ticks start inside the two busiest database windows. Suggested: move it to :30 past.
  10. `Panini freshness check`: two phrases still say six walks a day; the gates themselves are right.


## 12-11 midday, round six (10:56 AM "Do all 10"), close-out at 12:30 PM PT

All ten findings of the recurring-task audit were carried out on the scheduled-task account. No code, migration or data changed, so there is no ledger entry. Full record with every task id: `docs/reference/autonomous-tasks.md` → "Push route for scheduled tasks", 12-11 note.

- **1. Nightly pass, daytime monitor, context hygiene:** the push block at the top of each prompt is now cloud-only. FREEZE is read from `docs/FREEZE.md` in the clone; the mount lock and the nightly's stranded-output sweep are retired. Prompts updated in place; each came back re-signed by the laptop.
- **2. Flow ecosystem watch** now commits and pushes its own log (three stale lines in its prompt fixed).
- **3. Five disabled duplicate tasks deleted.** The tool's note: the chats made from their runs may be deleted too, and that cannot be undone.
- **4. Dependency advisory digest is report-only.** It drops nothing and lists the safe candidates with both statements.
- **5. MFL read moved** to 4:17 PM and 10:17 PM PT.
- **6. Weekly health check:** baseline ~64.8 GB, flag line ~75 GB (a pick, about three weeks of growth; Trevor may change it); pack-EV read covers every collection.
- **7. Data quality sweep:** check 4 joins `collections` on `unmapped_sales.collection_id`; check 9(b) reads `docs/reference/schema-truth.md`.
- **8. The eight `claude-opus-4-8` tasks** were recreated as cloud tasks on the current model with the same names and schedules (items 2, 4, 6 and 7 are folded into them, plus the weekly health report, pending signups watch, monthly strategy review and monthly memory consolidation). The eight old copies are disabled, not deleted.
- **9. Daytime monitor** runs at :30 past (8:30 AM to 11:30 PM PT); its two cross-collection job times are corrected (2:02 AM and 2:35 AM PT).
- **10. Panini freshness check:** two phrases now say a healthy day is 3–4 walks.

**Verified:** every stored prompt equals its scripted build byte for byte (eight new, four updated in place). **Not verified:** none of them has run yet. First runs: monitor 2:30 PM PT today; nightly 1:01 AM 12-12; signups watch 8:45 AM 12-12; health check and health report Mon 12-14; data quality Tue 12-15; flow watch and dependency digest Wed 12-16; hygiene 12-24; strategy review and memory consolidation Jan 1. On each, read whether it found the repo attached with push.

**After Trevor's 12:29 PM "Do what you think is best" (close-out 12:36 PM PT):**

- **The monthly deep audit prompt is cloud-only too** (it runs next at 1:00 AM PT Tue 12-15 and would have tried the laptop first). Same check: stored copy identical to the scripted build, re-signed by the laptop.
- **Database flag line:** stays at about 75 GB.
- **Old disabled copies:** each is deleted once its replacement's first run is verified clean, and kept otherwise. Three one-time cloud tasks do that reading and write a line into `docs/reference/autonomous-tasks.md`: Sat 12-12 10:07 AM PT (nightly, monitor, signups watch; changes nothing), Wed 12-16 1:37 PM PT (six replacements and the deep audit; deletes the verified old copies), Sat Jan 2 10:17 AM PT (strategy review, memory consolidation, context hygiene; deletes the last two). A replacement that did not run cleanly keeps its old copy and gets an inbox filing.


## Thread close-out, 12-11 ~1:26 PM PT (Trevor, 12:37 PM: "work through anything else still unresolved… scheduled tasks live outside this thread… update any relevant documentation before I archive")

**Worked in this last round**

- **Pack History, the "second page" of three of six new members** (the review's "I did not check what that page showed"): checked, and it was a gap. The page answered with what RPC held while the wallet's first pack read was still running (11 to 71 minutes on five new wallets) and did not say so. It now does (ledger 12-11, two code entries). mike2121 opened it three times in ninety seconds on 12-10. Read on production in Trevor's Chrome after each deploy: the first wording told an established wallet its full list was "what has arrived", so a re-check of a wallet already read now has its own line ("Checking this wallet for new packs… The list below is from the last full check, N hours ago.").
- **Tomorrow's 4:33 AM wallet-price resync timing** had no reader between the night pass (1 AM) and the monitor: it is now item 4 of the 12-12 10:07 AM check.
- **The 11:04 PM 12-10 monitor filing, item 2** (the Top Shot listings feeder): the answer from 6:40 AM is now appended to the filing and the index.
- **The five prompts edited in place** have their before and after text saved in the Project (`claude/patches/2026-12-11-scheduled-task-prompt-rewrites/before-after.md`), since the scratch copies die with this thread.
- **Inventory of every recurring task** as of today: `docs/reference/autonomous-tasks.md`, "Scheduled-task inventory".

**Scheduled tasks: all standalone.** Every task this thread created starts its own session (checked in the task list: none is tied to this chat). The dated reads and who makes them are in the 12-11 ~1:26 PM steer at the top of `docs/overnight/focus.md`.

**Open when the thread closed, none of it waiting on the thread**

| what | where it is carried |
|---|---|
| First runs of the 12 rewritten or recreated scheduled tasks | three one-time tasks (12-12, 12-16, Jan 2) → "First-run read" lines in `autonomous-tasks.md` |
| The evening spell with the wider dispatch spread; the haircut leg order | one-time task, 5:01 PM PT 12-11 |
| `candy-editions-ingest` without the re-fetch | one-time task, 8:47 PM PT 12-11 |
| Which leg of the wallet-price resync spends the time | 12-12 10:07 AM check → steer item 17 |
| First-alert card in session one | one-time task, 12-18 |
| Job 633 at :04 (revert rule to 12-18); startup timeouts at :07 (to 12-24); job 994 daily | night pass, from the steer |
| `pack-sync-notice-shown`, `sign-out-click`, `value-explainer-open` counts | next weekly activity review |
| Fast Break's canonical and link-preview card | `docs/strategy/features/insights-and-seo.md`, when the page launches |
| First-run tour and empty dashboard as a brand-new member | not done; needs a new account |
| One reminder from a 12-07 chat ("Dune backfill: pre-floor All Day pack mints", Mon 12-14 10:00 AM PT) still delivers into that chat | Trevor: if that chat is archived, it may not run |

