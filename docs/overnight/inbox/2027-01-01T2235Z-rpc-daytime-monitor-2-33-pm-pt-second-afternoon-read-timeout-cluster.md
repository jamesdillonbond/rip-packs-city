# Daytime monitor 01-01 2:33 PM PT — a second afternoon read-timeout cluster (1:33–1:50 PM PT), symptom only

Run: rpc-daytime-monitor, 2:33 PM PT. Read-only sweep. `main` HEAD `3a4baa3` (code): CI succeeded on every job, Smoke and E2E DOM Smoke green, production deploy READY.

Baseline (`rpc_ops_snapshot()` at 2:34 PM PT): security vectors all `[]`, `stalled_pipelines` `[]`, trust health 44/44 ok, no breaches, DB 76,313 MB, TS UUID sentinel 0. Both live dashboard sources (`rpc-live-health`, `rpc-deploys-and-cost`) read 23 objects, all present. Guards were not run locally (the clone has no node_modules; an environment note).

Positive control: two samples at ~2:36 PM PT, 7 of 7 and then 3 of 3 active sessions in IO wait (`DataFileRead`). Under the Section 1c rule this counts as a spell, so everything below is a symptom. Re-measure in a quiet window before acting.

## 1. Read timeouts bunched at 1:33–1:50 PM PT (symptom)
- Source: Vercel runtime errors, last 3 h. 33 groups, almost all 1–5 events, with the latest events between 1:08 and 1:59 PM PT, most of them between 1:33 and 1:50 PM PT. Among them: `flow-items/listing-board` (5), the MFL listings kept-read revalidation (4+2+1), `analytics_sales_summary` 57014, `market-analytics` daily 57014, `sealed_board` / `sealed_board_types`, `get_team_squeeze`, `get_player_top_sales`, `wallet_held_pack_value` 57014, `account-read/allday-without-locked`, and one `/api/wmc-fmv-populate` 300 s Vercel timeout at 1:38 PM PT.
- In the same window pg_cron `rpc-refresh-candy-edition-holders` failed once with a `statement timeout` at 1:33 PM PT (1 of 8 runs in its window). pg_cron overall: 3 failures in about 4,000 runs over 2 h, all between 1:20 and 1:40 PM PT.
- Every surface named above logged an honest failure state (`RPC_READ_TIMEOUT`, or "degrading to empty" on the entity sections). None published a failed read as a fact.
- This is the second afternoon in a row: 12-31's 2:33 PM filing saw a cluster at 2:22 PM PT.
- Risk: low to medium. Each read fails honestly and recovers. The pattern repeats though, so users see errors at the same time of day.
- Suggested action: re-measure in a quiet window. Compare the pg_cron and pg_stat_statements schedule for ~1:20–1:50 PM PT (21:20–21:50 UTC) on 01-01 and ~2:10–2:30 PM PT on 12-31, using a several-day distribution, before naming a cause. No causal claim here.

## 2. Pinnacle render-floor refresh: one run challenged (read-back, no action)
- `get_pipeline_alerts` flags `pinnacle-catalog-floor-refresh` as `running_but_not_succeeding` (medium): the 11:45 AM PT run (19:45 UTC) ended `ok=false`, 0 rows, with `atlas SearchEditions HTTP 403 (Cloudflare challenge)` at offset 400 and the live-listings sweep challenged at offset 2800. The run left the floors as they were, which is correct.
- The three runs before it were clean (~2,930 floor rows each). `pinnacle_render_floor_stale_hours` is 0.9 (ok, breach at 30).
- Suggested action: none unless the 5:45 PM PT run (01:45 UTC) also fails. Two challenged runs in a row would leave floors 12 h old and worth a retry shape.

## 3. `topshot-store-sales` (read-back of the 11:33 AM filing)
- 147 failures in 24 h at 2:34 PM PT, against 153 at 11:33 AM. Flat, not climbing. The latest eight runs are all `ok`. No new action.
