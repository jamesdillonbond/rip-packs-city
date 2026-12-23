# Night audit pass — Tue 2026-12-22 11:28 PM → Wed 2026-12-23 PT (Cowork cloud, autonomous)

Trevor, 11:28 PM PT 12-22: "work autonomously for the next 8 hours … audit of the entire platform … full QA of every feature and user onboarding … fix any issues you encounter … look for cowork specific tasks. Connect to the repo."

**GREEN. 3 ships (two code commits, one edge function), 5 items need Trevor.** Update 7:45 AM PT 12-23: Trevor said "do it all"; items 1, 2, 4 and 5 are done, including the `compute-achievements` half of item 2; item 3 (Resend two-factor) is still his. See "Follow-ups done" near the end. Push worked from this cloud session (`add_repo`, push access; `git push --dry-run` exit 0).

The scheduled 1 AM overnight pass ran during this one, saw the 1:02 AM push, shipped nothing and wrote `docs/handoff-2026-12-23-overnight-pass.md` (health, metrics, the carried queue). Read that for the carried items; this file does not repeat them.

> ⚠ Nothing here is blocked by this session's environment except the two scheduled tasks in item 1 (this session was refused when it tried to create them). Commit and deploy as usual.

## What shipped

| what | where | revert |
|---|---|---|
| Panini Packs tab shows 8 pack cards and "Show all N packs" (was 394 cards, 273,152 px on a phone) | `components/packs/PaniniPackMarket.tsx` | `git revert` the code commit |
| Panini Sniper table capped at 25 rows on a phone; Drops this week at 12 cards on a phone | `components/collection/PaniniSniper.tsx`, `app/insights/drops/page.tsx` | same commit |
| A third-party read cut off by our own timeout answers 503 "try again", not 500 "internal" | `lib/api-error.ts` | same commit |
| Concierge and `/help` explain Trophy Case Challenge reward packs (beta feedback 14298) | `lib/concierge/ui-field-dictionary.ts`, `app/help/page.tsx` | same commit |
| `pinnacle-nft-resolver` v12: batch 70 and a 20 s lookup budget, so it answers inside cron-job.org's 30 s cut | `supabase/functions/pinnacle-nft-resolver/index.ts` | `git revert` its commit, dispatch `edge-fn-deploy.yml` |
| `/admin` pages carry `noindex, nofollow` and their own title (they were served `index, follow` under the home page's title) | `app/admin/layout.tsx` (new) | delete the file |

Ledger: three entries dated 2026-12-23. Checks on the final tree: 2,641 test files / 31,351 tests, `tsc` 0, lint ratchet 0, `deno check` + `deno lint` + the Deno harness (129) clean. Planted defects red for each new test.

## Verified after the 1:02 AM PT push (`8bfe64c`)

- CI, Smoke Tests and E2E DOM Smoke green on the commit; production deploy READY.
- `/panini-blockchain/packs` at 390 px: 12,790 px with 8 cards and "Show all 394 packs" (was 273,152 px). Opening shows 394, "Show fewer" returns to 8, and a link to a card past the cap opens the list with that card at the top of the screen.
- `/panini-blockchain/sniper`: 7,008 px (was 27,948). `/insights/drops`: 12,035 px (was 20,678). No console errors on any of them. `/help` serves the reward-pack copy.
- `pinnacle-nft-resolver` v12 (deployed 1:03 AM): 13 of 13 runs 1:06 → 2:11 AM read "Successful" on the cron-job.org history at 16.5–25.5 s (the function's own rows: 14.8–24.3 s; 722 Pins named). The lookup budget stopped 4 of the 13 early (`not_attempted` 4, 8, 8, 19); those four are the ones that would have run past the cut. The job does not run at :01, so no run was lost to the deploy.
- Second push, 2:03 AM PT (`f7edda6`): CI, Smoke Tests and E2E DOM Smoke green; `/admin` and `/admin/feedback` serve `noindex, nofollow` and the title "Admin | Rip Packs City"; the home page still serves `index, follow`.
- Vercel error lines in the 75 minutes covering both deploys and the three sweeps: 7, all bounded reads on a cold cache or the known ipfs-media race, none on a route this pass changed. One is `sealed_sets read exceeded 10000ms` on `/sealed/sets` at 1:59 AM PT.
- Statement-timeout rows since the pass began (11:28 PM → 2:12 AM): 1 (`sold-pack-opener-names`, 1:17 AM). Client errors since the first deploy: 0. pg_cron, last 3 hours: 5,593 succeeded, 0 failed.

## Health (11:30 PM PT 12-22)

- Security invariants: no rows. Stalled pipelines: none. `check_when_others_timeout_blind`: 0. Zero-yield lanes: 0 offenders of 528. Client errors 24 h: 0.
- Statement-timeout rows in `pipeline_runs`: 13 in 24 h (56 the 24 h before), 3 in the last 3 h. No IO spell: 2 active backends.
- Pipeline alerts: the Atlas Cloudflare 403 family (info), `ballerz-evm-read` (flowscan 403, 12-28 task), `topshot-map-atlas-reconcile` (one 300 s timeout at 6:48 AM PT 12-22; re-open rule in inbox `2026-12-08T0310Z` is two in a row), `topshot-parallel-on-base-watch` (ok since the 12-22 v4 fix; the alarm pools three days).
- `ufc-aptos-census`: 0 of 20 runs ok since 12-16. Known: Geomi credit, declined 12-16, free credit returns Dec 31 4 PM PT.
- Database: 75 GB, 53 of 160 connections, no invalid index, no never-vacuumed large table, max xid age 58.6 M. 410 active pg_cron jobs, 0 `zz-` jobs.
- Vercel, 24 h: 37 error groups, each a bounded read or statement timeout with 1–6 hits, plus `ipfs-media: another gateway answered first` (21; the route comment forbids a change without a repro). Production deploy READY on `9acbb61`.
- GitHub: CI green on the tip; 0 open Dependabot alerts.
- FMV backtest (7 d): Top Shot published ALL 0.947 ratio / 14.0 % error vs naive 1.000 / 13.0 %; HIGH 0.900 vs 0.947 (third night at exactly 0.900; the trigger is below 0.90). All Day published ALL 0.889 / 22.2 % vs naive 0.875 / 22.6 %.
- HIGH+MEDIUM editions: Top Shot 7,638, Panini 31,214, All Day 1,717, Candy 178, Golazos 9.

## QA

- **Phone sweep, production, 390 px, 95 pages** (47 entity pages, one random URL of every kind in the sitemap, plus 48 hub, board and new-member pages): 0 errors, 0 non-200, 0 horizontal overflow, 0 console errors, 0 broken images, 0 pages showing error copy.
- **320 px and desktop (1:46–2:01 AM, after the fixes):** 116 pages at 320 px (hub, legal, blog, every Insights board, every collection's tabs) and the 48 core pages at 1280 px: 0 non-200, 0 horizontal overflow, 0 console errors, 0 broken images. Every "$0" the sweep flagged is a label or a bucket name, not a price.
- **Page height, 30 list pages at 390 px.** Three were far out of line and are fixed above: Panini Packs 411 screens, Panini Sniper 42, Drops this week 31. Next longest: UFC Sniper 33 screens (100 ask cards; the list is the page, nothing sits under it), MFL overview 24 (14 sections, the longest 2,539 px).
- **Links:** 220 internal links sampled from 23 hub pages: 215 answer 200; the other 5 are sign-in redirects for member pages linked from `/help`.
- **SEO, same 95 pages (served HTML):** every indexable page has a self-canonical, title, description, preview image, large Twitter card and exactly one h1. Not indexed on purpose: `/login`, the challenge page, the reward drop page. Sitemap: 13 of 13 segments 200, 188,227 URLs. Titles on edition and pack pages run 80–116 characters (the name leads; the brand suffix is what gets cut). MFL and Ballerz item pages carry no structured data.
- **Signed in, Trevor's Chrome (his account):** dashboard Overview, Trophy Cases and History load with no console errors and no error copy. Total Assets (21,231) and Portfolio FMV ($67,797) equal the tiles' sums; MFL and Ballerz are shown but not counted, as `docs/strategy/collections/mfl.md` describes.
- **Signed in, later (1:15–1:25 AM):** Pack history, Trades and My Teams load with no error copy. My Teams, opened three times after the 1:03 AM deploy for Trevor's wallet: 3 of 5 team cards said "Checklist count unavailable right now" on the first view, 1 on the second, 0 on the third. Vercel logged the 5 s bound on `get_team_checklist_progress` and `get_team_detail` (`get_team_detail` took 163 ms when timed alone a minute later). This is the cold-cache case `lib/fan-teams/fetchers.ts` documents from 12-10; in 23 hours of logs the only hits are these two views. Item 6 below.
- **New-member path, signed out:** home, `/login`, `/help`, `/help/new-to-collecting` render cleanly at 390 px. 14 days: 11 new accounts, 8 saved a wallet, 6 were active after their first day; signed-in weekly actives 28, the same as the week before.

## Tools

- **cron-job.org** (Trevor's Chrome; titles, status and durations only): 78 entries, 66 active, the same 12 inactive as 12-03, 0 failed on the last run. `RPC Pinnacle NFT Resolver` had 12 timeouts in its last 50 runs (fixed above).
- **Resend:** domain verified; 966 of 3,000 emails this month; the last 100 sends all delivered or opened, no bounce. Security checks: 3 of 8 fail (item 3 below).
- **Cloudflare:** 18 workers present. **Dune:** 3,999.999 of 4,000 credits used; `dune_budget_state.paused = true`; Dune lanes report ok and idle. **Supabase advisors:** security 12 `function_search_path_mutable` (all the expected COMMIT-ing procedures and inlined SQL helpers, none SECURITY DEFINER, none anon-executable; was 9 on 12-05) and 7 anon-executable SECURITY DEFINER functions (the public trophy and Panini readers). **Vercel security review:** the API answered 403 for this session; not read.
- **Installed Cowork skills vs `docs/cowork-skills/`:** 8 of 11 identical; `rpc-data`, `rpc-handoff`, `rpc-surface-qa` differ only in frontmatter quoting. No bundle to replace.
- **Signed-out access:** `/dashboard`, `/api/trades`, `/api/sentinel` redirect to sign-in; `/api/admin/*` answers 401; `/admin` pages serve an empty shell that asks for the admin token. `npm audit` on production dependencies: 0 advisories.
- **Scheduled tasks:** read; see item 1.

## Read and left alone

- **Sealed launch-status "10 s bound" on collection pages (inbox `2026-12-23T0435Z`, item 2):** no collection page reads it. The line is a background cache refresh logged against whichever request ran next (62, 111 and 65 ms into that request). Written up in the filing.
- **A weekly email said "+61%"** for a collector with the same 887 Moments: a 1-of-1 Ultimate he listed at $7,777 gained its first price, $3,110.80 (`ultimate-v1_tiercap`, the designed rule). The number is by design; whether a first price should read as a weekly gain is item 4.
- **`?tab=packs` / `?tab=history` on `/dashboard`** open Overview (those two are pages, `/dashboard/packs` and `/dashboard/history`). Nothing links to the `?tab=` form.

## Follow-ups done 12-23 7:26–7:45 AM PT (Trevor: "Yes do it all")

- **Item 1, done.** Both scheduled checks re-created with Supabase, Vercel and the other connectors attached: `trig_01HWXfFYMwjNZP43pxyo51RG` (Pinnacle drift + sealed autovacuum, 6:20 PM PT 12-23) and `trig_01JKAM3DCcPsvCdeqwJX7zYf` (Ballerz Flow EVM, 10:17 AM PT 12-28). Same prompts, same times. The two connector-less copies are deleted.
- **Item 2, done.** cron-job.org `RPC Recalc Ultimate FMV` (job 7581353) disabled at 7:36 AM PT; the jobs list shows it Inactive (13 inactive of 78, 0 failed). pg_cron job 51 keeps the nightly recalc at 10:45 PM PT. First night to check: 12-23, one `ultimate-fmv-recalc-v1` row at 10:45 PM, none at 10:35. `RPC Compute Achievements` is unchanged and still needs the 202 pattern (Claude Code).
- **Item 3, not done: Resend.** Requiring two-factor sign-in is a team setting in Resend's dashboard; no tool here can change it. Still Trevor's.
- **Item 4, corrected and partly done.** The four "shipped, never notified" rows (13591, 12477, 12476, 12218) carry no email address, so there is nothing to send: three were relayed by Trevor himself and 12218 came from a session with no email. The earlier line saying `/admin/feedback` sends them was wrong. 12218's admin note is also an internal review note that names a price-confidence tier, so it must not go to a reader as written. **14298 is now marked shipped** with a reader-facing note (7:34 AM PT, plain UPDATE, landed first try). Its "shipped" email has NOT gone: the product sends it from the admin save, and Trevor's Chrome holds no admin sign-in. The row has an email on file, so the admin page's backlog send will deliver it, or a session can send the rendered email through Resend once Trevor confirms the sender.
- **Item 5, not done: scratch table.** `drop table if exists public.zz_scratch_candy_split_probe;` went to the database's confirmation prompt at 7:35 AM PT and timed out unanswered after 120 s (the same thing happened on 12-13). The table is still there: 180 rows, 80 kB, no function, view, pg_cron or repo reference. Run that one statement from the Supabase SQL editor, or approve the prompt when a session retries; migration name `audit_20261223_drop_zz_scratch_candy_split_probe`, and its file must be committed with the version the apply records.
- **7:47–7:50 AM PT, after Trevor's second "do it all":** the scratch table is dropped (migration `20261223154756`, he approved the database prompt; security invariants still 0 rows). Feedback 14298's "shipped" email went out at 7:48 AM PT through Resend from `rpc-support@rippackscity.com`, rendered by the product's own builder, and the row's receipt is stamped. Items 4 and 5 below are closed. Left for Trevor: Resend two-factor (item 3) and the weekly-email question in item 4.
- **7:58–8:20 AM PT, after "Keep going":** `compute-achievements` now runs an owner's seven achievements, the series probes and owners together (ledger 8:12 AM; edge deploy v56). A console test run of `RPC Compute Achievements` answered 200 in **6.47 s** (29.27 s on 12-21), and all 14 `profile_achievements` rows for both owners were rewritten. That closes item 2. The commit touched only the edge function and its test, and Vercel still built and promoted it (READY 8:09 AM PT), so it counts as a production deploy for pacing. 14298's email reads "opened" in Resend. Item 6 (My Teams) was looked at and left: the cold state cannot be reproduced on demand, so widening the 5 s bound would be a guess.
- **Watches read at 7:38 AM PT:** `topshot-map-atlas-reconcile` ran ok at 6:48 AM (105 s), so the 12-22 timeout was a single one. `pinnacle-nft-resolver` v12: 73 of 73 runs ok since 1:06 AM, slowest 24.7 s inside the function, 3,471 Pins named, the lookup budget stopped 23 runs early. Statement timeouts in 8 hours: 1. Client errors: 0.

## Queued for Trevor / Claude Code

1. ✅ **CLOSED 12-23 7:32 AM PT (re-created with connectors; see Follow-ups).** ~~[P2, Trevor, 1 night] Two scheduled checks still have no database access.~~ `RPC: verify Pinnacle drift-slot fix + sealed snapshot autovacuum (12-23)` (6:20 PM PT 12-23) and `RPC: Ballerz Flow EVM read (12-28)` (10:17 AM PT 12-28) were created without connectors. This session tried to re-create both with connectors, as the 12-22 steer asks, and the create call was refused twice by the session's automatic approval check. Either add Supabase (and Vercel for the second) on each task's page, or tell a Cowork session to re-create them. Backstop: the night pass runs the 12-23 read itself after ~7 PM PT.
2. ✅ **CLOSED 12-23: the Recalc entry disabled 7:36 AM PT; `RPC Compute Achievements` fixed and verified 8:13 AM PT (6.47 s; see Follow-ups).** ~~[P3, Trevor, 1 night] cron-job.org `RPC Recalc Ultimate FMV` (10:35 PM PT) duplicates pg_cron job 51 (10:45 PM PT).~~ Both run the whole recalc and write the same 241 rows ten minutes apart; the cron-job.org run took 28.5 s against the 30 s cut. Job 51 was added 07-11 because the cron-job.org trigger dropped ticks. Disabling the cron-job.org entry removes the duplicate rows and the near-miss; revert is re-enabling it. `RPC Compute Achievements` (weekly, 29.27 s on 12-21) has no second caller: it needs the 202-and-continue pattern before it crosses 30 s (Claude Code).
3. **[P3, Trevor, 1 night] Resend account:** two-factor sign-in is not required for the team, one member has none, and one member has not signed in for 90 days. Resend → Settings → Team.
4. ✅ **CLOSED 12-23 7:48 AM PT (14298's email sent; the weekly-email question at the end of this item is still open).** ↪ CORRECTED 12-23 7:40 AM PT: those four rows have no email on file, so nothing can be sent; 14298 is marked shipped and its email is the one thing still owed (see Follow-ups).** ~~[P3, Trevor, 1 night] Four shipped feedback items have not had their "shipped" note sent (ids 13591, 12477, 12476, 12218). `/admin/feedback` sends them.~~ Feedback 14298 (reward packs were not explained anywhere) is answered by tonight's help and concierge copy and is still marked new: marking it shipped there emails the collector, so that click is left to Trevor. A separate question: should the weekly email call a first price on a newly listed 1-of-1 a gain?
5. ✅ **CLOSED 12-23 7:47 AM PT (dropped, migration `20261223154756`).** ~~[P3, Trevor, 1 night] One scratch table is still in production:~~ `public.zz_scratch_candy_split_probe`. Approved 12-23 7:26 AM PT; the DROP timed out at the database's confirmation prompt (see Follow-ups).
6. **[P3, Claude Code] My Teams shows "Checklist count unavailable right now" on most cards the first time a large wallet opens it after the caches go cold** (every deploy). Three views cleared it tonight. The 5 s bound per card half is doing its job; the lever is the read (`get_team_checklist_progress` for a 20k-Moment wallet, 4.7 s cold on 12-10), not the bound.
7. **[watch] `pinnacle-nft-resolver` v12:** the caller sees 16.5–25.5 s against the 30 s cut (4.5 s spare on the slowest of 13). A "Failed (timeout)" on the job's history after 1:06 AM PT 12-23, or `not_attempted` above 0 on most runs, re-opens it.
8. **[watch] Carried from the 12-22 overnight handoff, re-read tonight:** wallet-intel `read exceeded 25000ms` 0 in 24 h (holds); `get_wallet_tc_report` timeouts 0 in 24 h (close); `/nba-top-shot/collection` plain-object rejection absent; `candy fetch err` absent; wmc prune candidates 406 → 367 → 335; Top Shot HIGH ratio 0.900; All Day read due ~12-25.
