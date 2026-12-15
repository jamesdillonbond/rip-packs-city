# Handoff — 2026-12-13 evening autonomous pass (Cowork cloud, 8:11 PM PT → ~10:05 PM PT)

> ⚠ Any tool blocker named here is specific to **this cloud session**. Trevor's machine and Claude Code push normally via Git Credential Manager. **Commit these files as usual.**

Trevor, 8:11 PM PT 12-13: "work autonomously for the next 8 hours … find things to work on. Fix any issues you encounter. Use chrome as needed." 8:35 PM PT: "Yes do it and keep going" (approving the scratch-object DROPs).

**Verdict:** GREEN · 2 shipped (set-activity read; Trophy picker for whales) · see "Queued" for what is waiting.

## Capability triage (8:12 PM PT)
- Shell green; push via `add_repo` (dry-run exit 0); Supabase + Vercel MCP up; Claude in Chrome connected (one tab).
- Supabase MCP holds DROP statements for an in-app confirmation; two attempts (8:24 and 8:35 PM PT) timed out unanswered — see Queued item 1.

## Health (8:12–8:50 PM PT)
- Security invariants 0 · stalled pipelines 0 · R118 (`check_when_others_timeout_blind`) 0 · zero-yield lanes 0 offenders (513 inspected).
- Alerts: `sealed-tcgcsv-ingest` failure_rate (2/7) is stale — Riftbound category mismatch resolved by 3:27 PM PT; every run since ok. `sold-pack-opener-names` 1 statement timeout (7:17 PM) in ~110 runs / 5 days (watch). The rest are attributed Cloudflare 403 info rows.
- Board census (Smoke Tests, 8:29 PM PT run): 53 boards asked, 53 ok.
- CI green on main through `e26dadc`.
- Client-error beacon: 2 events / 48 h, both `/nba-top-shot/collection` (queue item, unchanged).
- **FMV accuracy (R125, 7 d):** Top Shot published ALL n 24,488 — median abs err 16.7 %, within ±25 % 63.5 %, median_ratio 1.000 (naive last-3: 16.7 % / 63.2 % / 1.000). All Day published ALL n 3,117 — ratio 1.200, median abs err $0.07 (naive 1.133); unchanged against the 12-11 act-triggers (dollar error flat, naive also > 1), no action.

## Shipped
1. **`20261214042127` — set pages' Recent Sales two-phase per-edition read (#266 tail)** (commit `4628e31`, ledger 12-13 8:20 PM PT). Details and verification in the ledger entry and the migration header. Falsifier: `get_set_activity` timeout groups in Vercel runtime errors over 24 h from 8:20 PM PT (was ~24 groups / 6 reader-facing failures). First read 8:51 PM PT: 0 errors or warnings in 35 min.

