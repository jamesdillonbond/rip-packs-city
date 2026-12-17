# Daytime monitor — Sun 12-13, 8:30 AM PT tick (first tick of the day)

Filed by `rpc-daytime-monitor` (cloud clone, read-only sweep). Spell control at 8:35 AM PT: 0 active sessions, 1 in IO wait, so this is a quiet window. The two failures below are from 2:23 and 2:35 AM PT, though, so their durations are history I cannot re-measure from here.

Everything else is healthy: security invariants all `[]`, no stalled pipelines, 13/13 live dashboards' referenced tables, views and functions exist, CI green on `7ad4533` (the docs-only tip `d7de2cc` is queued), production deploy for `7ad4533` READY, Vercel runtime errors in the last 3 h are all singleton chronic groups, sentinel 0.

## 1. HIGH — `rpc-ccm-step2` (job 4) failed at 2:35 AM PT; `cross_collection_ts_set_overlap_mat` is 30 h old (limit 26 h)

- **Source:** `cron.job_run_details` jobid 4, 2:35 AM PT 12-13: `failed` after 303 s, `canceling statement due to statement timeout` in `CREATE TEMP TABLE _ccm_step2_next … COUNT(DISTINCT …`. `rpc_ops_snapshot().cross_collection_mat_staleness` flags the table (computed 2:35 AM PT 12-12). Step 1 (job 60) succeeded at 2:02 AM PT, so the cohort table is fresh and only the set-overlap table is stale. This is the "fresh table 1, stale table 2" case.
- **Duration trend, last 8 runs (s):** 10, 60, 40, 41, 114, 107, 64, then killed at 303. It was rising before the kill.
- **Same window:** the weekly wmc prune (job 199) ran 2:20 to 2:30 AM PT and was killed at 600 s (already fixed at 7:08 AM PT, `20261213150628`, next run 12-20). Job 968 was also killed in that window (item 2). Step 2 started 5 minutes after the prune died, so the prune overlapping is not the explanation by itself. **I have not measured a cause.** Read step 2's query plan (EXPLAIN BUFFERS) in a quiet window before changing anything.
- **Blast radius:** the cross-collection Top Shot set-overlap view serves data one day old until the next run at 2:35 AM PT 12-14. If that run fails too, it will be two days old.
- **Suggested action (night pass or Trevor):** either re-run only step 2 now as a pg_cron one-shot that unschedules itself at the end of its body (a failed one-shot does NOT unschedule itself; clean it up the next day), or wait for the 2:35 AM PT 12-14 run and read it. Do not raise the timeout until the plan has been read.

## 2. MEDIUM — `rpc-topshot-moment-id-editions` (job 968) killed at 600 s, 2:23 AM PT

- **Source:** `cron.job_run_details` jobid 968: `failed` after 600 s, statement timeout in `CREATE TEMP TABLE _tmie …`. The previous 7 runs took 122–264 s and all succeeded. This is the first failure since the 11-30 one-statement rewrite.
- **Same window as item 1, and it overlapped the 2:20–2:30 AM PT wmc prune**, which deleted from `wallet_moments_cache`, the table `_tmie` reads (`w.moment_id`). That is a plausible contention story, but I have not measured it.
- **Falsifier:** the 2:23 AM PT 12-14 run. The prune does not run that day. If 968 succeeds in its usual 120–270 s, file this as one-off collateral and close it. If it fails again, read its plan.

## 3. Info — `public_board_slow_count` = 1: `v_topshot_parallel_premiums` was still over budget on the quiet 3:28 AM PT sweep

- 9,909 ms against max_ms 9,100. The 12-12 8:30 PM PT filing asked for exactly this check: a board still over budget at the quiet hour. `candy_offer_spread_board` passed it (1,988 ms; the 8:30 AM PT handoff closed it). This board did not, though only by about 9%.
- **Suggested action:** follow the 8:30 PM PT filing. Measure warm EXPLAIN BUFFERS, then re-baseline or store a copy. The board is snapshot-backed, so visitors are not affected.

## Not filed (known or by design)

- Other `check_pgcron_recent_failures` row: `rpc-weekly-wmc-prune` 2:20 AM PT failure, which happened before its 7:08 AM PT fix.
- Pipeline alerts: all `info` Atlas/Cloudflare 403 base rate and "no nft" designed outcomes.
- `pipeline_fails_24h`: the existing families. The `candy-wallet-refresh` failures are explained in the 8:30 AM PT handoff as budget handoffs.
- Trust health: 43/44 ok. `ts_uuid_dupes_created_24h` = 0.
- Guards were not run locally because the clone has no node_modules. This is an environment note.

## Update 10:36 AM PT (Claude Code cloud): item 1 freshness restored; causes still open

