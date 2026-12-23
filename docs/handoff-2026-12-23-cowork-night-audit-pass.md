# Night audit pass — Tue 2026-12-22 11:28 PM → Wed 2026-12-23 PT (Cowork cloud, autonomous)

Trevor, 11:28 PM PT 12-22: "work autonomously for the next 8 hours … audit of the entire platform … full QA of every feature and user onboarding … fix any issues you encounter … look for cowork specific tasks. Connect to the repo."

**GREEN. 2 ships (one code commit, one edge function), 4 items need Trevor.** Push worked from this cloud session (`add_repo`, push access; `git push --dry-run` exit 0).

> ⚠ Nothing here is blocked by this session's environment except the two scheduled tasks in item 1 (this session was refused when it tried to create them). Commit and deploy as usual.

## What shipped

| what | where | revert |
|---|---|---|
| Panini Packs tab shows 8 pack cards and "Show all N packs" (was 394 cards, 273,152 px on a phone) | `components/packs/PaniniPackMarket.tsx` | `git revert` the code commit |
| Panini Sniper table capped at 25 rows on a phone; Drops this week at 12 cards on a phone | `components/collection/PaniniSniper.tsx`, `app/insights/drops/page.tsx` | same commit |
| A third-party read cut off by our own timeout answers 503 "try again", not 500 "internal" | `lib/api-error.ts` | same commit |
| Concierge and `/help` explain Trophy Case Challenge reward packs (beta feedback 14298) | `lib/concierge/ui-field-dictionary.ts`, `app/help/page.tsx` | same commit |
| `pinnacle-nft-resolver` v12: batch 70 and a 20 s lookup budget, so it answers inside cron-job.org's 30 s cut | `supabase/functions/pinnacle-nft-resolver/index.ts` | `git revert` its commit, dispatch `edge-fn-deploy.yml` |

Ledger: two entries dated 2026-12-23. Checks: 2,640 test files / 31,330 tests, `tsc` 0, lint ratchet 0, `deno check` + `deno lint` + the Deno harness (129) clean. Planted defects red for each new test.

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
- **Page height, 30 list pages at 390 px.** Three were far out of line and are fixed above: Panini Packs 411 screens, Panini Sniper 42, Drops this week 31. Next longest: UFC Sniper 33 screens (100 ask cards; the list is the page, nothing sits under it), MFL overview 24 (14 sections, the longest 2,539 px).
- **Links:** 220 internal links sampled from 23 hub pages: 215 answer 200; the other 5 are sign-in redirects for member pages linked from `/help`.
- **SEO, same 95 pages (served HTML):** every indexable page has a self-canonical, title, description, preview image, large Twitter card and exactly one h1. Not indexed on purpose: `/login`, the challenge page, the reward drop page. Sitemap: 13 of 13 segments 200, 188,227 URLs. Titles on edition and pack pages run 80–116 characters (the name leads; the brand suffix is what gets cut). MFL and Ballerz item pages carry no structured data.
- **Signed in, Trevor's Chrome (his account):** dashboard Overview, Trophy Cases and History load with no console errors and no error copy. Total Assets (21,231) and Portfolio FMV ($67,797) equal the tiles' sums; MFL and Ballerz are shown but not counted, as `docs/strategy/collections/mfl.md` describes.
- **New-member path, signed out:** home, `/login`, `/help`, `/help/new-to-collecting` render cleanly at 390 px. 14 days: 11 new accounts, 8 saved a wallet, 6 were active after their first day; signed-in weekly actives 28, the same as the week before.

## Tools

