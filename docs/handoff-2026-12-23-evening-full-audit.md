# Evening full audit — Wed 2026-12-23 5:13 PM PT onward (Claude Code cloud, autonomous)

Trevor, 5:13 PM PT 12-23: "work autonomously for the next 8 hours … audit of the entire platform, include the database, SEO, cybersecurity, cron job and pipeline, Vercel, and every tool we have in use, a full QA of every feature and user onboarding … fix any issues you encounter … look for cowork specific tasks. Connect to the repo."

**GREEN on the platform, WARN on the Sentinel (four arms at the 1:04 AM PT 12-24 sweep, each with an owner below; the fourth, the scheduled-job arm, reads WARN on one All Day job until about 12:27 PM PT 12-24, by design). Ten code pushes and thirteen migrations shipped between 6:14 PM PT 12-23 and 2:30 AM PT 12-24. One security change to account tables is live and worth a read (first row below). One statement-timeout kill since 5:13 PM PT (`refresh_wmc_fmv_changed`, 10:23 PM, 30 s, six minutes after a deploy; the same window on the three nights before had 0, 4 and 0). 0 Vercel runtime errors between 11:30 PM PT and midnight. **Two migrations are HELD, not applied:** the member-write check with the `wallet_links` change (asked for your confirmation at about 10:38 PM PT) and the Sentinel's missed-slot check (asked at 1:06 AM PT 12-24). Neither got an answer; both are in `docs/pending-sql/` with their tests. Until the second is applied the Sentinel cannot see a daily job whose slot passes with no run row, so "Sentinel fully covered" is one approval short. Oldest routed item is not from tonight: `/nba-top-shot/collection` plain-object rejection, 17 nights, in the 12-23 overnight handoff.**

