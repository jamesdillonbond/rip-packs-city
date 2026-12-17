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

## Status 2026-12-06 8:19 PM PT — step 3 answered and acted on; steps 1–2 still open (Claude Code cloud)

**`pending` ~42k and rising was a cap, not a stall.** `backfill-topshot-subeditions` (the only drainer) runs once a day (~12:35 PM PT, caller outside pg_cron) with no `batch_size`, so its default of 20,000 was the daily drain. It resolved exactly 20,000 on 12-04, 12-05 and 12-06, against 23–27k queued per day since 11-30. The queue is FIFO (`get_topshot_subedition_targets` orders by `queued_at`), so the oldest row stayed bounded while the count grew: 45,760 pending at 8:15 PM PT, oldest 31.6 h. At ~4.5k/day it would have crossed this watch's 96 h arm in ~10 days.

Default raised to 40,000 (ledger 12-06 8:16 PM PT; deployed v36, read back clean). A 20k run took 6.6–8.7 s of a 130 s budget; the 40k target read is 50 ms / 31k buffers. Verify on the 12-07 ~12:35 PM PT run: `rows_resolved` 40,000, `budget_stopped` false.

This does not bear on the 5:27 PM timeout itself. The watch scans `sales` × `editions`, not this queue (`pending` is a separate one-row count). Steps 1–2 stand: read the 11:27 PM PT run.

## ↳ 2026-12-07 1:04 PM PT — the 40,000 default did NOT apply; its caller hard-codes 20,000 (Claude Code local)

The 12:36 PM PT run read `batch_requested` 20,000 / `rows_resolved` 20,000, `budget_stopped` false. The 8:19 PM note's premise ("no `batch_size`") was wrong: `app/api/admin/drain-conflated-subeditions/route.ts` `triggerSubeditionBackfill()` sends `{ batch_size: 20000 }`, which overrides the fn's default. Fix (ledger 12-07): the route now sends `{}`, so the edge fn's `DEFAULT_BATCH_SIZE` (40,000) governs; a test pins that the trigger carries no `batch_size` (fails against the old route). The fn answers `accepted` at once (EdgeRuntime.waitUntil), so the size does not touch the caller's 20 s fetch timeout. **Verify on the 12-08 ~12:35 PM PT run: `batch_requested` 40,000.**

## 🟢 2026-12-16 ~5:37 PM PT — steps 1–2 answered; one detector trip found and made diagnosable (Claude Code cloud, attended)

- **Timeout: not recurring.** 0 statement-timeout runs in 72 h (12 ticks, 24–59 s). The subedition queue `pending` is ~10.9k, down from ~45k on 12-06 (the 40k-batch fix of 12-07 holds).
- **One trip, not a timeout:** 12:27 AM PT 12-15, `unqueued` 30 ("never queued for the chain"), cleared by the next tick. The row's `sample` was null because it is drawn only from the other arm. `20261217013439` adds `extra.unqueued_sample`, so the next trip names its sales and source. Cost watch: the 6:27 PM PT 12-16 tick (ledger 5:37 PM PT).

## ↳ 2026-12-16 6:37 PM PT — cost read

The first production tick after `20261217013439` (6:27 PM PT) ran 32.7 s, ok, with the `unqueued_sample` key present. That is inside the 24–59 s band. No revert.
