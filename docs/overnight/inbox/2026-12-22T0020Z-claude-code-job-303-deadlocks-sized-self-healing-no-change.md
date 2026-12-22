# Claude Code 12-21 4:20 PM PT — job 303 deadlocks sized: 5 in 7 days, each self-healing, no change (closes ready-queue #10)

Filed by a Claude Code cloud session (Trevor: "Keep going" / "Don't stop"). Answers handoff-2026-12-21 item 10, "[watch, 2 nights] Job 303 deadlocks".

## Measured (`cron.job_run_details`, job 303 `rpc-refresh-wmc-fmv-changed`, `7-57/10 * * * *`)

- 7 days: **1,008 runs, 5 failed, all 5 `deadlock detected`** (0.5 %). PT start times: 12-14 5:17 PM, 12-16 7:17 PM, 12-18 9:27 PM, 12-19 7:17 AM, 12-20 11:37 PM. No other failure class; none since 11:37 PM PT 12-20.
- Every one is `while locking tuple … in relation "wallet_moments_cache"` inside the `WITH popped AS (DELETE FROM _rwfc_recent …)` step of `refresh_wmc_fmv_changed(integer,integer)` — i.e. its `UPDATE public.wallet_moments_cache … FROM latest_fmv` against another wmc writer.
- Counterparty: **not identifiable now** — `postgres_logs` has no line for the 11:37 PM PT one (the DETAIL lines are not retained), and the job-run message names only PIDs.

## Why no change

- **Nothing is lost.** The whole run is one transaction: the deadlock rolls back the wmc writes, `rwfc_applied` and the `rwfc_state` cursor together, so the next tick (10 min later) re-queues the same editions from the same cutoff. Cost per incident: one ≤ 10-minute delay on held-moment FMVs for that slice.
- **A one-sided fix does not remove a deadlock.** Taking the wmc row locks in a fixed order (e.g. a `SELECT … ORDER BY ctid FOR UPDATE` before the UPDATE) only helps if the OTHER writer locks in the same order, and that writer is unknown. Changing an 11.5k-character pinned function (full-body `CREATE OR REPLACE` + migration + pin) for a 0.5 % self-healing failure, without naming the counterparty, is not worth it.

## Re-open if

- Deadlocks exceed ~1 a day, or two land back to back (that would be a real delay), or a non-deadlock failure appears. Then first capture the counterparty: set `log_lock_waits` / read `pg_stat_activity` at the failing minute, so the fix can order BOTH writers.