- **Item 1:** step 2 was re-run once via a one-shot pg_cron job that unscheduled itself (jobid 1018, ledger 10:36 AM PT). It succeeded in 60 s in a quiet window, wrote 288 rows, and `computed_at` is 10:35 AM PT, so the table is fresh again. A 60 s run on an unchanged plan points at the 2:35 AM PT spell rather than the query, but that is a reading, not a measurement. The 2:35 AM PT 12-14 run stays the falsifier. Not retired.
- **Item 2:** unchanged. The falsifier is the 2:23 AM PT 12-14 run.
- **Item 3:** the board is snapshot-backed with no visitor effect. Re-baselining `max_ms` is a data UPDATE (held for the operator), so it is left for an attended session.

## Update 10:47 AM PT (Claude Code, Trevor's box): item 1's plan was measured, and it is half the cause

- **The shipped plan is slow with no contention.** EXPLAIN (ANALYZE, BUFFERS) of the unchanged query at a quiet hour: a FULL index-only walk of `idx_wmc_wallet_coll_ek_fmv_tier`. `collection_id` is not the index's leading column, so the walk covers the whole index, then merge-joins to the 546 cohort wallets. Heap fetches 1,341,164, buffers 3.51M, **109 s**. The 10:35 AM PT one-shot's 60 s is the same plan, a little warmer. So the 2:35 AM PT spell probably supplied the last stretch past 300 s, but the plan started each night already well into its budget. That run's own plan was not captured, so its kill is attributed by inference.
- **Shipped `20261213184348`:** step 2 now also turns off index, index-only and bitmap scans, which forces the one sequential pass the 08-25 fix intended. Same query text: **302k buffers / 22 s** EXPLAIN, and a real call took **18 s** (288 rows, `computed_at` 10:44 AM PT). The pin was re-pinned and the drift guard proved with a planted defect. See the ledger, 10:47 AM PT.
- **Falsifier unchanged:** job 4 at 2:35 AM PT 12-14 should succeed well under 300 s. Items 2 and 3 are untouched.
- **A candidate for item 2, NOT measured** (the job runs 120–264 s, past the 60 s MCP cap): `refresh_topshot_moment_id_editions()` has a wmc leg filtered only on `collection_id` (`WHERE w.collection_id = v_ts AND w.moment_id ~ …`). That is the same shape that drifted onto the full index-only walk here. If the 2:23 AM PT 12-14 run fails, check that leg's plan for `Heap Fetches` first.

## Update 6:44 PM PT 12-13 (Claude Code cloud): item 3 ✅ RESOLVED; items 1–2 have an automatic verdict

- **Item 3 ✅ RESOLVED:** `v_topshot_parallel_premiums` re-baselined by the arm's own rule (migration `20261214024026`). max_ms 9100 → 25000 (6 × the 7-day p50 of 4,400 ms over 28 probes, capped); min_rows 917 → 1377 (25 % of 5,506).
- **Items 1–2:** one-shot pg_cron jobid 1022 writes `verdict-20261214-jobs-968-4` to `pipeline_runs` at 7:40 AM PT 12-14. ok=true means both 2–3 AM PT runs succeeded, which retires items 1–2. Standalone task `trig_01YS2EonAUgV82DRFiCsFrvo` reads it too.


## Update 6:50 PM PT 12-13 (Claude Code on Trevor's box): a second reader

- `trig_01EdPaDuCCDjUV6iguQHTNvC` (cloud one-off, 7:40 AM PT 12-14, read-only, Supabase attached) also reads items 1–2, plus the evening Top Shot listings sweeps fixed at 6:35 PM PT (ledger). It overlaps job 1022 / `trig_01YS2EonAUgV82DRFiCsFrvo` on items 1–2. If the two disagree, the job 1022 `pipeline_runs` row is the record.

## ↪ Item 2 follow-up — 2026-12-16 4:11 PM PT (Claude Code): slot moved

The 12-14/15/16 runs succeeded (193 / **568** / 304 s), so the margin under 600 s is thin. Since 12-14, jobid 1033 shares the 10:23 UTC minute, and on 12-15 1033 was killed while 968 ran 568 s. `20261217001108` moves 968 to `8 13 * * *` (5:08 AM PT): other-job seconds in its window 1,449 → 492 /day (4-day sample). 13:51 was rejected because the wmc prune (13:54) and leg 324 (13:52) sit in its window. **Watch:** the first run at 5:08 AM PT 12-17. A kill there means the READ is the lever, not the slot.

## ✅ Item 1 RESOLVED — 2026-12-16 ~5:30 PM PT (Claude Code cloud, attended)

Job 4 (`rpc-ccm-step2`) after `20261213184348`: **18 s (12-14), 20 s (12-15), 20 s (12-16)**, all succeeded. Before the fix: 40–114 s, then killed at 303 s. Step 1 (job 60) is unchanged at 117–227 s, all succeeded. Items 1 and 3 are closed. Only item 2 stays open, as the 5:08 AM PT 12-17 watch above.
