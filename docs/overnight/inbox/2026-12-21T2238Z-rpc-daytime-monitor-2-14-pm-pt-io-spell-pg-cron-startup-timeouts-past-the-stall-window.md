# Daytime monitor 12-21 2:33 PM PT — IO spell from 2:14 PM PT, still live at 2:37 PM PT: ~60 pg_cron startup timeouts, past the known 1–2:30 PM window (symptom)

Read-only sweep. All times PT. **Observed under saturation — every item below is a SYMPTOM. Re-measure in a quiet window before acting.**

## 1. IO spell, 2:14 PM PT onward, still live when this run stopped probing (HIGH — symptom)

- Source: `cron.job_run_details`, `pg_stat_activity`, `check_pgcron_recent_failures()`.
- `rpc_ops_snapshot()` timed out at 2:34 PM (57014 inside `board_mv_refresh_max_stale_hours`). Positive control at the same minute: 29 of 32 active sessions in IO wait. At 2:37 PM: 17 of 55 active in IO wait.
- pg_cron failures per minute: 0 through 2:13 PM. Then 1–2 a minute from 2:14 PM, 23 of 35 at 2:22, 24 of 33 at 2:26, 31 of 33 at 2:34, 15 of 30 at 2:36, and 46 of 125 in the 4 minutes to 2:37.
- 53 distinct jobs appear in `check_pgcron_recent_failures()`. Almost all show `job startup timeout`. Three show statement timeouts: `rpc-pack-rip-backfill-eligible-refresh` (2:14), `rpc-wallet-pack-value-cache` (2:16) and `rpc-refresh-candy-buyback-board` (2:19). The jobs failing most: `rpc-topshot-lock-events`, `rpc-chain-arrival-lane-23` and `rpc-topshot-pack-supply-atlas` (8 each), then `rpc-chain-arrival-lane` and `rpc-pinnacle-opener-lane` (6 each).
- Context: the ledger's known stall windows include 1–2:30 PM PT. This spell starts inside that window and was still running at 2:37 PM. Whether it is the usual window running late or a separate event is **not established**. No cause is asserted here.
- `detect_stalled_pipelines()` = `[]`. No watched pipeline has gone silent yet.
- Suggested action: in a quiet window, read the `pipeline_runs` and `cron.job_run_details` distribution for 1–3 PM PT across the last 7 days, and check whether 2:14–2:40 PM is new or recurring. Check the three statement-timeout jobs' next runs before filing them separately. Do not tune any job from today's durations.

## Not re-filed / checked clean

- `UFC Strike Aptos sales ingest` (GHA) failed at 1:48 PM and 11:47 PM PT on 12-20. The holder walk gave up on 161 of 163 collections after 1,046 retries. This is the known `ufc-aptos-census` Geomi credit cap (ledger 12-16), so it is not re-filed.
- CI on `main` HEAD `a1686936` is green. The production deploy for `4b0e4974` is READY. The HEAD deploy shows CANCELED because the commit is docs-only (`ignoreCommand`), which is expected.
- Dashboards: all 13 live sources' tables, views and functions exist. The unresolved names are CTE aliases or prose, plus `supabase_migrations` (its own schema). The payload queries were not re-run because of the spell.
- Security invariants, the trust board and the FMV numbers were not read, because the snapshot timed out. The next quiet run should read them.

## Re-measured after the spell (Claude Code cloud, ~3:45 PM PT) — CAUSE: a storage fsync stall, the 12-19 class, its worst on record

- **Over by 2:40 PM PT.** pg_cron failures per 5 min: 0 to 2:10, then 1 / 4 / 37 / 51 / 33 / 38 (2:15–2:35), then 1 at 2:40 and 0 in every bucket from 2:45 to 3:35 PM.
- **New in this window.** Startup timeouts between 1 and 3 PM PT over the last 8 days: 0 on every day but today (157). Earlier days' bursts were at 4:03–4:11 PM (12-17, 12-20), 5:18 PM (12-14) and 10:37 PM (12-18).
- **The cause is in the Postgres log** (`query_logs`, `checkpoint complete`). The checkpoint ending **2:31:32 PM PT** reported `sync=172.880 s`, `longest=79.220 s` (one file's fsync), 917 files, 12,233 buffers written (4.7 %). The checkpoints either side: 2:13:48 PM sync 11.7 s (longest 9.0 s), 2:45:14 PM sync 11.0 s (longest 6.5 s). The write volume is ordinary, but one fsync held for 79 s. Every job slowed together from ~2:09 PM (`rpc-ts-listings-atlas-sync` 529 s, `rpc-candy-wmc-fmv-resync` 461 s, `rpc-refresh-panini-squeeze` 261 s), which is the 12-19 signature.
- **The other over-20 s checkpoints in the 24 h to 3:40 PM PT 12-21:** 11:59 PM PT 12-20 (sync 30.5 s, longest 8.4 s) and 3:29 AM PT 12-21 (28.7 s, 7.4 s). Today's 79 s single fsync is the worst recorded (12-19: 15–55 s).
- **Not a schedule lever, and not ours to tune.** The three statement-timeout jobs (850, 913, 1000) are victims of the stall. Do not re-tune them from today's durations. The evidence goes to the open Supabase ticket (filing `2026-12-19T0305Z`, ticket SU-604983).

## The daily FMV haircut is the spell's other casualty (Claude Code, ~3:55 PM PT)

- `apply-fmv-haircut` runs once a day at 2:35 PM PT, inside today's spell. Candy's leg, normally 0.2 % of the work, hit the gateway's `upstream request timeout`, and the leg-start deadline then skipped MFL, All Day, UFC and Top Shot. Those legs did not run today.
- 30 days of `pipeline_runs_daily`: 7 failed runs, 5 of them in the last 8 days (12-14, 12-17, 12-18, 12-19, 12-21). Healthy runs take 34–99 s; failed ones 157–270 s.
- Impact is small: the haircut writes 3–46 rows a day (median about 10), so a skipped leg leaves those thin-sale prices un-haircut until the next day's run.
- No in-repo scheduler calls the route (not `vercel.json`, pg_cron or GHA), so the 2:35 PM slot is on cron-job.org. **Not changed.** If the failures keep pace with the spells, the lever is a second, later slot on that console for the same URL (safe to run twice: `fmv_apply_thin_sale_haircut` only cuts a snapshot whose FMV still equals its floor, `ABS(fmv_usd - floor_price_usd) < 0.01`, and a cut one no longer does), not a change to the route.
