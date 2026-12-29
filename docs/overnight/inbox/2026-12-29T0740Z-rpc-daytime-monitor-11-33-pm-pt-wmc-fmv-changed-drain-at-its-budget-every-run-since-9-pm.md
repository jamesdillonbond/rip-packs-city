# Daytime monitor 12-28 11:33 PM PT — `rpc-refresh-wmc-fmv-changed` has hit its 6-minute budget on every run since about 9 PM PT

- **Source:** `cron.job_run_details`, job 303 (`CALL public.refresh_wmc_fmv_changed_sliced(30, 200000)`, every 10 min, budget `p_budget_s`=360 by default).
- **What I saw (average run length per hour, PT):**
  - 12-28: 8 PM 99 s · 9 PM 268 s · 10 PM 324 s (min 286) · 11 PM 341 s (min 336).
  - Same hours on 12-25 to 12-27: 19 to 146 s. Daily p50 12-22 to 12-27: 11 to 31 s; 12-28: 43 s.
  - Earlier one-hour bursts on 12-28 (1 AM 181 s, 11 AM 172 s) cleared within the hour. This one has lasted about 2.5 hours.
- **Each slice is healthy.** `pipeline_runs` `refresh_wmc_fmv_changed`: slices every few minutes, ok, 642 to 2,889 rows written, 12 to 15 s each, with `skipped_concurrent_refresh` between them. So the procedure is not stuck. It keeps finding more changed FMV rows and runs until its budget. My guess, not checked: there are more FMV changes to carry into the binder table since tonight's Top Shot ships (1.9.0 burst FMV at 6:50 PM PT, binder migrations 9:09 to 11:43 PM PT) or since the 8 PM sales wave (1,332 Top Shot sales).
- **Same window, 9:20 to 10:00 PM PT.** Two pg_cron jobs hit statement timeouts once each, and their latest run failed: `rpc-allday-ev-corrected-refresh` at 9:50 PM (600 s) and `rpc-fmv-activity-gap` at 9:53 PM (120 s). About 15 Vercel read timeouts at 8 s also landed then: MFL listing board, sales leaderboard, analytics summary, wallet-pack value, among others. Each had a count of 1 to 7. I could not tell whether the drain caused these or only happened at the same time.
- **DB at reading time (11:35 PM PT):** 1 of 3 active sessions in IO wait, so the database was not saturated. I took these readings in a quiet window, but the 9:20 PM cluster itself was not measured while it happened.
- **Risk:** low to medium. The drain uses about 57 % of every 10 minutes and holds IO the whole time. If the backlog does not shrink, the binder FMV lags behind, and the 10 PM timeout pattern may come back.
- **Suggested action (night pass):** (1) Read job 303 for 12:00 to 3:00 AM PT. If runs drop back under about 60 s, close this as a backlog that drained. (2) If they stay at the budget, measure what is feeding it: rows per hour from the `refresh_wmc_fmv_changed` source in the last 30 min, before and after 6:50 PM PT. Check whether the burst FMV change rewrites `fmv_snapshots` rows whose value did not change. (3) Confirm `rpc-allday-ev-corrected-refresh` (next run 3:50 AM PT) and `rpc-fmv-activity-gap` succeed on their next run. Do not raise either timeout.

Also seen, not filed separately:
- CI on `3f9ca6b` failed in `Unit tests (vitest) — shard 4/4`. CI on HEAD `389f343` passed that shard, TypeScript, ESLint ratchet and DB invariants; the other jobs were still running at 11:45 PM PT. The production deploy for `389f343` is READY.
- `candy-owner-cards-upstream-403 · high` is still firing (last 200 on 12-13). This is known and the alarm is behaving as designed (ledger 12-15).
