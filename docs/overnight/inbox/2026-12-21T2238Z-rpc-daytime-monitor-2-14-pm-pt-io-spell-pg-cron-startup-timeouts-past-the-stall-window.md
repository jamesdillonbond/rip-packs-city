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