- **cron-job.org** (Trevor's Chrome; titles, status and durations only): 78 entries, 66 active, the same 12 inactive as 12-03, 0 failed on the last run. `RPC Pinnacle NFT Resolver` had 12 timeouts in its last 50 runs (fixed above).
- **Resend:** domain verified; 966 of 3,000 emails this month; the last 100 sends all delivered or opened, no bounce. Security checks: 3 of 8 fail (item 3 below).
- **Cloudflare:** 18 workers present. **Dune:** 3,999.999 of 4,000 credits used; `dune_budget_state.paused = true`; Dune lanes report ok and idle. **Supabase advisors:** security 12 `function_search_path_mutable` (all the expected COMMIT-ing procedures and inlined SQL helpers, none SECURITY DEFINER, none anon-executable; was 9 on 12-05) and 7 anon-executable SECURITY DEFINER functions (the public trophy and Panini readers). **Vercel security review:** the API answered 403 for this session; not read.
- **Installed Cowork skills vs `docs/cowork-skills/`:** 8 of 11 identical; `rpc-data`, `rpc-handoff`, `rpc-surface-qa` differ only in frontmatter quoting. No bundle to replace.
- **Scheduled tasks:** read; see item 1.

## Read and left alone

- **Sealed launch-status "10 s bound" on collection pages (inbox `2026-12-23T0435Z`, item 2):** no collection page reads it. The line is a background cache refresh logged against whichever request ran next (62, 111 and 65 ms into that request). Written up in the filing.
- **A weekly email said "+61%"** for a collector with the same 887 Moments: a 1-of-1 Ultimate he listed at $7,777 gained its first price, $3,110.80 (`ultimate-v1_tiercap`, the designed rule). The number is by design; whether a first price should read as a weekly gain is item 4.
- **`?tab=packs` / `?tab=history` on `/dashboard`** open Overview (those two are pages, `/dashboard/packs` and `/dashboard/history`). Nothing links to the `?tab=` form.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 1 night] Two scheduled checks still have no database access.** `RPC: verify Pinnacle drift-slot fix + sealed snapshot autovacuum (12-23)` (6:20 PM PT 12-23) and `RPC: Ballerz Flow EVM read (12-28)` (10:17 AM PT 12-28) were created without connectors. This session tried to re-create both with connectors, as the 12-22 steer asks, and the create call was refused twice by the session's automatic approval check. Either add Supabase (and Vercel for the second) on each task's page, or tell a Cowork session to re-create them. Backstop: the night pass runs the 12-23 read itself after ~7 PM PT.
2. **[P3, Trevor, 1 night] cron-job.org `RPC Recalc Ultimate FMV` (10:35 PM PT) duplicates pg_cron job 51 (10:45 PM PT).** Both run the whole recalc and write the same 241 rows ten minutes apart; the cron-job.org run took 28.5 s against the 30 s cut. Job 51 was added 07-11 because the cron-job.org trigger dropped ticks. Disabling the cron-job.org entry removes the duplicate rows and the near-miss; revert is re-enabling it. `RPC Compute Achievements` (weekly, 29.27 s on 12-21) has no second caller: it needs the 202-and-continue pattern before it crosses 30 s (Claude Code).
3. **[P3, Trevor, 1 night] Resend account:** two-factor sign-in is not required for the team, one member has none, and one member has not signed in for 90 days. Resend → Settings → Team.
4. **[P3, Trevor, 1 night] Four shipped feedback items have not had their "shipped" note sent** (ids 13591, 12477, 12476, 12218), plus 14298 from tonight once it is marked shipped. `/admin/feedback` sends them. A separate question: should the weekly email call a first price on a newly listed 1-of-1 a gain?
5. **[P3, Trevor] One scratch table is still in production:** `public.zz_scratch_candy_split_probe`. A DROP needs his approval.
6. **[watch] `pinnacle-nft-resolver` v12:** first runs after the deploy; falsifier in the ledger entry.
7. **[watch] Carried from the 12-22 overnight handoff, re-read tonight:** wallet-intel `read exceeded 25000ms` 0 in 24 h (holds); `get_wallet_tc_report` timeouts 0 in 24 h (close); `/nba-top-shot/collection` plain-object rejection absent; `candy fetch err` absent; wmc prune candidates 406 → 367 → 335; Top Shot HIGH ratio 0.900; All Day read due ~12-25.