2. **Trophy picker for the biggest holders** (`20261214045835` ALTER 8s→30s, then `20261214051221` page-before-joins; route bound 30 s + `maxDuration = 60`; commit `350056f`; ledger 12-13 9:12 PM PT). Trigger: **mxtthxw** opened the picker 3× from the live 3J Challenge banner at 6:40 PM PT and every read died at 8 s. Verified with 98 prod comparisons in a self-aborting transaction (0 differences), a planted off-by-one, and the pinned DB test on scratch Postgres. Cold after: mxtthxw ~21 s, alxo ~33 s (may still miss 30 s), rigged still over (Panini branch). **Worth telling mxtthxw the picker works now** (Trevor's call — it was not filed feedback).

## Post-ship checks (9:58–10:05 PM PT)
- **Page sweep** (Chrome, served HTML, 2 in flight, 30+ min after the 9:27 PM deploy): 48 core pages (home, about, help, teams, leagues, every collection's overview/collection/market/packs/sniper/sets/analytics where it exists) — **48 × 200, 0 with "couldn't load" / "unavailable" / error text.** Slowest: /ballerz/overview 8.9 s, /mfl/market 8.2 s, /mfl/overview 7.1 s, /nba-top-shot/overview 6.3 s — first renders after the deploy emptied the cache.
- **Vercel errors 8:24 → 10:04 PM PT:** 0 on `/api/profile/top-moments`, 0 `get_set_activity`. Remaining: 4 ipfs-media race lines, 1 analytics-smoke, 1 refresh-insights-cache (Panini deal board, see below), 1 `/trophy-challenges/blazers-legends-3j` probe over its 3 s bound at 9:49 PM PT (by design: the page renders with its own retry notice; only the preview title is lost).
- Statement-timeout kills 8:11–9:25 PM PT: 1, against 1 / 2 / 1 on the prior three nights (pacing rule 5 clear). My own measurement reads tonight were heavy (55–103 s each); none overlapped a kill.
- **ipfs-media "another gateway answered first":** ~64 lines in 24 h against the ~1.4/day the route's 11-30 comment records. Still benign (the client gets its response) and the comment forbids another fix without a Node 24 reproduction — **noted only.**
- `metrics-latest.json` not written: the 1 AM PT scheduled night pass owns it, and nothing tonight changes its arms.

## Reads owed by focus.md (done)
- **Candy census metadata fill (steer 12-13 item 1):** `verdict-20261213-candy-census-denorm` ok=true at 8:40 PM PT; the 8:10 PM run carried no `wmc_denorm_error` → 1 timeout in the last 4 runs, under the "2+ in 4" bar. **No scoped fill shipped.**
- **Carried item 6 (`candy_offer_spread_board`):** 3:28 AM PT 12-13 quiet sweep read 1,988 ms vs 3,000 → closed; the overs are evening-load samples.

## Measured, not shipped (with numbers)
- **#266 coverage read:** the last-good cache fired 0 times in the 23 h to 8:40 PM PT; 6 readers got "couldn't load" (baseline ~12/day). All 6 were cold long-tail entities. Logged in known-issues #266.
- **`panini_deal_board_all`:** ~240–268k buffers per read by design of the view; 11 warm timeouts / 24 h, but the `panini-boards` snapshot was 7 min old at 8:44 PM PT — the warm retries and succeeds, no reader impact. A stored copy would cut three full reads an hour to one; not built tonight.
- **`get_team_detail` (franchise hub panels):** Lakers cold 3.6 s / 2,799 disk reads; 4 panel misses in 24 h at the hub's 10 s bound. Low reader impact.
- **`get_user_top_owned_moments` (first read, before the ship below it):** rigged's single wallet holds 48,098 Moments; the raw heap read of those rows alone is 26,187 cold blocks / 12 s, past the function's 8 s `statement_timeout`, so the read always fails cold. Two more accounts are in range (mxtthxw, alxo). An index-only rank via `idx_wmc_wallet_coll_ek_fmv_tier` still needed 14,160 heap fetches (pages not all-visible on frequently refreshed wallets). Durable fix is a design call: a stored per-user top list refreshed with the wallet, or a cutoff from the index plus a bounded heap read. Queued for an attended session.
- **`panini_deal_board_all` second read (10:25 PM PT):** the view holds 1,269 rows (215 WC), over one PostgREST page, so the WC board cannot be cut from the all-product read without a new RPC; the WC read runs second on warm pages (~0.8 s, buffer hits). Saving would be CPU, not disk. Not built.
- **`get_player_top_sales` (10:15 PM PT, 3 revalidations failed in the same second — Tatum, Wembanyama, Barnes):** 0.43 s on re-run; 12 pipeline runs > 30 s started in that minute. Readers got the cached copy. Load, not a defect; not changed.
- **`/api/wallet-summary` (6:40 PM PT, mxtthxw's dashboard):** 16 ms now; 3 occurrences over 3 months, 2 users. Not changed.
- **Job 919 (`maint-vacuum-panini-card-serials`):** 1 kill in its last 10 runs (11:04 AM PT 12-13); others 110–300 s. Next run 3:04 AM PT.

## Queued for Trevor / Claude Code
1. ✅ **DONE 10:08 PM PT — scratch objects dropped** (Trevor 10:05 PM PT: "Do it all"; the MCP ran it this time). Verified: 0 `zz_probe%` functions, 0 relations.
2. ⏸ **DECIDED NOT TO BUILD (10:15 PM PT) — whale top-Moments durable fix.** Measured: the only lever that makes the cold read cheap is a NEW `wallet_moments_cache (wallet_address, fmv_usd DESC)` index — the two-phase read on existing indexes fails because `idx_wmc_cohort_cover` carries no `moment_id`, so phase B re-reads the same heap (rigged: 48,098 rows on 33,988 heap pages; phase A alone 15.7k blocks / 11.4 s cold, 19,748 heap fetches at 59.8 % all-visible). Cost of the index: ~500 MB, a full 2.3 GB heap read to build (pg_cron CIC recipe, database.md), and one more index write on every non-HOT wmc update (22 indexes today). Demand: rigged, alxo, mxtthxw opened the picker 8 times in 30 days and **all three completed their 6 pins** (alxo 12-12 8:01 PM, rigged 12-12 9:56 PM, mxtthxw 12-13 6:43 PM PT, each after a retry). Tonight's 9:12 PM ship already cuts mxtthxw's cold open to ~21 s. **Re-open trigger:** a whale picker failure in Vercel logs after 12-13 9:27 PM PT, or picker opens by >20k-Moment wallets above ~10/week.
   - Note on the "tell mxtthxw" item: not needed — usage_events show he landed all 6 pins at 6:43 PM PT on his third try. No message sent.
3. ✅ **SHIPPED 10:22 PM PT — wmc prune in daily 120 s slices** (the 12-13 noon patch whose approval had timed out; migration `20261214062158`, code `a81b687`, jobid **1024** `54 13 * * *` as `cron_heavy`; ledger 12-13 10:22 PM PT). Preflight 8/8 green; pinned DB test passes and a planted old `ok` rule fails it. **First read owed 5:54 AM PT 12-14** (a reminder fires into this session at 6:05 AM PT). **Read 6:05 AM PT 12-14 — HOLDS, no revert:** `weekly-wmc-prune` 5:54 AM PT row ok=true, 121.1 s, `budget_s` 120, `stopped_early` true, 186,246 rows deleted from 90 wallets, 440 of 530 candidate wallets not reached (at this pace the backlog clears in ~5 mornings), `candy_collections_without_clean_walk` 0. Neighbours starting 5:54–5:57 AM PT: all succeeded; the longest were 1.3–3× their prior three mornings but stayed under 20 s (`rpc-ts-listings-atlas-sync` 18.4 s vs 7–14, `rpc-price-recent-topshot-rips` 16.2 vs 8–10, `rpc-wallet-pack-pulls-lane` 9.6 vs 2–3); `rpc-refresh-wmc-fmv-changed` 50.5 s vs 19–119. Far below the 2–7× and 600 s kills of the Sunday run. Scheduled task `trig_01UsyhfGhqJSKQYjwrVDtt7e` (7:45 AM PT 12-20) rewritten 12-14 7:12 AM PT (Trevor: "Do what you think is best") to read the first week of daily runs and confirm the backlog reached 0. ⚠ It has no Supabase connector attached; Trevor can add one in the task's settings, otherwise the night pass does that read.
4. Carried from 12-13 overnight: items 1 (board → snapshot ladder when census names one: none named, 53/53), 4 (plain-object rejection on `/nba-top-shot/collection` — no recurrence since 12-07; those rows predate the beacon's JSON description of non-Error rejections, so close unless a described one appears), 5 (Candy Market cold read — 0 `candy fetch err` in Vercel logs over 23 h to 10:11 PM PT). Item 3 (prune sizing) shipped above.

## Continued Mon 12-14 morning (7:11 AM PT on; Trevor: "Do what you think is best", then "Keep going and do all you can")

- **12-20 prune task rewritten** (`trig_01UsyhfGhqJSKQYjwrVDtt7e`): it now reads the first week of daily runs (jobid 1024) and confirms the backlog reached 0. It has no Supabase connector attached; Trevor can add one in its settings, or the night pass does the read.
- **Overnight leads checked:** Candy HIGH+MED −34 is ask-corroboration churn (64 editions MEDIUM→LOW on unchanged sales counts, every Candy price/ask lane ok for 36 h; back to 148 by 7:40 AM PT). Pinnacle −18 happened 12-13 and is stable since (645 vs 646). No fault in either.
- **#261 staged** (ledger 12-14 7:58 AM PT; migration `20261214155441`; commit `1afdf63`): Dune arrivals for All Day / Pinnacle / Golazos / UFC are paid for (73,122 rows, 35.5 credits) and the lane + date writer are live. **One step for Trevor:** add `9301326` to the dune-proxy allowlist (`DUNE_ALLOWED_QUERY_IDS` in the Cloudflare dashboard). Then the next `?lane=arrivals` tick stages it, `select apply_flow_arrival_dates(25000)` writes the dates (~20k held items gain an Acquired date), and the cron entry comes out.
- **#261 CLOSED 10:51 AM PT 12-14.** Trevor signed in to Cloudflare; Claude added `9301326` to the dune-proxy allowlist (ledger 9:15 AM PT, mirrored in `wrangler.toml`). The 10:41 AM PT tick staged 73,122 rows; `apply_flow_arrival_dates(25000)` (migration `20261214185123`) wrote 20,088 date-only rows; the gap is 20,092 → 4. Cron entry removed.
- ⚠ **Top Fans census (first fire Mon 12-15) will not run as built:** its queries 9205180 / 9205183 / 9205184 / 9205185 are only in the worker code's default list (the dashboard variable overrides it) and its `POST /upload_csv` route was never deployed (`workers-deploy.yml` needs a `CLOUDFLARE_API_TOKEN` secret that is not set). Needs a `wrangler deploy` of `workers/dune-proxy` plus those four ids in the variable.

## 12-14 11:50 AM PT — Top Fans census: all four Flow collections finalized

- All Day's first run was refused (97 rows unkeyed): Dune strips leading zeros from Flow addresses. The census SQL and `normalizeCensusRow` now pad every owner and exclude key to 0x + 16 hex. That also fixed a quiet exclusion gap: zero-led system wallets were slipping past the exclude list (6 rows dropped on the re-run). All four saved Dune queries were updated to match (commit 025ecba).
- Re-runs: All Day ok (34,948 rows, 1,456 entities); Top Shot ok (40,238 rows, 1,474 entities). Golazos and Pinnacle were already ok. Every run had unkeyed 0, and no owner is in the exclusion list. Dune cycle spend: 1,200.7 / 4,000.
- To check: on Top Shot, the Blazers #1 and #2 are zero-led wallets (`0x0d744d23165bfb6c`, `0x05b67ba314000b2d`) that were never visible before. Confirm they are collectors, not an unlisted custody account.
- The 12-15 scheduled check (trig_012coXRHzigxGYSMt2gQQhz9) will find all four censused this cycle and skip them.

## 12-14 12:25 PM PT — usernames + pack-reveal allowlist

- Top Fans usernames: a census run queues at most 1,200 owners, and runs are monthly, so 1,220 Top Shot and 1,246 All Day board owners were never asked. New pg_cron job 1025 `rpc-top-fans-username-backfill` (hourly at :11) keeps queueing the rest. The first tick at 12:11 PM queued 120 requests (2,400 wallets). Atlas 403s (intermittent since 8 AM PT) do not burn a wallet's 14-day retry: a failed request is drained without writing `wallet_usernames`, so the next tick re-picks it.
- Blazers #1 on Top Shot is MakatiNBAcardz (53k buys a year — a collector). #2 `0x05b67ba314000b2d` has no username and no sales in a year; left on the board.
- `dune-proxy` allowlist now carries 9302464 (Trevor said yes). The 12:17 PM PT reveals tick read 25,000 rows and wrote 21,787 pulls, then its loader hit a lock timeout at offset 25,000. The lane resumes from there each hour; 106,603 rows total.

## 12-14 1:15 PM PT — Top Fans contract accounts + source note

- Rendering the boards showed the All Day contract account (`0xe4cf…c65d`) as #1 "collector" on 1,062 All Day boards; the Golazos contract account was on 125. Trevor approved the fix: both are in `flowty_excluded_addresses`, their rows are gone, and the boards' totals were adjusted (migration 20261214203421).
- The leaderboard footer under the census now says it counts every holder on Flow. Before, it said a collector nobody had looked up "won't appear", which was false. Live and verified on the Chiefs page.
- Deploy trap hit again: the ledger, migration and conflict-marker commits were all skipped by `ignoreCommand`. A small code commit (`5811039`) was needed to ship the change.
- An autostash conflict briefly pushed conflict markers into the ledger (`880cc9f`). They were removed in `852cbd0`. Lesson: never `pull --autostash` with a dirty ledger; commit first.

## Thread close-out — 12-14 ~6 PM PT (Trevor: "Work through anything left unresolved … before I archive this thread")

Nothing is left only in this thread. Every follow-up is owned by a scheduled task that starts its own session, or by a pg_cron job:

| Item | Owner |
|---|---|
| Top Fans day-after read (boards, exclusions, usernames, rendered pages, hero-card errors, Dune spend) | scheduled task `trig_012coXRHzigxGYSMt2gQQhz9`, 11:13 AM PT 12-15 (prompt rewritten 12-14 ~6 PM PT; it originally ran the first census, which is done) |
| Next census + clearing the exclusion residue in board totals | weekly Monday tick of `top-collector-census.yml`, first run of the 01-14 Dune cycle |
| Top Fans usernames | pg_cron jobid 1025 (hourly :11) + jobid 650 |
| Daily wmc prune first week | scheduled task `trig_01UsyhfGhqJSKQYjwrVDtt7e`, Sun 12-20 7:45 AM PT |
| ISR write cost after the revalidate raises | scheduled task `trig_01YTPsZGZDUYLijGXqBgXVo9`, Mon 12-21 1:23 PM PT |
| `get_set_activity` wide-set timeouts (#266 watch) | the overnight pass (item 2 of its queue) |
| Pack-reveal loader (#263, another session's lane) | that session's follow-ups; the allowlist step is done here |

No reminder is bound to this thread.
