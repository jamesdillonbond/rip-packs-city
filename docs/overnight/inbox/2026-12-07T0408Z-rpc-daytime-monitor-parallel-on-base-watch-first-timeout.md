# `topshot-parallel-on-base-watch` hit its 120 s statement timeout at 5:27 PM PT (first failure in the visible window); `running_but_not_succeeding` HIGH on the alert board — SYMPTOM, re-measure

- **Filed by:** rpc-daytime-monitor, Sun 12-06 8:08 PM PT
- **Priority:** MEDIUM (a watch lane, not a user surface; one failed run)
- **Source:** `rpc_ops_snapshot()` → `pipeline_alerts` (`running_but_not_succeeding`, severity high, pipeline `topshot-parallel-on-base-watch`); `pipeline_runs`; pg_cron `rpc-topshot-parallel-on-base-watch` (`27 1,7,13,19 * * *` UTC)

## What was read (read-only, 12-06 ~8:05 PM PT)

Last six runs (PT):

| run | ok | duration_ms | pending | pending_oldest_hours | atlas_parallel_on_base |
|---|---|---|---|---|---|
| 12-06 5:27 PM | **false** — `canceling statement due to statement timeout` | 119,994 | null | null | null |
| 12-06 11:27 AM | true | 47,177 | 42,354 | 46.9 | 249 |
| 12-06 5:27 AM | true | 26,985 | 42,226 | 40.9 | 232 |
| 12-05 11:27 PM | true | 24,252 | 42,119 | 34.9 | 219 |
| 12-05 5:27 PM | true | 48,001 | 41,931 | 28.9 | 177 |
| 12-05 11:27 AM | true | 28,938 | 38,063 | 46.9 | 235 |

- The alert arm fires on ONE run in its 480-min window because the lane runs every 6 h — a single timeout is enough to read "firing but doing no work".
- `pending` has grown ~38k → ~42k over 30 h with `resolved_unmoved` 0; `atlas_parallel_on_base` reads 177–249.
- Not in today's ledger triage (8:01 PM PT entry covers candy / ballerz / pgcron-startup only).

## Spell note

A `pg_stat_activity` sample at ~8:04 PM PT showed 3 of 4 active sessions in IO wait. `rpc_ops_snapshot()` returned normally, so not a deep spell, but the 5:27 PM run's duration is **uninterpretable as a cost reading** — symptom observed possibly under saturation; re-measure in a quiet window before acting. A 24–48 s spread on a 6-hourly job is an 8-run tail, not a distribution.

## Suggested action (night pass)

1. Read the 11:27 PM PT run. If it completes, this was one contended tick: no action; the alert ages out.
2. If it times out again: re-measure `check_topshot_parallel_sales_on_base(7)` in a quiet window (pgss blocks/call, `EXPLAIN (ANALYZE, BUFFERS)`), and check whether the growing `pending` set is what it scans.
3. Separately (low): is `pending` ~42k and rising expected for this watch, or a backlog nothing drains? Read the function before concluding.
4. Do NOT raise the timeout or suppress the alert on this evidence.
