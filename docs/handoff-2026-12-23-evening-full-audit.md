# Evening full audit — Wed 2026-12-23 5:13 PM PT onward (Claude Code cloud, autonomous)

Trevor, 5:13 PM PT 12-23: "work autonomously for the next 8 hours … audit of the entire platform, include the database, SEO, cybersecurity, cron job and pipeline, Vercel, and every tool we have in use, a full QA of every feature and user onboarding … fix any issues you encounter … look for cowork specific tasks. Connect to the repo."

**GREEN. Two code pushes and three migrations shipped. One security change to account tables is live and worth a read (first row below). 0 statement-timeout kills all evening. Oldest routed item is not from tonight: `/nba-top-shot/collection` plain-object rejection, 17 nights, in the 12-23 overnight handoff.**

The carried queue lives in `docs/handoff-2026-12-23-overnight-pass.md`; this file does not repeat it. The 1 AM overnight pass will carry it forward.

> ⚠ Nothing here is blocked by this session's environment. It pushed to `main` directly. Commit and deploy as usual. The reads it could not make are listed under "Tools" and belong to a signed-in browser, not to a broken environment.

## What shipped

| what | where | revert |
|---|---|---|
| **Five account tables were writable straight through the public API by any signed-in or anonymous caller.** Member write policies dropped and INSERT / UPDATE / DELETE revoked from `anon` and `authenticated` on `wallet_verification_challenges`, `trophy_moments`, `profile_bio`, `email_subscribers`, `user_profiles`. Every app write to them already goes through a server route with the service role, so nothing a member does in the product changes. | migrations `20261224013703`, `20261224014057` (applied 5:37 and 5:40 PM PT) | the `GRANT` and `CREATE POLICY` statements in each file's header |
| Welcome tour: a click on the dimmed page behind the first step no longer ends it for good; `/dashboard?tour=1` replays it and `/help` links that; the end event says how it ended (skip, finish, Escape) | `components/onboarding/FirstRunTour.tsx`, `FirstRunTourMount.tsx`, `app/help/page.tsx` | `git revert` the commit titled "onboarding tour replay, page metadata for simulator and Fast Break, smoke-route bearer for the live levels" (`7d864fc6f`) |
| Pack simulator pages: own title, `noindex, follow`, self-canonical (each was an indexable near-copy of the Packs tab) | `[collection]/packs/simulator/[distId]/layout.tsx` (new) | same commit |
| `/nba-top-shot/fast-break`: own title, description and canonical | `[collection]/fast-break/layout.tsx` (new), `lib/seo.ts` | same commit |
| Sealed boards per game in the sitemap; Below FMV title names all five collections; Pinnacle character pages no longer declare a `SportsTeam` | `lib/sitemap-data.ts`, `app/sealed/page.tsx`, `app/insights/deals/layout.tsx`, `lib/seo.ts` | same commit |
| `/api/smoke-test`: the paid concierge levels run only for the scheduler's bearer (any signed-in account could trigger them); the scheduled job fails if they did not run | `app/api/smoke-test/route.ts`, `scripts/smoke-gate.py`, `.github/workflows/smoke-tests.yml` | same commit |
| `/api/backfill-edition-names` accepted the header "Bearer undefined" when its secret was unset | `app/api/backfill-edition-names/route.ts` | same commit |
| Two new guards: every page under `[collection]/` declares its own metadata; a new migration that grants a member a write must say so on a marked line | `__tests__/collection-pages-declare-their-own-metadata.test.ts`, `__tests__/migration-new-member-write-grant-states-its-decision.test.ts` | same commit |
| Panini player page: "Most recent" and "Top sales" load for players with many cards (Damian Lillard's page said "Couldn't load these sales" on every load). Two read-only database functions read one edition at a time; the page calls them | migration `20261224022550` (applied 6:26 PM PT), `lib/panini/player-sales.ts` | `git revert` the commit titled "Panini player sales read per edition; Binder remembers only a search that loaded; QA copy and label fixes", then `DROP FUNCTION IF EXISTS public.panini_recent_sales_for_editions(text[], integer); DROP FUNCTION IF EXISTS public.panini_top_sales_for_editions(text[], integer);` |
| Binder: a mistyped wallet is no longer saved as this device's last search and replayed on the next visit | `[collection]/collection/CollectionTabClient.tsx` | same commit |
| Squeeze board: a full page says its four tiles cover the 200 rows shown | `app/insights/squeeze/SqueezeBoardClient.tsx` | same commit |
| A listing with a price is shown as at most 99% off (Panini's rounded figure printed "100% off" on a $1 ask) | `lib/market-format.ts` and four boards | same commit |
| Search empty state names collections and groups its numbers; sign-up tab title matches its heading; the sign-in form says what Trades, Alerts or My Teams is | `app/api/search/route.ts`, `lib/login-metadata.ts`, `lib/login-destinations.ts` (new), `app/login/LoginClient.tsx` | same commit |
| Six "Collection tab" strings now say Binder; two plurals; a grouped pack count; a Pack Reality note; two page landmarks; one input label | 12 files | same commit |
| `CLAUDE.md` Vercel line (approved 12-23 11:29 AM PT, item 13 of the Cowork handoff) | `CLAUDE.md` | `git revert` `f9e18f773` |

Ledger: three entries dated 2026-12-23 from this pass (5:41 PM, 6:14 PM, 7:16 PM). Checks before each code push: `npm run preflight` exit 0 on the final tree (`tsc`, lint ratchet, related tests, 271 tree-walking guards, the component coverage gate, migration parse). Planted defects were red for each new test.

## Verified after the 6:14 PM PT push (`7d864fc6f`)

- Production deploy READY; CI 28 checks passed, 3 skipped, 0 failed, including the full render build, DOM smoke and Smoke Tests.
- `/nba-top-shot/fast-break`: title "Fast Break Lineup Optimizer — NBA Top Shot | Rip Packs City", canonical to itself, indexable.
- `/nba-top-shot/packs/simulator/5639`: title "Pack Simulator — NBA Top Shot", `noindex, follow`, canonical to itself.
- `/help` carries "Skipped the welcome tour? … Take it again" linking `/dashboard?tour=1`. `/insights/deals` og:title names five collections. `/sitemap/12.xml` lists `sealed?game=` for lorcana, magic, one_piece and riftbound.
- After the two revokes: `anon` and `authenticated` hold no INSERT / UPDATE / DELETE on the five tables (`has_table_privilege`), `check_secdef_anon_execute_violations()` is empty, and the server routes that write them use the service role (read in code, one by one).
- **Not verified from here, needs a signed-in browser (Cowork item B7):** profile edit, pinning a trophy, verifying a wallet and subscribing, done as a real member after the revokes; the tour replay link and the welcome-step click, signed in.

## Verified after the 7:14 PM PT push (`69f1bb656`)

Deploy READY at 7:16 PM PT. Each page below was opened in a real browser at about 7:18 PM, one at a time.

- `/panini-blockchain/player/damian-lillard`: "Most recent" lists sales (Operation Detonation Silver #23/25 $1.00 on Dec 21, then four more) and "Top sales" is filled. "Couldn't load these sales" is gone. Before the push this page failed on every fresh load.
- `/login?intent=signup`: tab title "Create your free account | Rip Packs City", matching the heading; one `<main>`.
- `/login?next=/trades`: the form carries "Trades. Sign in to Rip Packs City to trade Moments collector to collector. Both wallets sign one transaction, so every Moment moves or nothing does. No custody, no fee."
- `/insights/squeeze`: 200 rows and the line "These four figures cover the 200 rows shown, the top of the board by your sort."
- `/nba-top-shot/sets`: "Binder tab first" and "GO TO BINDER"; the old wording is gone.
- `/insights/market-cap`: one `<main>`.
- `/disney-pinnacle/character/xenomorph` (from the first push): its structured data no longer names a `SportsTeam`.
- The ledger header says 7:16 PM; the push itself landed at 7:14 PM, 59 minutes after the previous deploy.
- **A pacing slip, stated plainly:** the two `EXPLAIN ANALYZE` reads behind queue item 3 ran at about 7:22 PM, six minutes after this deploy went live, inside the ten-minute rule. The sandbox's clock was read instead of the database's. They took 3.1 s and 1.8 s; statement-timeout kills stayed at 0.

## Health (5:20 → 6:56 PM PT 12-23)

| check | result |
|---|---|
| statement-timeout kills in `pipeline_runs` since 5:13 PM | 0 (same window the three nights before: 0, 2, 0) |
| pipeline runs, last hour at 6:21 PM | 2,176 runs, 13 failed. All 13 are the known Atlas 403 / 502 lanes (`atlas-pack-market`, `wallet-backfill-allday`, `wallet-backfill-multicollection-complete`, `pinnacle-wmc-render-id`) |
| pg_cron | 410 jobs, 396 active; one failing, job 889, already known |
| `rpc_ops_snapshot()` | clean except `candy_house_wallet_candidates` = 1 (the 8:11 PM review lane owns it) and `public_board_slow_count` = 6, which is a stale reading |
| `check_when_others_timeout_blind()` | 0 |
| Supabase advisors | 0 ERROR |
| Vercel runtime errors, last 90 min at 6:25 PM | 2, both known shapes: a `collection-snapshot` read timeout and `get_set_activity` timing out on one Pinnacle set page |
| Vercel runtime errors, 24 hours at 7:21 PM | 42 groups, none above 8 occurrences, all bounded-read or statement timeouts already on record. 13 of them last fired between 12:00 and 12:50 PM PT, the midday slowdown traced and fixed at 2:46 PM. One `/api/fmv-recalc` run hit the 300 s function limit at 12:28 PM in that window |
| client-error beacon | 0 in the last 90 min |
| database size | 75,623 MB |
| Pinnacle held pins with no `render_id` | 1,910 (was 13,405; draining) |
| `topshot-parallel-on-base-watch` | 6:27 PM run ok in 26.8 s. Its 12:27 PM run was ended by the statement timeout at 120 s |
| Pinnacle FMV recalc | ran every 3 hours today, on schedule (the QA sweep's "listings look 6 hours old" was not reproduced) |

FMV against what collectors paid, 7 days (`fmv_sales_backtest`): Top Shot published, all sales, 15.0 % median error at ratio 0.947; the naive last-three median is 13.0 % at 1.000. Top Shot HIGH ratio 0.900 against naive 0.947 (the fourth read with that gap; trigger in the overnight handoff not met). All Day published 21.7 % at 0.875; naive 25.0 % at 0.851.

Seeded-wallet waves, early read: the 4:45 PM primary wave carried 17 + 21 + 21 + 17 = 76 wallets against about 77 expected under the new shape. The formal read is the standalone task `trig_014bPJvNCzHfhKgu87ufZ3za` (12-24 6:17 PM PT).

## QA

A signed-out desktop sweep of the live site ran from 5:20 PM. It covered the home page, search, each collection's tabs, the insights boards, Panini and Candy entity pages, sign-in, and the owner rules (no paid tier, no FMV confidence label, no cart or gifting: all clean). **It did not finish:** from about 5:25 PM the site's Vercel Security Checkpoint answered the sandbox with 403 off and on, so the 390 px phone pass, the 404 checks, a Candy wallet lookup and several tabs were not done. Images cannot be judged from the sandbox. Those are Cowork items below.

Onboarding, the last 30 days of sign-ups with internal accounts left out (read 7:20 PM PT):

| step | people |
|---|---|
| signed up | 20 (3 in the last 7 days) |
| welcome email sent | 20 of 20, no send errors |
| added a wallet or username | 14 |
| shown the welcome tour | 13 of the 14 who signed up since it first ran on Dec 6 |
| left the tour on its first step / finished it | 8 / 6 |
| seen again more than a day after signing up | 10 |
| seen in the last 7 days | 7 |

Until tonight the tour's end event could not say how a person left. It can now, so the next read can separate Skip from an accidental click on the dimmed page. The mailers behind onboarding are healthy: `day1-onboarding` 3 of 3 runs ok in 72 hours, `weekly-digest` ok on 12-21 (67 sent), alert dispatch and send ok on every run.

Found by the sweep and fixed tonight (second push): the Panini player page's "Most recent" sales, the remembered mistyped wallet on Binder, the Squeeze tiles, "100% off" on a priced listing, the search empty state's database slugs, the sign-up tab title, the Sets and four other "Collection tab" strings, two plurals, the ungrouped pack count, Pack Reality's two counts, two missing page landmarks, one unlabelled input, and the sign-in form saying nothing about the tool behind it.

Found and left, each queued below with its reason: items 3 to 12.

## Tools

| tool | read | result |
|---|---|---|
| GitHub | push test, Dependabot | push to `main` works; 0 open Dependabot alerts |
| Vercel | deployments, runtime errors and logs | healthy; see Health |
| Supabase | advisors, cron, pipelines, grants | healthy; see Health |
| Resend | domain, usage, delivery, security checks | domain verified; 605 of 605 delivered; 989 of 3,000 monthly; 3 security checks failing, all about two-factor sign-in (Trevor's, carried) |
| Dune | usage | 3,999.999 of 4,000 credits used; paused until the 1-13 reset |
| Cloudflare | workers | 18 workers listed, none erroring |
| Scheduled tasks | `list_triggers` | five standalone tasks pending, none bound to this session; this pass created none |

Could not be read from this session: Vercel firewall and its vulnerability list (403 / 404 to the connector), GitHub secret scanning (403) and code scanning (no analysis configured), the cron-job.org console, and the apex-to-www redirect (the bare domain is not on the sandbox's allowed hosts).

## Read and left alone

- **Seventeen other tables a member can write directly** were reviewed one by one and left: each is a member's own row behind a row-level policy that names them (saved wallets, watchlists, alert rules, follows and the like).
- **Legacy 307 redirects** (`/pinnacle`, `/edition/[id]`, `[collection]/badges`): permanent redirects would be marginally better for search, several tests pin the current ones, and the gain is small.
- **Fast Break in the sitemap and its own share card:** a launch decision, not a fix.
- **`/trades/block` and `/trades/compare`** are indexable and not in the sitemap. Whether they should be found by search is a product call.
- **The trophy thumbnail read-side sanitize:** not done on purpose; the write side is now closed by the revoke.
- **Other reads shaped like the Panini one** (a long key list, ordered by a different column, with a limit): a scan found 22. The five on the largest tables were opened: Candy and Panini ask floors read 25 keys at a time, the Pinnacle special-serial read has two keys, the FMV sample is pinned to one collection and index-ordered, and the FMV backfill route chunks its keys. The wallet-cache ones are keyed on the wallet first. None reproduces the failure; no change. The other dozen are on small tables and were not opened.

## Cowork-specific tasks (need Trevor's Chrome, a signed-in dashboard or a connector)

1. **Walk the product as a brand-new member, signed in (B7).** Welcome tour start to finish, then `/dashboard?tour=1` to replay it, and click the dimmed page on the first step (nothing should happen). Then, because of tonight's revokes: edit the profile and bio, pin a trophy, verify a wallet, subscribe and unsubscribe to email. Each should work exactly as before. If one fails with a permission error, the revert is in the migration header and the ledger.
2. **Finish the QA sweep the checkpoint cut short:** the 390 px phone pass on every tab, the 404 pages, a Candy (Solana) wallet lookup on Binder, and the tabs not opened. Use the `rpc-surface-qa` skill.
3. **Vercel → Firewall:** which rule issued the Security Checkpoint 403s to the audit from 5:25 PM, and whether a real visitor behind a shared address could meet it.
4. **cron-job.org console:** confirm the header form the "stale FMV monitor" entry sends. The route matches it with `.includes`, which is looser than the shared helper, and tightening it blind could lock the job out. Follow `rpc-cron-ops` (no broad page read; the bearer is on the COMMON tab).
5. **GitHub → Security:** the secret-scanning page (the API refused this session).
6. **Ballerz Search Console read, 12-27 1:20 PM PT** (B1; task `trig_0131PCJqH99WTGzbAVz7Dgzh` exists), and the **Ballerz Flow EVM read 12-28** (B2; `trig_01JKAM3DCcPsvCdeqwJX7zYf`).
7. **Candy:** Gold Series auction results (candy.io answers the sandbox 429) and the relaunch watch, both through Chrome (B3, B4).
8. **MFL API read in Chrome** (B5) and the **UFC Dune link** for the Aug–Oct 2025 migrants (B6).
9. **Validate the 11 claude.ai dashboard artifacts** (#114, B8).
10. **Tonight's scheduled Smoke run (about 4:11 AM PT) is the first to require the live concierge levels.** If it is red with "did NOT run", the bearer the job sends was refused by the route: revert `7d864fc6f`'s smoke change, or dispatch the job once by hand to confirm.

## ⏰ Year rollover: Thu Dec 31, 4:00 PM PT (found 7:26 PM, half fixed 7:32 PM)

`sales`, `fmv_snapshots` and `price_snapshots` are partitioned by year in UTC. From 2027-01-01 00:00 UTC every new row lands in the `_2027` partition. Nothing in the docs, inbox or ledger tracked what that breaks. A census of the database and the repo on 12-23 found five kinds of thing tied to 2026 by name.

**Fixed tonight (migration `20261224033256`, ledger 7:33 PM PT), all on partitions holding 0 rows:**

| Gap | Was | Now |
|---|---|---|
| Indexes | 7 indexes scanned today existed on the 2026 partitions only (4 sales, 3 fmv_snapshots) | Built on the 2027 partitions with the same definitions. `sales_2027` 31 indexes, `fmv_snapshots_2027` 10, none invalid |
| Trigger | `trg_topshot_insider_marketplace_buyback` on `sales_2026` only | Same trigger on `sales_2027` |
| Autovacuum | Scale factors set on the 2026 partitions only | Same values on the 2027 partitions |
| Scheduled vacuum | Job 383 vacuums `public.sales_2026` twice a day | Job 1071 `maint-vacuum-sales-2027-partition` does the same for 2027 (runs as postgres, not cron_heavy: a migration cannot create a job for another role) |

`price_snapshots_2027` already matched its 2026 twin (4 indexes each, no triggers).

**NOT fixed: 14 functions and one materialized view name a 2026 partition in their code.** Each was read from the live body with comments stripped. "Calls" is `pg_stat_statements` by function name; 0 can mean the function is only called from inside another function.

| Object | Names | Reached from | What happens from Dec 31, 4:00 PM PT |
|---|---|---|---|
| `populate_price_snapshots_hourly` | `sales_2026`, and `INSERT INTO price_snapshots_2026` | `run_price_snapshots_hourly_job`, `/api/cron/price-snapshots` (919 calls) | The insert targets the 2026 partition directly, so a 2027 bucket violates its bound and the hourly run errors. Price history stops |
| `get_platform_stats` | `sales_2026` (three reads, 24 h windows) | `/api/platform-stats` | 24-hour volume and sales fall to 0 within a day: a zero nothing measured |
| `get_collection_stats` | `sales_2026` (7-day volume, recent sales) | `/api/collection-stats`, `lib/collection-stats/read.ts` (47,076 calls) | 7-day volume decays to 0 over the first week |
| `holdings_summary` | `fmv_snapshots_2026` (per-edition lateral) | `refresh_seeded_wallet_stats`, `build_weekly_digest_for_subscriber`, five repo files; pinned in `supabase/tests` | Wallet totals and the weekly digest keep pricing from the last 2026 snapshot |
| `analytics_pipeline_health` | `sales_2026`, `fmv_snapshots_2026` (24 h windows) | `/api/smoke-test`, `/api/analytics/health`, `analytics_smoke_run` (7,147 calls) | Reports no recent sale and no recent FMV: the smoke test goes red on a healthy platform |
| `analytics_fmv_pipeline_health`, `analytics_fmv_tier_pulse` (pinned), `analytics_fmv_top_movers` | `fmv_snapshots_2026` (24 h to N-day windows) | `/api/analytics/fmv/*`, `analytics_smoke_run` | Admin FMV dashboards empty out |
| `analytics_sets_detail`, `analytics_sets_directory`, `analytics_sets_series_overview` | `fmv_snapshots_2026` (24 h window) | `/api/analytics/sets/*` (11,662 / 125 / 8 calls) | Set analytics lose their FMV column |
| `auto_approve_eligible` | `sales_2026` (has this wallet ever bought or sold) | `/api/early-access/submit` | A wallet whose only trades are in 2027 is not auto-approved |
| `discover_and_seed_active_wallets` | `sales_2026` | no caller found in the repo, pg_cron or another function | Probably dead; confirm before touching |
| `get_edition_page_data` | `fmv_snapshots_2026`, `sales_2026` (no time bound) | no caller found | Probably dead; confirm before touching |
| `mv_topshot_first_mint_trophies` | `sales_2026` (two reads) | `refresh_topshot_first_mint_trophies`, view `topshot_first_mint_trophies` | New first mints sold in 2027 never appear |

**Fix shape.** Read the parent table instead of the partition, and keep the same rows today: a read that already has a rolling window (`sold_at >= now() - interval '24 hours'`) only needs the name changed, because the planner removes the partitions outside the window at run time; a read with no time bound (`get_edition_page_data`, `auto_approve_eligible`) needs `>= '2026-01-01'` added, or it starts returning 2020 to 2025 rows it never returned before. `populate_price_snapshots_hourly` must insert into `price_snapshots`, not a partition. ⚠ The partition names were mostly put there for cost: planning against the parent read 4,868 to 5,608 catalog buffers in tonight's two `EXPLAIN`s, and a per-row lateral against the parent probes every partition (`docs/reference/database.md`, the 08-14 note on empty partitions). So measure each one in buffers before and after; do not ship it as a text replace. Two are pinned (`holdings_summary`, `analytics_fmv_tier_pulse`) and need their `supabase/tests` file re-pinned with the literal DDL.

**Also tied to 2026, no action needed:** the trigger function's label `'sales_2026_trigger'` is a string and nothing reads it; `scripts/flow-backfill.ts` reads `sales_2026` (a manual script); `lib/analytics/window.ts` has a fixed `y2026` window ending 2027-01-01 (a named year, correct as it is; there is no `y2027` yet). No function has a 2027-01-01 or 2026-12-31 upper bound in its code.

**No guard exists for this class.** `sales_2028` will need the same in a year. A catalog check that lists every function or view naming a `_20NN` partition would give the nightly pass an instrument.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 0 nights] Read the account-table revokes** (first row of "What shipped") and run Cowork item 1. They are the one change tonight that touches sign-in-adjacent tables. Everything measurable from here says members are unaffected.
2. **[P2, Claude Code, 0 nights] Other shared-secret routes.** The two cost-basis routes compare their secret with `!==`; `/api/ufc-wallet-scan` POST and `/api/allday-pack-ev` POST are reachable by any signed-in account; six edge functions run without a secret check if their secret is unset (`topshot-stub-resolver`, `ufc-stub-thumbnail-resolver`, `special-serial-delta`, `special-serial-sweep`, `backfill-topshot-subeditions`, `seed-allday-pack-distributions`) and about eleven accept the key in the query string. None is exploitable today that this pass could show; each is an auth surface, so it is queued, not shipped unattended.
3. **[P2, Claude Code, 0 nights] The Analytics tab fails when the database is busy: about five requests a day.** In the 23 hours to 7:23 PM PT, five `/api/market-analytics` requests logged a 30 s statement timeout (8:44, 10:07 and 10:37 PM on 12-22; 5:19 and 7:19 PM on 12-23, the last three minutes after a deploy). They are logged at info level, so they are in no error group. A timeout on the first read answers 500 "Query failed"; a timeout on a later one leaves that panel empty. **Cause, measured 7:22 PM for Top Shot 30 days:** one page load runs ten functions and every one scans the same 116,503 raw `sales` rows. The cheapest (`get_daily_marketplace_volume`, index-only on `idx_sales_2026_summary_cover`) touched 12,397 blocks in 1.8 s with 2,962 read from disk; `get_top_sales` touched 75,003 in 3.1 s, because it fetches every row from the heap to sort 25. Storage here reads at roughly 0.5 to 1.4 ms a block, so a cold or contended load runs past 30 s. **Fix, not started:** an edition-by-day rollup with closed days stored and today read live, the shape that has worked five times here (`docs/reference/database.md`), behind the same ten functions, each proven equal over every collection and period before it replaces the raw read. A cheap first step: `get_top_sales` can read `idx_sales_2026_top_sales_board` (608 kB, sales of $100 and up) whenever that subset fills the limit, falling back to today's query when it does not. Left for an attended session because a wrong rollup changes published numbers without failing anything.
4. **[P3, Claude Code, 0 nights] Pinnacle Market has no variant filter** (the control reads "VARIANT —") and says "EDITIONS" where the unit is pins.
5. **[P3, Claude Code, 0 nights] Candy Market shows "TIER —"** (no Candy entry in the tier registry; needs the API's tier filter and a measured vocabulary) and one row per listing with no serial.
6. **[P3, Claude Code, 0 nights] Search ranking for a star's name.** "LeBron" returns his Panini page and his Top Shot page first, which is right, then eight Panini combination cards ("LeBron James | Luka Doncic", one to four editions each) ahead of Team LeBron and The Anthology set. The order comes from `rpc_search_catalog`'s score; a fix belongs there (rank a multi-name label below single subjects unless the query names more than one).
7. **[P3, Claude Code, 0 nights] A wallet that holds nothing may never leave "not scanned yet" on Sets.** Binder reads the chain live and shows zeros; Sets asks whether RPC ever walked the wallet (a cache row or a `wmc_clean_walks` record) and answers "This wallet hasn't been scanned yet. Open it on the Binder tab to start a scan". The Binder search route does not write that record (its writers are the backfill, `cache-refresh` and the Candy refresh), so for an empty wallet the advice may lead nowhere. Not confirmed end to end: whether a Binder search queues the backfill that would write it was not traced. Wallet ingest is off-limits to an unattended pass.
8. **[P3, Claude Code, 0 nights] `/trades` signed out, the home wallet lookup, Candy team thumbnails.** The sign-in form now says what Trades is (shipped tonight). Still open: the home page lookup took about 80 s for an empty wallet, and Candy team thumbnails stayed pending for 22 s.
9. **[P3, Trevor, 0 nights] Copy calls:** "Buy ↗" on outbound listing links (it leaves the site; RPC sells nothing); the home page says "7 collections" while the footer also links MFL and Ballerz.
10. **[P3, Claude Code, 0 nights] SEO residue:** Panini and Candy pages declare sports-shaped JSON-LD subjects for non-sport cards; long titles and descriptions on some entity pages; Product JSON-LD puts the modelled FMV in `Offer.price` with `InStock`; 70 thin profile pages are indexable; two sitemap reads use `.limit(1000)` with no check that they were not clamped.
11. **[P3, Claude Code, 0 nights] Database-side twin of the new migration guard:** a `check_member_write_surface()` that reads the catalog, so a grant made outside a migration file is seen too. `check_anon_write_surface()` still allowlists `email_subscribers`, now inert.
12. **[P3, Claude Code, 0 nights] Edition page ask and the Sniper disagreed once** on one edition during the sweep; not reproduced.

Backlog read from the roadmaps and known-issues, cloud-shippable when someone picks them up (none started tonight): All Day M2 re-cost; #264; #189; the Top Shot LOW residual test; the Candy STALE multiplier re-test; All Day `edition_offers` bids going stale; `topshot-pack-supply-atlas` failing 26 % of runs; pg_net DNS failures at about 1.4 %; the Pinnacle `render_id` backlog (1,910 and draining by itself); 29 Top Shot identities with no key.

Needs Trevor, unchanged from the roadmaps (listed so one place has them): secret rotation tiers 1–3; verifying the #22 credential purge; `RPC_SENDER_POSTAL_ADDRESS`; Resend two-factor and the idle member; Supabase Support ticket SU-604983; the dune-proxy redeploy from the laptop; #190; the #234 relabel; #66 outreach; the Golazos trading question; the RPCGiveawayPacks audit; Panini ingest latency; Yearbook board scoring; the Ballerz Sneakerz tab; Overview News copy; the Pinnacle ask-cap call; #208 residue; the first sealed multi-collection trade test; All Day Top Owners and the gacha cohorts (both wait on Dune credits, 1-13).