**Extended at 10:42 PM PT** (Trevor: "Plan on working an additional 8 hours on this project. See it fully through completion. Sentinel should be fully covered, no errors in the platform, and all roadmaps finished and QAed"). The pass now runs to about 9:15 AM PT 12-24. What that produced is in "Extended pass" below; roadmap items that need a decision, spend, a wallet or an outside party are listed there by the decision each needs and are not called finished.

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
| **Next year's `sales` and `fmv_snapshots` partitions lacked 7 indexes, one trigger, the autovacuum settings and the scheduled vacuum their 2026 twins have.** Added while both hold 0 rows (they take every new row from Dec 31, 4:00 PM PT) | migration `20261224033256` (7:32 PM PT) | the DROP / RESET / unschedule list in the migration header |
| **Four functions read the parent table instead of the 2026 partition**: the hourly price-history writer, platform stats, collection stats (every Overview page) and the health read behind the smoke test. Each would have gone quiet on Jan 1 with every run green. Shown equal on production before the apply; two database tests hold it | migration `20261224035138` (7:51 PM PT), `supabase/tests/populate_price_snapshots_hourly.sql` (new), `pinnacle_readers_use_the_pin_catalog.sql` | re-apply each function from its previous migration (named in the new file's header) |
| **Seven more functions read the parent table instead of the 2026 partition**: wallet totals (`holdings_summary`) and the six admin FMV and set analytics reads. Shown equal on production before the apply; two database tests re-pinned | migration `20261224043143` (8:31 PM PT), `supabase/tests/holdings_summary.sql`, `supabase/tests/analytics_fmv_tier_pulse.sql` | the REVERT block in the migration file's header |
| New guard: a new migration's function or view body may not name a year's partition | `__tests__/migration-function-bodies-name-no-year-partition.test.ts` | delete the file |
| Pinnacle Market says "PINS", not "EDITIONS" (Candy already said "LISTINGS"); the dead filter label ("VARIANT —", Candy's "TIER —") is hidden where there is nothing to filter by | `[collection]/market/MarketClient.tsx` | `git revert` the 8 PM code commit |
| Search: one typed character now says "Type one more character to search." (the panel stayed closed, which read as broken) | `components/search/GlobalSearch.tsx` | same commit |
| The footer's copyright year is read from the clock, in Pacific time (it was the literal "2026" on every page) | `components/SiteFooter.tsx`, its test | `git revert` the 9 PM code commit |
| **Team pages: "recent sales" was timing out for NFL teams.** The read took each edition's own newest sales (744 rows to show 6 for the Panthers). It now reads the collection's newest 500 sales first and returns when the team's are among them; otherwise it reads as before. Same answer, shown on production for 72 calls before the apply. Five NFL teams: 16,635 pages read → 1,659. **A second change at 9:54 PM covers the teams that one misses** (out-of-season WNBA teams on Top Shot): each edition is asked only when it last sold in the past 60 days, then rows are read for the few editions that sold most recently. Same answer, shown on production for 366 calls. Three WNBA teams: 9,727 pages and 6.5 s → 5,315 and 0.4 s | migrations `20261224053646` (9:36 PM PT) and `20261224055406` (9:54 PM PT), `supabase/tests/get_team_sets.sql`, the `PINS` registration | the REVERT block in each migration file's header; revert the later one first |
| `/edition/<uuid>` answers "moved permanently" (308, read live at 10:20 PM; it answered with a temporary redirect, so search engines kept the old address). `/pinnacle` got the same change, but **it only reaches signed-in visitors**: the access proxy sends a signed-out visitor or a crawler to sign-in before the page runs (queue item 17) | `app/pinnacle/page.tsx`, `app/edition/[id]/page.tsx`, `__tests__/legacy-moves-answer-permanent.test.ts` (new) | `git revert` the 10 PM code commit |
| Sitemap: the player-alias and series reads throw at the 1,000-row clamp instead of publishing a partial list as complete (178 and 28 rows today) | `lib/sitemap-data.ts`, its test | same commit |
| **Analytics tab "top sales" (also `/api/top-sales`) read every sale of the period to show ten.** It now asks a small index of sales of $100 and up first and uses that answer only when it fills the list, which is exact; otherwise it reads as before. Three busy calls: 105,179 pages and 7.8 s → 8,308 and 41 ms. A collection that cannot fill the list pays about 330 more pages from memory. **The first version (10:30 PM) made that second case much dearer (LaLiga, 30 days: 119 pages → 10,266) and was corrected at 10:36 PM**; answers were right throughout. Same answer shown on production for 108 calls (10 differ only in which of several equal-priced sales made the cut). | migrations `20261224063045`, `20261224063600` (applied 10:30 and 10:36 PM); `supabase/tests/get_top_sales.sql` (new), pin registration | the `REVERT` section of the first migration file holds the original body |
| `CLAUDE.md` Vercel line (approved 12-23 11:29 AM PT, item 13 of the Cowork handoff) | `CLAUDE.md` | `git revert` `f9e18f773` |
| **Sentinel coverage.** The nightly arming job sees weekly lanes and new lanes (six unwatched pipelines get a watch at the 2:19 AM PT run); Detector Health counts a timed-out run as red; Pipeline Silence marks a read it could not make; four arms got their own tests | migration `20261224071049`, `app/api/sentinel/route.ts`, six test files | re-apply the `arm_unwatched_pipelines` block of its previous migration; `git revert` the 11:18 PM code commit |
| **Candy set pages: "Recent sales" timed out on the four widest sets (48 times in 7 days).** The read asks an index for the set's keys before it touches the table; same answer, about half the pages | migration `20261224073133` (11:31 PM PT), `supabase/tests/get_set_activity.sql` | re-apply the `get_set_activity` block of `20261214042127` |
| RWA registry lists only the two pages that exist; Sentinel names a slow scheduled job whose latest run failed; FMV Freshness no longer prints "NaNh ago" or an age for a NULL timestamp | `lib/collections.ts`, `components/CollectionSwitcher.tsx`, `app/api/og/collection/route.tsx`, `app/api/sentinel/route.ts`, `lib/sentinel/cron-job-failing.ts`, three test files | `git revert` the 12:19 AM code commit |
| **Search: a star's name no longer lists his combination cards above his team and set.** "LeBron" returns LeBron James, Team LeBron, one combination card, The Anthology set, then his editions. 24 searches compared before the apply: nothing else moved | migration `20261224083454` (12:34 AM PT 12-24), `rpc_search_catalog` | the file's DO block with each pair swapped |
| Placeholder pages say what is true: `/ufc/packs` read "Pack tools coming soon … or the pipeline isn't seeded yet" (UFC has no pack market), and the Fast Break and Road to the Ring shells promised those Top Shot games for other collections. Two backfill routes compare their secret in constant time | `app/(collections)/[collection]/packs/layout.tsx`, `fast-break/page.tsx`, `road-to-the-ring/page.tsx`, two `app/api/cost-basis-*` routes, two test files (1:29 AM PT 12-24, `311a5033d`) | `git revert` the commit "Placeholder pages say what is true…" |
| **Panini band, song and character pages stop describing themselves as sports teams and players** outside the visible page: JSON-LD (`MusicGroup` / `Organization` / `Thing`), meta descriptions ("band", "card subjects", "franchise", "characters") and the two social cards. 312 subject pages and the band / brand pages. Also: a tab a collection lacks (`/ufc/packs`) is titled "isn't available", not with the tab's selling title; the packs shell no longer names the Sniper tab | `lib/seo.ts`, `lib/entity-labels.ts`, `lib/panini/label-set.ts`, the Panini-aware player and team pages, `app/api/og/player`, `app/api/og/team`, `packs/layout.tsx`, five test files (2:30 AM PT 12-24) | `git revert` the commit "Panini band, song and character pages…" |

Ledger: twenty entries from this pass, every one from 5:41 PM PT 12-23 through 2:30 AM PT 12-24 except the 7:19 PM wallets entry (another session's). Checks before each code push: `npm run preflight` exit 0 on the final tree (`tsc`, lint ratchet, related tests, 271 tree-walking guards, the component coverage gate, migration parse). Planted defects were red for each new test.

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
- **Three more pacing slips after that one, also stated plainly.** (1) The partition migration was applied at 7:32 PM while another session's build, created at 7:31 PM, was still running; I had read the deployment list at 7:25 PM and did not re-read it. (2) Two `EXPLAIN ANALYZE` reads on `sales` ran at about 7:38 PM, inside ten minutes of that deploy (0.4 s and 27 ms). (3) At 7:43 PM a first version of an equality check joined 48 hours to `sales` with no overall bound; it ran 70 seconds on two backends before I cancelled it. From then on every heavy read was preceded by a read of the database clock and the deployment list. Statement-timeout kills stayed at 0 through all of it.
- **A pacing slip, stated plainly:** the two `EXPLAIN ANALYZE` reads behind queue item 5 ran at about 7:22 PM, six minutes after this deploy went live, inside the ten-minute rule. The sandbox's clock was read instead of the database's. They took 3.1 s and 1.8 s; statement-timeout kills stayed at 0.

## Verified after the 8:16 PM PT push (`5695d0a6c`)

Deployment `dpl_FCUQAnv311dGwkZ2HcwQaw1gwk4D` went READY at 8:17 PM PT and took the production aliases. Read in a real browser against the live site at 8:21 PM:

- `/disney-pinnacle/market`: the count line reads "50 OF 2,853+ PINS"; the filter row starts at "Sort" (no "VARIANT" label, no dash).
- `/candy-mlb/market`: the filter row starts at "Sort" (no "TIER" label, no dash).
- `/nba-top-shot/market`: unchanged, "Tier" filter present, "50 OF 500+ EDITIONS".
- Search on the home page: one typed character shows "Type one more character to search." and sends 0 search requests; the second character replaces the hint with results and sends 1.
- The 8:12 PM hourly price-history run, the first on the new function body: recorded in "Year rollover" below.
- CI on `5695d0a6c`: 27 checks passed, 3 skipped, 0 failed.

## Verified after the 9:17 PM PT push (`581d7dab1`)

Four commits: the 8:31 PM migration's file, two re-pinned SQL tests and the year-partition guard; the footer year; two docs commits. Nothing was applied to the database by this push. Deployment `dpl_HFWmefLgp85UT6nxSFzRMAJxZ9fi` went READY at 9:18 PM PT and holds the production aliases. Read at 9:19 PM:

- `/about` and `/insights/whales` are served from that deployment, and the footer's copyright line now arrives as "©", a computed year and "RIP PACKS CITY" (three parts; it was one literal string). It still reads 2026, as it should until midnight Pacific on Dec 31.
- Pre-push: `npm run preflight` exit 0 on the final tree (9 steps, including the component coverage gate and 342 database test files); 0 statement-timeout kills since 5:13 PM; no other session had deployed since 8:16 PM.
- CI on `581d7dab1` (read 9:25 PM): 26 checks passed, 3 skipped, 0 failed.

## Verified after the 10:18 PM PT push (`34757e760`)

Two commits: docs (ledger, this file, session log, database reference), then the code commit. The two team-hub migrations were already applied (9:36 and 9:54 PM); this push carried their files, the re-pinned SQL test and its registration, the two redirect pages and the sitemap checks. Deployment `dpl_EGxLQNZZVRgoPJvQsGZXYqpMSEpM` was READY by 10:20 PM PT. Read at 10:20 to 10:22 PM:

- `/edition/0008d881-…` answers **308** to `/nfl-all-day/edition/2835`.
- `/pinnacle` answers **307 to sign-in** for a signed-out request. The page's permanent redirect is behind the access proxy, which does not list `/pinnacle` as public. Nothing got worse (it was sent to sign-in before too), but the SEO gain claimed for it does not exist for a crawler. Queue item 17.
- `/sitemap/0.xml` answers 200 with 226 addresses; `/sitemap/3.xml` answers 200 with 18,537.
- `/teams/nfl/carolina-panthers` renders six recent sales, newest first (5 to 9 hours old); `/teams/wnba/atlanta-dream` renders six (6 minutes to 3 hours old). These are the two paths changed at 9:36 and 9:54 PM.
- `/pricing` still lands on the home page with a temporary redirect, as decided.
- Pre-push: `npm run preflight` exit 0 on the final tree (10:05 PM); 0 statement-timeout kills since 5:13 PM; no other session had deployed since 9:17 PM.
- CI on `34757e760`: 28 checks passed, 3 skipped, 0 failed (read 10:29 PM).
- **One statement-timeout kill, the first of the evening:** `refresh_wmc_fmv_changed` at 10:23 PM, cancelled at 30 s, five minutes after this deploy emptied the page cache. The same window on the three nights before held 0, 4 and 0, so this is under the stop threshold (three above the highest).

## Extended pass (10:42 PM PT 12-23 onward) — written as it goes; the last line says where it stopped

### Sentinel

The 10:04 PM PT sweep read WARN on four arms. Each one, its cause and who owns it:

| Arm | Cause | State |
|---|---|---|
| Pipeline Silence (`run_allday_pull_sales_naming`, 2,017 min) | One scheduler stall at 12:27 PM PT dropped 31 job starts; this job runs once a day in that minute and lost its day | Re-ran by hand at 10:53 PM PT (0 named, 2,801 left unnamed, no error). Queued: move pg_cron job 964 off minute 27 |
| Pipeline Success (`ballerz-evm-read`) | `evm.flowscan.io` has answered 403 since 12-21 | Upstream. The 12-28 scheduled task owns it |
| Pipeline Success (`ufc-aptos-census`) | Geomi monthly credit cap; more spend was declined 12-16 | Returns by itself Dec 31 about 4 PM PT |
| Panini Ingest (rotation tail 211 h against a 120 h yardstick) | The rotation covers 76,261 editions; 13,372 are older than 7 days and the tail is advancing | Trevor's call: keep, shrink or switch off the hot walker (see the queue) |

**11:04 PM PT sweep: three arms, not four.** Pipeline Silence cleared after the 10:53 PM re-run. Left: Panini Ingest (211 to 213 h all evening), Pipeline Success (`ballerz-evm-read`) and Pipeline Success Coverage (`ballerz-evm-read` 0 of 1, `ufc-aptos-census` 0 of 2). All three are true statements about lanes that are failing upstream or waiting on a decision, so WARN is the honest reading until those change.

**1:04 AM PT 12-24 sweep, the first on the 12:19 AM code: four arms, as predicted.** The fourth is "pg_cron Job Failing Every Run", naming `rpc-allday-pull-sales-naming` (1 of 2 runs failed, 12.6 h ago, `job startup timeout`); it clears when the 12:27 PM PT run succeeds. The other three are unchanged (Panini Ingest 211 h; `ballerz-evm-read` on both Pipeline Success arms, with `ufc-aptos-census` on Coverage). 35 checks in 13.4 s; nothing critical; FMV Freshness normal. The 2:04 AM sweep reads the same four (35 checks, none critical).

Shipped for coverage:

- **Unwatched pipelines (11:10 PM PT, migration `20261224071049`).** The nightly arming job could only see a lane with 12 active days in 14. It now also arms a weekly lane from its day gaps and a new lane that runs hourly or faster on every day since it appeared. A read-only dry run names six: `golazos-chain-opens`, `league-drift-detection`, `send-digest`, `weekly-digest`, `topshot-parallel-ratio-cells`, `weekly-topshot-realign`. The 2:19 AM PT run makes the inserts. ✅ **Read 2:20 AM PT 12-24: the 2:19 AM run armed exactly those six** (`golazos-chain-opens` on the new-lane rule; `league-drift-detection`, `send-digest`, `topshot-parallel-ratio-cells`, `weekly-digest`, `weekly-topshot-realign` on the weekly rule), all at `info`. The watch list went 429 → 435 and nothing reads stalled on arrival.
- **Detector Health.** Twelve `timed_out` runs in a row read "All 3 watched detectors green", because only `failure` counted. Fixed, with tests.
- **Pipeline Silence.** A failed read was not counted by the Measurement Blackout arm. Fixed, with tests.
- **A slow scheduled job whose latest run failed (12-24, rides the 12:19 AM push).** On 12-23 the daily `rpc-allday-pull-sales-naming` got `job startup timeout` at 12:27 PM PT; pg_cron never started it, so its own log row was never written, and "pg_cron Job Failing Every Run" read ok because 1 of 2 runs failed. An audit read found it eleven hours later. The arm now also names a job with 4 runs or fewer in 48 h whose latest run failed. **It will WARN on that job until its 12:27 PM PT run on 12-24 succeeds** (the manual re-run did the work but leaves no row in pg_cron's own log). Seven tests; five fail with the class switched off.
- **FMV Freshness (same push).** A read with no rows payload, an unreadable `computed_at` and a NULL `computed_at` each say so; they read "No FMV snapshots found at all", "NaNh ago" and "494875.5h ago". Status was already critical in all three.
- **Four arms had no test file of their own** (Detector Health, Pipeline Success, Pipeline Silence, FMV Freshness). They do now; every new test was shown to fail under a planted defect.

Not covered, and why:

- **A scheduled database job that stops running without any failure row** (unscheduled, switched off, or skipped by pg_cron) is seen only if the job writes its own log row and that lane is watched. **Measured 12:31 AM PT 12-24, and it has not happened in 30 days:** 86 once-a-day jobs, 2,236 job-days, 0 days with no run row. The same read found **7 days where the day's only run failed** (`rpc-allday-pull-sales-naming` 12-23, `rpc-ufc-aptos-supply-daily` 12-21, `rpc-topshot-moment-id-editions` 12-19 and 12-13, `rpc-ccm-step2` 12-13, `maint-vacuum-pack-rips` and `rpc-fmv-clamp-disconnected-ask` 12-07); that is the class the arm above now names, and none of the seven was named at the time. A check for the no-row case would have to read each cron expression (a gap-based one false-alarms on hour-restricted schedules: `rpc-sealed-tcgcsv-ingest` runs five hours a day and read as 15 times late while on time). **Built after that read, and HELD at apply (1:06 AM PT 12-24): see the next bullet and queue 22.**
- **The missed-slot check is built, proven and NOT live.** `check_pgcron_missed_slots()` works out each once-or-twice-a-day job's latest due slot (121 of 397 active jobs) and names a job whose newest run row is older than that slot. It keeps a cursor into the run log so each hourly sweep reads only the new rows (the log has one index; a week of it by time read 36,205 pages for 610 wanted rows, and a first version that re-read 8 days took 3.6 s cold, so it was rebuilt). `apply_migration` held it for the operator's confirmation at 1:06 AM PT and nobody was there; read at 1:11 AM, nothing landed. The migration, its SQL test (fails on each of nineteen planted defects) and a patch with the Sentinel arm, its summariser and 23 tests (nine planted defects) are in `docs/pending-sql/20261224-check-pgcron-missed-slots.*`. The arm was left out of the tree on purpose: wired without the function it would report a query error every hour. Until it is applied, a slot that never starts is still seen only where the job's own log lane is watched.
- About 95 `-heartbeat` companions and three Top Shot sync jobs that log only when they have work stay unwatched (decided 10-10, #79).
- Detector Health is a labelled `ok` when `GITHUB_ACTIONS_READ_TOKEN` is unset or refused. Rotating that token is Trevor's.
- ⚠ **Corrected 11:40 PM PT (an earlier version of this line said two rows would acknowledge two WARNs).** `pipeline_alert_suppression` is read by the Coverage arm only. Neither lane has a row today. Two dated rows would clear Pipeline Success Coverage; Pipeline Success would keep naming `ballerz-evm-read`, because `detect_pipelines_without_success` reads no suppression table and its only off-switch is un-arming the lane. That is by design (the route's comment: check what survives a suppression). The two statements are queue item 18; they are plain data writes, which this session cannot make.

### Errors

Seven days of Vercel error groups (50 returned, 925 events; 261 of them the documented image-gateway race). Most of the last 24 hours sit in three clusters: the 12:00 to 12:49 PM PT database stall, the cold reads after each of tonight's deploys, and two of this session's own production comparisons. The recurring ones outside those clusters:

| Group (7 days) | Count | What it is | Done tonight |
|---|---|---|---|
| Set page "Recent sales" (`get_set_activity`), Candy | 48 | Four sets with 1,000+ editions. The read walked the collection's whole year in the table to find a wide set's sales: 20,319 rows for Palm Garden Inklings, which has none | Fixed 11:31 PM PT (migration `20261224073133`): the read asks an index for the set's keys first. Palm Garden 26,476 → 14,265 pages a call, Tricons 15,687 → 7,629, Bat Cowl 12,082 → 7,462; same answer on 45 before/after comparisons. Top Shot `holo-icon` (5) and the All-Star Icons sets (8) take another path and are not changed |
| Pack page reads (`ev_contributors` 31, `pack_lifecycle` 24, `allday_pack_lifecycle` 24, `pack_contents` 6, nine smaller) | about 100 | Per-pack aggregates over `pack_rips`. Already index-only (`idx_pack_rips_dist_agg_v4`, 100% all-visible). About 1,000 to 1,700 calls a day each; 60% of the pages an All Day read touches come from disk (129 of 213 a call since 08-11) because long-tail packs are crawled once | Nothing. Per-call work is already small (213, 1,258 and 1,382 pages a call for the three reads, means 0.35, 0.48 and 0.32 s since 08-11); a read that misses 5 s is waiting on disk. The lever is a stored per-pack summary, not a plan. Queue item 19 |
| Image optimizer on Pinnacle art (`Cannot find module ... _next/image.js`) | 20 | Known since 10-19 (inbox `2026-10-22T0313Z`); the optimizer gives up on the art route at 7 s. Last seen 12-21 | Nothing; read and left |
| Image gateway race ("another gateway answered first") | 261 | Documented benign race; the route's own comment says not to ship another fix without a reproduction | Nothing |
| `/sealed` board read past its 10 s bound | 8 in 24 h at 9 PM; one more at 12:25 AM PT 12-24, four minutes after the 12:19 AM deploy | A background refresh; the visitor is served the stored copy (settled as log noise in inbox `2026-12-23T1636Z`). Read 12:28 AM: `get_sealed_board_view` 1,722 calls, mean 398 ms, worst 27.4 s, 7,839 pages a call, 153 of them from disk. The tail is disk wait, as on the pack pages | Nothing: the function was changed 12-22 9:19 PM PT by another session, inside the window this pass does not edit. A stored nightly copy is the lever if the log line matters |
| "schema cache. Retrying." | 16 | The 10 to 20 s after each migration apply. Eleven applies tonight | Batched where possible |


**`atlas-pack-market` (the per-minute pack-market read that started 12-22 7 PM PT) reports failed pages on about one run in nine:** 162 of 1,430 runs in the 24 hours to 2:07 AM PT 12-24 ended `ok = false` with "N page(s) failed", the last at 12:28 AM, with 99 clean runs since. Each run reads again the next minute and the lane reports the miss instead of hiding it, so nothing is stale; it is upstream page failures, not our write. Not changed (ingest logic). If the rate holds it is worth a retry inside the run, or a yardstick on the Sentinel so a real outage stands out from the background.

**After the 12:19 AM PT push (`a95101fdf`, live 12:20:58 AM, CI 27 passed and 3 skipped):** 0 Vercel runtime errors between 11:30 PM and the deploy; in the ten minutes after it, the one `/sealed` line in the table above and nothing else. Statement-timeout kills since 5:13 PM PT: still 1.

**After the 1:29 AM PT push (`311a5033d`, live 1:30 AM, CI 27 passed and 3 skipped):** `/ufc/packs` in a browser reads "NO PACK TOOLS FOR UFC STRIKE" with no "coming soon". The Fast Break and Road to the Ring shells sit behind sign-in for other collections, so those two were checked by their tests, not on the live page. 0 Vercel runtime errors in the ten minutes after the deploy. Client-side error beacon: 0 in 48 hours (16 in 30 days, last 12-19). Statement-timeout kills since 5:13 PM PT: still 1.

**After the 2:31 AM PT push (`e5c3b0e55`, deploy READY 2:33 AM):** read in a browser at 2:34 AM. `/panini-blockchain/team/the-rolling-stones`: `MusicGroup`, "The Rolling Stones band on Panini Blockchain. 177 card subjects. 1,235 editions. … Card grid and band breakdown." (at 2:08 AM, before the push: `SportsTeam`, "team … 177 players … Roster grid and team breakdown"). `/panini-blockchain/team/moonbirds`: `Organization`, "franchise … 25 characters". `/panini-blockchain/player/paint-it-black`: `Thing`, no noun. `/panini-blockchain/player/kapow`: "(Character)". `/ufc/packs`: titled "Packs isn't available for UFC Strike". Control, `/nba-top-shot/player/damian-lillard`: unchanged (`Person`, `SportsTeam` Portland Trail Blazers, "(Player) … Team: …"). ⚠ **One claim in the first write-up of this push was wrong and is corrected in the ledger:** the subject pages never published a `SportsTeam` affiliation or a "Team: The Rolling Stones" sentence. `get_player_detail` returns no team for a music or entertainment subject (8 of 8 read), so that branch had nothing to print. What those 312 pages did publish was `Person` for a song, the noun "(Player)" and a card reading "· PLAYER"; the band and brand pages published `SportsTeam`, "team … players … Roster grid" (read live 2:08 AM, before the push) and "· TEAM". The first version of this text inferred the page from the `editions` table instead of reading a page. **Judgement call to review:** Mick Jagger and the three other band members are now a `Thing` like the songs, because the registry cannot separate them; before, every one of the 177 was a `Person`.

### Roadmaps

Every collection and feature roadmap was read for open work (inventory at 5:15 PM PT, re-read where a line was acted on). "Finished" is not a claim this pass can make for most of them: what is left is either Trevor's decision, pricing or ingest logic that is not shipped unattended, or a read that needs Chrome. What was closed, corrected or measured:

| Roadmap | Tonight | Left, and whose |
|---|---|---|
| `rwa-vaulted` | The registry promised a Sniper tab and a Vault tab with no page behind either; it now lists the two pages that exist, with a test that every registry page has a route | Nothing new |
| `candy-mlb` | Set-page "Recent sales" fixed for the four widest sets; dead TIER label hidden | STALE multiplier re-test (pricing analysis); Gold Series auction results and the relaunch watch (Chrome) |
| `panini` | Player page "Most recent" fixed; year-rollover functions moved; band, song and character pages no longer publish sports words in JSON-LD, descriptions or social cards | Hot walker (queue 21) and ingest latency: Trevor |
| `nba-top-shot` | Sales backtest read 11:39 PM PT, 7 days: published 15.0 % median error against 13.0 % for the plain last-three median (n 25,349); HIGH ratio 0.900 against 0.947, unchanged, trigger not met | #189, #264, the LOW residual test: Claude Code, attended. Yearbook scoring: Trevor |
| `nfl-all-day` | Backtest: published 21.4 % against 24.7 % (n 2,509); MEDIUM 20.0 % against 25.0 %. Published is ahead; both ratios sit near 0.85, so the market is falling under both estimators | M2 re-cost (pricing analysis); stale bids; Top Owners waits on Dune |
| `disney-pinnacle` | Held pins with no `render_id`: 1,910 and draining; dead VARIANT label hidden | Variant filter (queue 6); `_askcap`: Trevor |
| `ufc-strike` | Nothing | Aptos census returns Dec 31; Dune link (Cowork) |
| `laliga-golazos` | `golazos-chain-opens` was armed by the new rule at 2:19 AM PT 12-24 (13,908 runs, all ok, since 12-21) | Is it still trading, and where: Trevor |
| `ballerz`, `mfl` | Nothing | 12-27 Search Console read, 12-28 Flow EVM read, MFL API read: scheduled or Chrome |
| `pack-ev` | ⚠ The roadmap said the Top Shot supply feed fails 26 % of runs. Measured: 30 runs not ok of about 41,000 in 30 days, none since 12-18. Line corrected | Pack pages' stored summary (queue 19); giveaway contract: Trevor |
| `insights-and-seo` | ⚠ "11-11 rookie class rebuild" still read as open; it shipped 10-22 (49 rookies, 294 editions on the 2026 tab today). Line corrected | Set Completers for 2026; SEO residue (queue 12); Yearbook: Trevor |
| `wallet-and-portfolio` | Daily prune backlog 277 wallets (358, 317, 299 before): draining. No `wallet-intel`, `get_wallet_tc_report`, plain-object or Candy Market error group in 24 h | Sets "not scanned yet" (queue 9); the share-card funnel read; the seeder `never_queued` watch (not read tonight) |
| `fmv-pricing`, `sniper-and-deals` | Read only | LOW residual, #208 residue, #234 relabel: pricing, and two are Trevor's |
| `trading`, `concierge-and-alerts`, `gacha-and-vaulted-cards`, `pre-2024-history-backfill`, `pulls-feed`, `information-architecture` | Read only. Trading's picker hint was already shipped 11-04 | Sealed multi-collection live test, 29 unkeyed identities (data writes), dune-proxy redeploy, #190, the two navigation forks: Trevor |

**Demand read, the two PT weeks since the 12-06 block** (`scripts/demand-read.sql` unchanged, read 1:45 AM PT 12-24; full table in `docs/reference/roadmap-status.md`): external signed-in members 12 → 28 → 24, signups 3 → 9 → 5, engaged browsers 78 → 174 → 114. Google visits fell to 0 to 2 a day from 12-14 through 12-18 and came back to 7 to 18 a day from 12-19; cause not established, and the Search Console read owed since 10-28 is what would say.

Also read 11:39 PM PT: pg_net answered 13,936 requests in 6 hours with 0 failed (the 12-17 filing measured about 1.4 % dying in DNS).

## Health (5:20 → 6:56 PM PT 12-23)

| check | result |
|---|---|
| statement-timeout kills in `pipeline_runs` since 5:13 PM | 0 at 6:56 PM; **1 by 11 PM** (`refresh_wmc_fmv_changed`, 10:23 PM, 30 s). Same window to 11 PM on the three nights before: 0, 4, 0 |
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

Found and left, each queued below with its reason: items 5 to 14.

**Phone-width sample, 8:04 to 8:10 PM PT** (`scripts/qa/mobile-sweep.mjs`, a real 390 x 844 phone viewport, two pages at a time, 46 signed-out pages: home, help, sign-in and sign-up, sealed, eight insights boards, every collection's Overview, the tabs of Top Shot and All Day, Market and Binder samples on the others, four entity pages and three deliberate 404s).

| Measured | Result |
|---|---|
| Page wider than the screen | 0 of 46 |
| Error copy on the page | 0 |
| Broken images (our own) | 0. The sandbox cannot reach the leagues' image hosts, so their images were not judged |
| "undefined", "unknown" or a stuck "scanning" state | 0 |
| The three 404 probes | each rendered the 404 page with a heading |
| Controls cut off by the screen edge | flagged on 2 pages (`/sealed`, `/nfl-all-day/packs`); both are long product names shortened with an ellipsis, by design |
| Failed requests | 1: `/api/public/pinnacle-image/GEN-20CG-ALIN-S0` answered 404 on the Xenomorph character page. It is a one-of-one Genesis pin; the catalogue row exists and the upstream has no image for it |
| Tap targets under 44 px | common on every page (filter chips at 27 to 32 px tall, text links). Not new and not changed tonight |

**Second phone-width sample, 8:48 to 8:50 PM PT** (same instrument, 30 more signed-out pages: about, privacy, terms, leagues, teams, blog, the Market and Sniper hubs, early access, ten more insights boards, and ten signed-in-only addresses to see what a visitor gets).

| Measured | Result |
|---|---|
| Page wider than the screen | 0 of 30 |
| Error copy, "undefined", "unknown", a stuck "scanning" state | 0 |
| Broken images (our own) | 0 |
| Signed-in-only addresses (`/dashboard`, `/alerts`, `/my-teams`, `/trades`, `/rewards`, `/cards`, `/special-serial-owners`) | each shows the sign-in page with its heading, no blank page |
| `/pricing` | lands on the home page, as decided |
| Console errors | on 3 boards, every one of them the sandbox refusing a league image host; none from the site |
| Load time | not measured: the instrument waits a fixed 8 s on each page (20 s on `/market` and `/sniper`) before it reads the layout |

Still for Cowork (item 2 below): the same pass signed in, and the tabs these two samples did not open.

**Desktop-width sample, 12:51 to 1:04 AM PT 12-24** (same instrument at 1280 px, 106 signed-out pages: the 46 and the two 30-page lists above, two at a time, started 31 minutes after the 12:19 AM deploy). 0 pages wider than the screen, 0 with error copy, 0 with a broken image the site served, 0 clipped controls. Three 404s, all deliberate (a made-up page, edition and player). Console errors on 48 pages, 1,206 of 1,210 of them this sandbox refusing the leagues' image hosts; the other 4 are the three 404s and one Pinnacle pin with no art upstream (`GEN-20CG-ALIN-S0` on the Xenomorph character page, which shows the placeholder). What it did turn up, fixed in the 12-24 push below: `/ufc/packs` said "Pack tools coming soon … either doesn't sell packs today or the pipeline isn't seeded yet" (the roadmap rules packs out for UFC: there is no Aptos pack market), and the Fast Break and Road to the Ring shells promised those Top Shot games "coming soon for other collections". All three now say what is true; a test walks the shared collection pages for the phrases.

**Entity-page sample, 2:01 to 2:07 AM PT 12-24** (a browser at 1280 px, 94 signed-out pages picked from the links on 26 hub pages: editions, players, teams, sets, series, characters, properties and Pinnacle pins across all seven collections; two at a time, started 31 minutes after the 1:29 AM deploy). All 94 answered 200. 0 wider than the screen, 0 console or page errors the site caused, 0 with error copy (seven matches were opened and are names: "Provenance", "Fernando", "Hernandez"), exactly one `h1` on every page, a canonical on every page. **What it did find is length, and it is queued, not changed:** 45 of the 94 titles run past 70 characters (editions 81 to 129, sets up to 126; the tail "· Value, Floor & Sales | NBA Top Shot | Rip Packs City" is 50 of them) and edition descriptions run 190 to 377. Shortening titles on a few hundred thousand pages would move the number the owed Search Console read is meant to measure, so it waits for that read (#66).

**Third phone-width sample, 9:49 to 9:52 PM PT** (same instrument, 30 more signed-out pages: eight more insights boards and 22 collection tabs across all seven collections: Binder, Sets, Packs, Sniper, Badges, Challenges, Analytics, Hot Floors, Market, Road to the Ring). 0 of 30 wider than the screen, 0 error copy, 0 "undefined", every page answered 200. Seven "$0" matches were opened and are labels or true zeros (a "Show $0 / reward packs" filter, a column heading, a bid equal to the floor). One long pack title on Pinnacle Packs is cut with an ellipsis at the card's edge, as designed. Images from league hosts did not load because the sandbox refuses those hosts.

## Tools

| tool | read | result |
|---|---|---|
| GitHub | push test, Dependabot | push to `main` works; 0 open Dependabot alerts |
| Vercel | deployments, runtime errors and logs | healthy; see Health |
| Supabase | advisors, cron, pipelines, grants | healthy; see Health |
| Resend | domain, usage, delivery, security checks | domain verified; 605 of 605 delivered; 989 of 3,000 monthly; 3 security checks failing, all about two-factor sign-in (Trevor's, carried) |
| Dune | usage | 3,999.999 of 4,000 credits used; paused until the 1-13 reset |
| Cloudflare | workers | 18 workers listed, none erroring |
| Scheduled tasks | `list_triggers` | five standalone tasks pending, none bound to this session; this pass created one, the Dec 31 rollover check (see "Scheduled") |
| GitHub Actions | every run since midnight PT (157 runs across 34 workflows), read 8:37 PM | 3 failures, all before this pass: one CI run at 8:40 AM (the 45 since are green), one manual Candy wallet auto-review at 11:51 AM (the two after it passed), and the UFC Aptos ingest at 11:40 AM. That last one has failed every run since 12-16 on the known Geomi credit cap (its census step reads 178 of 591 editions and refuses to write a partial census, as designed); free credit returns Dec 31 |

Could not be read from this session: Vercel firewall and its vulnerability list (403 / 404 to the connector), GitHub secret scanning (403) and code scanning (no analysis configured), the cron-job.org console, and the apex-to-www redirect (the bare domain is not on the sandbox's allowed hosts).

## Read and left alone

- **Twelve other tables a member can write directly** were reviewed one by one and left: each is a member's own row behind a row-level policy that names them (saved wallets, watchlists, alert rules, follows and the like). A catalog query later counted thirteen; the thirteenth, `wallet_links`, has no rows and no reader, and closing it is queue item 13. (An earlier draft of this line said seventeen; that count was wrong.)
- **Two temporary redirects kept on purpose:** `/pricing` (no paid tier is shown anywhere, so the address must not be remembered as moved) and the per-collection `/badges` redirect. `/edition/<uuid>` was made permanent at the 10:18 PM push (308 read live). `/pinnacle` was changed the same way, but a signed-out visitor never reaches that page (queue item 17).
- **Fast Break in the sitemap and its own share card:** a launch decision, not a fix.
- **`/trades/block` and `/trades/compare`** are indexable and not in the sitemap. Whether they should be found by search is a product call.
- **The trophy thumbnail read-side sanitize:** not done on purpose; the write side is now closed by the revoke.
- **Other reads shaped like the Panini one** (a long key list, ordered by a different column, with a limit): a scan found 22. The five on the largest tables were opened: Candy and Panini ask floors read 25 keys at a time, the Pinnacle special-serial read has two keys, the FMV sample is pinned to one collection and index-ordered, and the FMV backfill route chunks its keys. The wallet-cache ones are keyed on the wallet first. None reproduces the failure; no change. The other dozen are on small tables and were not opened.

## Cowork-specific tasks (need Trevor's Chrome, a signed-in dashboard or a connector)

1. **Walk the product as a brand-new member, signed in (B7).** Welcome tour start to finish, then `/dashboard?tour=1` to replay it, and click the dimmed page on the first step (nothing should happen). Then, because of tonight's revokes: edit the profile and bio, pin a trophy, verify a wallet, subscribe and unsubscribe to email. Each should work exactly as before. If one fails with a permission error, the revert is in the migration header and the ledger.
2. **Finish the QA sweep the checkpoint cut short:** the 390 px phone pass signed in and on the tabs the 46-page sample in "QA" did not open, a Candy (Solana) wallet lookup on Binder, and the desktop tabs not opened. Use the `rpc-surface-qa` skill.
3. **Vercel → Firewall:** which rule issued the Security Checkpoint 403s to the audit from 5:25 PM, and whether a real visitor behind a shared address could meet it.
4. **cron-job.org console:** confirm the header form the "stale FMV monitor" entry sends. The route matches it with `.includes`, which is looser than the shared helper, and tightening it blind could lock the job out. Follow `rpc-cron-ops` (no broad page read; the bearer is on the COMMON tab).
5. **GitHub → Security:** the secret-scanning page (the API refused this session).
6. **Ballerz Search Console read, 12-27 1:20 PM PT** (B1; task `trig_0131PCJqH99WTGzbAVz7Dgzh` exists), and the **Ballerz Flow EVM read 12-28** (B2; `trig_01JKAM3DCcPsvCdeqwJX7zYf`).
7. **Candy:** Gold Series auction results (candy.io answers the sandbox 429) and the relaunch watch, both through Chrome (B3, B4).
8. **MFL API read in Chrome** (B5) and the **UFC Dune link** for the Aug–Oct 2025 migrants (B6).
9. **Validate the 11 claude.ai dashboard artifacts** (#114, B8).
10. **Tonight's scheduled Smoke run (about 4:11 AM PT) is the first to require the live concierge levels.** If it is red with "did NOT run", the bearer the job sends was refused by the route: revert `7d864fc6f`'s smoke change, or dispatch the job once by hand to confirm.

## ⏰ Year rollover: Thu Dec 31, 4:00 PM PT (found 7:26 PM; partitions fixed 7:32 PM; eleven functions fixed 7:51 and 8:31 PM; four objects left)

`sales`, `fmv_snapshots` and `price_snapshots` are partitioned by year in UTC. From 2027-01-01 00:00 UTC every new row lands in the `_2027` partition. Nothing in the docs, inbox or ledger tracked what that breaks. A census of the database and the repo on 12-23 found five kinds of thing tied to 2026 by name. Nothing fails loudly at the rollover: each of them goes quiet.

**Fixed tonight, part 1 (migration `20261224033256`, ledger 7:33 PM PT), all on partitions holding 0 rows:**

| Gap | Was | Now |
|---|---|---|
| Indexes | 7 indexes scanned today existed on the 2026 partitions only (4 sales, 3 fmv_snapshots) | Built on the 2027 partitions with the same definitions. `sales_2027` 31 indexes, `fmv_snapshots_2027` 10, none invalid |
| Trigger | `trg_topshot_insider_marketplace_buyback` on `sales_2026` only | Same trigger on `sales_2027` |
| Autovacuum | Scale factors set on the 2026 partitions only | Same values on the 2027 partitions |
| Scheduled vacuum | Job 383 vacuums `public.sales_2026` twice a day | Job 1071 `maint-vacuum-sales-2027-partition` does the same for 2027 (runs as postgres, not cron_heavy: a migration cannot create a job for another role) |

`price_snapshots_2027` already matched its 2026 twin (4 indexes each, no triggers).

**Fixed tonight, part 2 (migration `20261224035138`, ledger 7:51 PM PT): four functions read the parent table instead of the 2026 partition.**

| Function | Reached from | What it would have done from Dec 31, 4:00 PM PT |
|---|---|---|
| `populate_price_snapshots_hourly` | pg_cron `rpc-price-snapshots-hourly` (:12 every hour), `/api/cron/price-snapshots` | Found no sales, wrote no hourly bucket and reported "nothing missing". Price history stops with a green run |
| `get_platform_stats` | `/api/platform-stats` | 24-hour volume and sales count fall to 0 within a day |
| `get_collection_stats` | every collection Overview page, `/api/collection-stats` (47,086 calls since 08-11) | 7-day volume and the day's top sales decay to 0 over the first week |
| `analytics_pipeline_health` | `/api/smoke-test`, `/api/analytics/health` | "No sale, no FMV in 24 hours": the smoke test goes red on a healthy platform |

How each was shown to be the same today, before the apply: one statement over production compared old and new reads on one snapshot. Platform 24-hour sum and count equal; per-collection 24-hour and 7-day figures 0 rows differing across 9 collections; the day's 3,479 sales the same set; newest sale and newest FMV equal; the 48-hour window's 5,814 edition-hour buckets and 48 stored hours 0 differing. Cost on the parent: newest-sale and newest-FMV legs 14 buffers together; the missing-hours probe 1,318; one hour's bucket read 134.

How it was applied: as an in-place edit that refused unless each live body's md5 was the one read, swapped only the fragments that differ, and refused again unless the result's md5 was the body tested locally. Read back after: all four md5s match, volatility, SECURITY DEFINER, settings and grants unchanged, no year partition named in code. Two database tests now hold it: `supabase/tests/populate_price_snapshots_hourly.sql` (new; buckets land on both sides of a partition boundary, three planted defects caught) and section 8 of `supabase/tests/pinnacle_readers_use_the_pin_catalog.sql` (24-hour figures across a boundary, one planted defect caught).

**Seen: the first hourly price-history run on the new body, 8:12 PM PT.** ok, 223 rows written, 1 hour missing before and 0 after, 6.8 s (the three runs before it: 6.1, 5.8 and 6.6 s). Checked against the sales themselves: the 7 PM hour holds 221 stored rows for 221 editions with a priced sale, and $2,895.31 of volume on both sides.

**Fixed tonight, part 3 (migration `20261224043143`, applied 8:31 PM PT): seven more functions read the parent `fmv_snapshots`.**

| Function | Reached from | What it would have done from Dec 31, 4:00 PM PT |
|---|---|---|
| `holdings_summary` | wallet totals behind the weekly digest and share surfaces, five repo files | Every held edition priced from its last 2026 snapshot, more stale each day, for good |
| `analytics_fmv_pipeline_health`, `analytics_fmv_tier_pulse`, `analytics_fmv_top_movers` | `/api/analytics/fmv/*`, `analytics_smoke_run` | Admin FMV dashboards empty a day or two in; the movers board empty for any window reaching back across New Year |
| `analytics_sets_detail`, `analytics_sets_directory`, `analytics_sets_series_overview` | `/api/analytics/sets/*` | Every set unpriced a day in |

The six analytics functions already had a rolling time bound, so only the table name changed. `holdings_summary` was the hard one: its per-edition lookup has no age limit on purpose (an edition is priced from its latest snapshot however old). It keeps that meaning. It gained two bounds that change no row, `computed_at >= '2026-01-01'` (the partition before that date holds 0 rows) and `computed_at <= now()` (0 future-dated rows), which let the planner skip partitions that cannot hold a row. The earlier note here called this a pricing decision; it is not one, because neither bound removes a snapshot that exists.

Measured on production before the apply: the 24-hour latest-per-edition read cost 22,801 buffers by partition name and 22,801 through the parent, same rows; the movers' 7-to-8-days-back window returned 29,762 editions both ways in one statement; `holdings_summary`'s lookup on a 5,974-moment wallet cost 23,896 buffers the old way and 23,897 the new way, 5,974 editions priced both ways, 0 differing. After the apply each function was called once and returned real rows (tier pulse 39 rows over 18,516 editions, series overview 28, directory 50, movers 10); `holdings_summary` on a seeded wallet of several thousand moments returned a total within 0.6 % of that wallet's stored figure in 2.1 s.

Applied the same way as part 2 (an edit that refuses unless each live body is the one read and the result is the one tested; rehearsed locally with two planted one-character mistakes, both refused). Read back: seven md5s match, grants and settings unchanged, no year named. Tests: `supabase/tests/holdings_summary.sql` section 7 (an edition whose only snapshot sits in the earlier partition is still priced; three planted defects caught) and `supabase/tests/analytics_fmv_tier_pulse.sql` claim 5 (two planted defects caught).

**A guard now exists for new code:** `__tests__/migration-function-bodies-name-no-year-partition.test.ts` fails any new migration whose function or view body names a year's partition (comments and index/vacuum DDL about one partition are allowed; a deliberate use takes a named marker line). Proven with a planted migration file. It reads the repo, not the database: the catalog census in `docs/reference/database.md` is still the instrument for what is live.

**NOT fixed: three functions and one materialized view still name a 2026 partition in their code.** (The census also lists four functions where the name appears only in a comment or a text label: `detect_new_edition_early_buyers`, `fmv_backfill_candidates`, `refresh_topshot_trade_in_bid_values`, `tg_capture_topshot_insider_marketplace_buyback`. Those need nothing.)

| Object | Names | Reached from | What happens from Dec 31, 4:00 PM PT | Why it was left |
|---|---|---|---|---|
| `auto_approve_eligible` | `sales_2026` (has this wallet ever bought or sold; no time bound) | `/api/early-access/submit` | A wallet whose only trades are in 2027 is not auto-approved and waits for manual review | Reading the parent also counts trades before 2026, which changes who is approved. That is an access decision |
| `discover_and_seed_active_wallets` | `sales_2026` | no caller in the repo, pg_cron, another function or the statement log | Nothing, if it is dead | Confirm dead, then drop (a drop needs Trevor) |
| `get_edition_page_data` | `fmv_snapshots_2026`, `sales_2026` (no time bound) | no caller found | Nothing, if it is dead | Same |
| `mv_topshot_first_mint_trophies` | `sales_2026` (90- and 180-day windows) | `refresh_topshot_first_mint_trophies`, view `topshot_first_mint_trophies` (587 rows) | Degrades through Q1 as the windows slide into 2027: new first mints sold in 2027 never appear | A materialized view cannot be edited in place; it needs DROP + CREATE with its dependent view, in an attended session |

**One thing to watch at the boundary.** `fmv_snapshots_2027` and `sales_2027` are empty and have never been analyzed. With no statistics the planner can pick the wrong index for a per-edition lookup in the new partition (seen in a plan tonight: the newest-first index with a filter on the edition, instead of the edition index). Autoanalyze fires after about 50 rows, which is minutes on Dec 31, so the exposure is short. The Dec 31 check below looks at it and runs `ANALYZE` if needed.

**Also tied to 2026, fixed in the 9 PM push:** the footer on every page said "© 2026" as a literal. It now reads the year from the clock in Pacific time (`footerCopyrightYear()` in `components/SiteFooter.tsx`; a test fails on a literal year).

**The other two partitioned tables cannot fail at the boundary** (read 8:46 PM): `marketplace_offers` has monthly partitions through December 2026 plus a DEFAULT partition, and has never held a row; `evm_nft_transfers` has monthly partitions through August 2026 plus a DEFAULT partition that takes everything else. Neither needs a 2027 partition for inserts to keep working.

**Also tied to 2026, no action needed:** the trigger function's label `'sales_2026_trigger'` is a string and nothing reads it; `scripts/flow-backfill.ts` reads `sales_2026` (a manual script); `lib/analytics/window.ts` has a fixed `y2026` window ending 2027-01-01 (a named year, correct as it is; there is no `y2027` yet). No function has a 2027-01-01 or 2026-12-31 upper bound in its code.

`sales_2028` and its siblings will need the same partition work in a year (indexes, the trigger, autovacuum settings, a vacuum job): the census query and the checklist are in `docs/reference/database.md` under "Year rollover".

## Scheduled

| When | Task | What it does |
|---|---|---|
| Thu Dec 31, 4:40 PM PT (once) | "RPC year rollover check (Dec 31 evening)", `trig_01GW9H393E7r1pqZ8iNSQqhP`, a standalone fresh session | Confirms rows are landing in the 2027 partitions, the partitions were analyzed (runs `ANALYZE` if not), the hourly price-history writer, platform stats, collection stats and wallet totals read correctly across the boundary, and that no new code names a year. Read-only apart from `ANALYZE` and a docs commit. **Needs connectors and the repository added on its page first (queue item 2).** |

## Queued for Trevor / Claude Code

1. **[P2, Trevor then Claude Code, 0 nights, soft deadline Thu Dec 31 4:00 PM PT] Three functions and one materialized view still read a 2026 partition by name.** Eleven of the fourteen functions were moved tonight; nothing a visitor or a scheduled job reads is left. What remains needs a decision each: `auto_approve_eligible` (should a wallet's pre-2026 trades count toward early-access auto-approval? today only 2026 trades do, and from Jan 1 a wallet that trades only in 2027 is not auto-approved); `discover_and_seed_active_wallets` and `get_edition_page_data` (no caller found anywhere; drop them?); `mv_topshot_first_mint_trophies` (needs a DROP + CREATE; degrades through Q1, not on the day). Table and reasons: "Year rollover" above.
2. **[P2, Trevor, 0 nights, before Dec 31] Add connectors and the repository to the Dec 31 check.** The scheduled task "RPC year rollover check (Dec 31 evening)" (`trig_01GW9H393E7r1pqZ8iNSQqhP`, Thu Dec 31 4:40 PM PT) was created without connectors or a repository, as tasks created from a cloud session are. On its page (claude.ai/code/routines/trig_01GW9H393E7r1pqZ8iNSQqhP) add Supabase, Vercel and the `rip-packs-city` repository, or it will open, report that it cannot read the database, and stop.
3. **[P2, Trevor, 0 nights] Read the account-table revokes** (first row of "What shipped") and run Cowork item 1. They are the one change tonight that touches sign-in-adjacent tables. Everything measurable from here says members are unaffected.
4. **[P2, Claude Code, 0 nights] Other shared-secret routes.** ✅ The two cost-basis routes now compare their secret in constant time (shipped 1:29 AM PT 12-24, and a guard bans a hand-rolled `Bearer` compare under `app/`). Still open: `/api/ufc-wallet-scan` POST and `/api/allday-pack-ev` POST are reachable by any signed-in account; six edge functions run without a secret check if their secret is unset (`topshot-stub-resolver`, `ufc-stub-thumbnail-resolver`, `special-serial-delta`, `special-serial-sweep`, `backfill-topshot-subeditions`, `seed-allday-pack-distributions`) and about eleven accept the key in the query string. None is exploitable today that this pass could show; each is an auth surface, so it is queued, not shipped unattended.
5. **[P2, Claude Code, 0 nights] The Analytics tab fails when the database is busy: about five requests a day.** In the 23 hours to 7:23 PM PT, five `/api/market-analytics` requests logged a 30 s statement timeout (8:44, 10:07 and 10:37 PM on 12-22; 5:19 and 7:19 PM on 12-23, the last three minutes after a deploy). They are logged at info level, so they are in no error group. A timeout on the first read answers 500 "Query failed"; a timeout on a later one leaves that panel empty. **Cause, measured 7:22 PM for Top Shot 30 days:** one page load runs ten functions and every one scans the same 116,503 raw `sales` rows. The cheapest (`get_daily_marketplace_volume`, index-only on `idx_sales_2026_summary_cover`) touched 12,397 blocks in 1.8 s with 2,962 read from disk; `get_top_sales` touched 75,003 in 3.1 s, because it fetches every row from the heap to sort 25. Storage here reads at roughly 0.5 to 1.4 ms a block, so a cold or contended load runs past 30 s. **Fix, not started:** an edition-by-day rollup with closed days stored and today read live, the shape that has worked five times here (`docs/reference/database.md`), behind the same ten functions, each proven equal over every collection and period before it replaces the raw read. Left for an attended session because a wrong rollup changes published numbers without failing anything. **The cheap first step shipped at 10:30 and 10:36 PM:** `get_top_sales`, the heaviest of the ten, reads the $100-and-up index first (three busy calls 105,179 pages → 8,308; ledger 10:36 PM). **Nine functions remain** and each still scans the period's raw sales, so the timeouts can still happen; expect fewer, not none. Two things learned doing it: (a) a comparison that runs the ORIGINAL function across every collection is itself a heavy read (the 90-day one timed out at 58 s, and two sealed-set pages hit their 10 s bound in the same minute as the first run), so compare one period at a time; (b) measure BOTH paths of a two-path function before applying. The first version was only measured on the path that fills the limit.
6. **[P3, Claude Code, 0 nights] Pinnacle Market has no variant filter.** Shipped tonight: the dead "VARIANT —" label is hidden and the count says "PINS". Still open: an actual variant filter (the API takes none today).
7. **[P3, Claude Code, 0 nights] Candy Market has no tier filter** and shows one row per listing with no serial. Shipped tonight: the dead "TIER —" label is hidden. Still open: a Candy entry in the tier registry (needs the API's tier filter and a measured vocabulary) and the serial on each row.
8. ~~**[P3, Claude Code, 0 nights] Search ranking for a star's name.**~~ **Closed 12:34 AM PT 12-24** (migration `20261224083454`, `rpc_search_catalog`). "LeBron" now returns LeBron James, Team LeBron, one combination card, The Anthology: LeBron James, then his Top Shot editions; before, eight combination cards sat above the team and the set. Compared on 24 searches before the apply: no other result changed score or dropped out. A judgement call on ordering: say so if combination cards should sit higher. Same file: one player in two collections ("Dell Curry") no longer swaps order between calls.
9. **[P3, Claude Code, 0 nights] A wallet that holds nothing never leaves "not scanned yet" on Sets.** Binder reads the chain live and shows zeros; Sets asks whether RPC ever walked the wallet (a cache row or a `wmc_clean_walks` record) and answers "This wallet hasn't been scanned yet. Open it on the Binder tab to start a scan". The Binder search route does not write that record (its writers are the backfill, `cache-refresh` and the Candy refresh), so for an empty wallet the advice leads nowhere. **Confirmed by reading the code at 9:22 PM:** a Binder search queues the walk through `triggerTopShotBackfill` / `triggerAllDayBackfill` in `app/api/wallet-search/route.ts`, and both return at once when the wallet owns 0 (`ownedCount <= 0`). So a wallet that holds nothing is never walked from Binder, no `wmc_clean_walks` row is written, and Sets keeps saying "not scanned yet" however many times the visitor follows its advice. Low reach (the wallet has nothing to show on Sets either way). A fix would record the clean, complete zero the Binder search already read from the chain. Wallet ingest is off-limits to an unattended pass, so it is queued, not shipped.
10. **[P3, Claude Code, 0 nights] `/trades` signed out, the home wallet lookup, Candy team thumbnails.** The sign-in form now says what Trades is (shipped tonight). Still open: Candy team thumbnails stayed pending for 22 s. The 80 s on the home page lookup is explained (read 9:24 PM): the three reads behind `/share/<wallet>` each answered in about 0.5 s for an address that holds nothing; the wait is the page's own indexing poll in `ShareEmptyState.tsx`, 10 tries 8 s apart, which a wallet that holds nothing always runs to the end before it says "We couldn't find any moments for this wallet yet". The copy on screen promises "30 to 60 seconds". Reach is small today (3 signed-out value lookups in 14 days). A fix needs the queue route to say what the chain holds, which is wallet ingest, so it is queued.
11. **[P3, Trevor, 0 nights] Copy calls:** "Buy ↗" on outbound listing links (it leaves the site; RPC sells nothing); the home page says "7 collections" while the footer also links MFL and Ballerz.
12. **[P3, Claude Code then Trevor, 0 nights] SEO residue:** ✅ Panini's non-sport lines fixed at the 2:30 AM PT push (JSON-LD, descriptions and social cards). Still open: Candy's DC / WWE subjects keep the sports shape (its payload has no field that says which kind a subject is); long titles and descriptions (measured 2:01 AM: 45 of 94 sampled entity pages have a title past 70 characters, editions 81 to 129), which wait for the Search Console read so the two are not confounded. **Trevor's call:** Product JSON-LD puts the modelled FMV in `Offer.price` with `InStock` when the FMV is usable (`lib/seo.ts`, a documented choice: the ask is used only when there is no usable FMV). Publishing the live low ask as the offer and FMV nowhere would be the stricter reading, and it removes the Product rich result from editions with no ask; not changed unattended. ⚠ **Corrected 1:19 AM PT 12-24: "70 thin profile pages are indexable" is not a finding.** Measured: 70 profiles have a handle, all 70 have a saved wallet, 69 hold 25 or more moments and none holds zero. They are the whole public profile set, not an empty tail. (A `noindex` for handle-only profiles was written, tested and then dropped before the push: it would have applied to 0 pages.) What may still be true is that the server-rendered HTML of a profile carries little text, because the page fills in the browser; that is a rendering question, not an indexing one, and was not measured. (The two unchecked sitemap reads were fixed at the 10 PM push.)
13. **[P2, Trevor or an attended Claude Code session, 0 nights] Apply the member-write check: it is built, tested and waiting on one confirmation.** `check_member_write_surface()` is the database-side twin of tonight's migration guard: it reads the catalog, so it sees a grant however it was made, and lists any table a signed-in member can write directly outside twelve reviewed own-row tables, plus any TRUNCATE grant to `anon` or `authenticated` (0 today across 733 tables). The same migration closes `wallet_links`: a member can insert and update their own rows there, including `verified_at`; the table holds 0 rows and nothing reads it, so nothing trusts that stamp today. **Not applied:** `apply_migration` held it for the operator's confirmation at 9:07 PM PT and nobody was there to answer (read 9:11 PM: production unchanged). The migration, its SQL test and the smoke-test arm with five tests are in `docs/pending-sql/20261223-check-member-write-surface*`; the first file's header has the six steps. Proven on a scratch database: the test fails on each of ten planted defects, the migration applies and reverts cleanly, and it refuses to apply if a thirteenth member-writable table exists. `check_anon_write_surface()` still allowlists `email_subscribers`, now inert.
14. **[P3, Claude Code, 0 nights] Edition page ask and the Sniper disagreed once** on one edition during the sweep; not reproduced.
15. **[P3, Claude Code, 0 nights] Team pages: three reads left after tonight's two fixes.** The hub's "recent sales" (limit 6) is fixed for busy teams (9:36 PM) and for out-of-season ones (9:54 PM). Not changed: (a) the per-collection team page asks for 40 sales, which sends any team over 50 editions down the older newest-first path; three WNBA teams read 18,724 pages there at 9:46 PM, nearly all from memory, in 0.3 s. (b) The hub panel's `get_team_detail` read about 6,800 pages a team, about 675 from disk, for three Top Shot teams at 9:46 PM (1.3 s in all); it reads each edition's latest price with no time bound, and a slow-storage spell stretches it past the page's 10 s bound (`franchise-panel:nba_top_shot:<team> read exceeded 10000ms` in the 7-day errors). (c) `get_team_squeeze` and `get_player_top_sales` each timed out a few times in the same 7 days. Both were read at 10:05 PM: `get_player_top_sales` already asks each edition for its highest price before reading rows (12-04) and an all-time list has no time bound to add; `get_team_squeeze` got its per-edition floor read on 12-18. Neither has a cheap, exact change left that this pass could see. For (b), `edition_fmv_current` (the latest-price cache the insight boards read) would replace the per-edition snapshot read, but it can lag a correction by up to a day, so swapping it changes how fresh the team's total is: a call for Trevor. Read the next week's errors for `get_team_activity` first: if the two fixes worked it should be absent for limit-6 calls.

16. **[P3, Claude Code, 0 nights] ✅ CLOSED 11:31 PM PT (migration `20261224073133`). Set page "recent sales" for a large Candy set with no sales this year walks the collection's whole year.** `get_set_activity` for `candy_mlb` / `palm-garden-inklings` (1,029 editions, 0 sales in 365 days, limit 20) timed out once at 5:29 PM PT during a background refresh; the page kept its previous content. Measured at 10:00 PM: 26,984 pages, 1,903 from disk, 0.8 s. The path taken is the 12-06 branch for sets over 1,000 editions in a collection under 50,000 yearly sales: it counts the collection's year (20,317 rows), then reads that same year again looking for the set's editions and finds none. The function was tuned on 12-06 and 12-13 and each branch has a stated reason, so this wants a measured change, not a quick one. One option to measure: keep the edition ids of the rows the first 5,000-row pass saw, and answer "no sales" from an index-only walk when the year holds none for the set.

17. **[P3, Trevor or an attended session, 0 nights] `/pinnacle` is not public, so its redirect never reaches a crawler.** `app/pinnacle/page.tsx` only redirects to `/disney-pinnacle/overview` (permanently, since tonight). `proxy.ts` `isPublicPath` does not list the bare `/pinnacle`, so a signed-out request gets 307 to `/login?next=%2Fpinnacle`. Adding the exact path `/pinnacle` for GET and HEAD would let the 308 through. It is a one-line change to the access proxy, which unattended sessions do not edit.

18. **[P3, Trevor, 0 nights] Two acknowledgement rows for lanes that are blocked upstream.** They clear the Pipeline Success Coverage warning only (see the corrected line under Sentinel). Run in the Supabase SQL editor if you want that arm quiet until each date:

    ```sql
    insert into pipeline_alert_suppression (pipeline, reason, expires_at) values
      ('ballerz-evm-read', 'evm.flowscan.io answers HTTP 403 since 2026-12-21; upstream. The 12-28 scheduled check owns it.', '2026-12-28 12:00:00-08'),
      ('ufc-aptos-census', 'Geomi monthly credit cap reached; more spend declined 2026-12-16. Credits return 2026-12-31 about 4 PM PT.', '2026-12-31 18:00:00-08')
    on conflict (pipeline) do update set reason = excluded.reason, expires_at = excluded.expires_at, added_at = now();
    ```

19. **[P3, Claude Code, 0 nights] Pack pages: about 100 missed 5 s reads a week, all waiting on disk.** `get_pack_ev_contributors` (31), `get_pack_lifecycle_row` (24) and the All Day lifecycle view (24) each do a small amount of work per call; long-tail packs are loaded once by a crawler and their pages are not in memory. A stored per-pack summary row, refreshed when a pack's rips change, would make the read one row. That changes what the pack page reads, so it was not started unattended.

20. **[P3, Claude Code, 0 nights] Move pg_cron job 964 (`run_allday_pull_sales_naming`, once a day) off minute 27.** The 12:27 PM PT scheduler stall dropped 31 job starts; this one runs once a day in that minute and lost its day. Thirty other jobs share minute 27. A schedule change is a `cron.alter_job` data write, held for the operator.

21. **[P2, Trevor, 0 nights] Panini hot walker: keep, shrink or switch off.** The Panini Ingest warning has read 211 to 213 h against a 120 h yardstick all evening: the rotation covers 76,261 editions at about 15,245 a day and its tail is not being reached. Either the yardstick is wrong for a rotation this size, or the walker needs more slots, or the hot set should shrink. Ingest cadence is on the do-not-auto-ship list.
22. **[P2, Trevor or an attended Claude Code session, 0 nights] Apply the Sentinel's missed-slot check: built, proven and waiting on one confirmation.** `docs/pending-sql/20261224-check-pgcron-missed-slots.sql` (two new tables, four new functions, nothing existing touched), `.pin.sql` and `.sentinel-arm.patch`; the six steps are at the top of the `.sql` file, about 30 minutes attended. Until then the Sentinel cannot see a daily or weekly database job whose slot passes with no run row. None has in 30 days.

Backlog read from the roadmaps and known-issues, cloud-shippable when someone picks them up (none started tonight): All Day M2 re-cost; #264; #189; the Top Shot LOW residual test; the Candy STALE multiplier re-test; All Day `edition_offers` bids going stale; `topshot-pack-supply-atlas` failing 26 % of runs; pg_net DNS failures at about 1.4 %; the Pinnacle `render_id` backlog (1,910 and draining by itself); 29 Top Shot identities with no key.

Needs Trevor, unchanged from the roadmaps (listed so one place has them): secret rotation tiers 1–3; verifying the #22 credential purge; `RPC_SENDER_POSTAL_ADDRESS`; Resend two-factor and the idle member; Supabase Support ticket SU-604983; the dune-proxy redeploy from the laptop; #190; the #234 relabel; #66 outreach; the Golazos trading question; the RPCGiveawayPacks audit; Panini ingest latency; Yearbook board scoring; the Ballerz Sneakerz tab; Overview News copy; the Pinnacle ask-cap call; #208 residue; the first sealed multi-collection trade test; All Day Top Owners and the gacha cohorts (both wait on Dune credits, 1-13).
