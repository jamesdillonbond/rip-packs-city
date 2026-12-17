## Candidate: `ts-sold-floor-clear` hourly FULL tick killed at its 120 s statement timeout, 2 of the last ~42 full ticks (12-07, 12-08 5:00 PM PT)

**Source:** `rpc-daytime-monitor`, 2026-12-08 ~5:05 PM PT. `pipeline_runs` pipeline=`ts-sold-floor-clear` (pg_cron 825, every 10 min on :x0; hourly `floor_mode=full`, incremental otherwise, per the 11-30 ledger entry).

**Observed:**
- 5:00 PM PT 12-08 tick (`floor_mode=full`): `ok=false`, `canceling statement due to statement timeout`, `duration_ms` 120000, every count 0. One earlier full-tick kill on 12-07 (PT).
- Full-tick duration by PT day (avg / max): 12-05 15.1 s / 21.8 s; 12-06 24.4 s / 90.3 s; 12-07 49.6 s / 120.0 s; 12-08 27.8 s / 120.0 s. Incremental ticks stay 4.8–9.2 s avg with no failures.
- The same hour, `topshot_sold_floor_asks_found` read **53 (BREACH, breach_at 50)**: the 4:50 PM incremental tick found and cleared 53. That's the known evening seller-wave sawtooth (dispositioned 11-05, re-filed 11-28), not new. The only new part is that the next full sweep died, so that hour's full sweep never ran.
- Positive control at 5:04 PM PT: `pg_stat_activity` 3 of 4 active sessions in IO wait. The sample is small, but treat it as possible saturation.

**Risk read:** low to medium. A killed full tick clears nothing that hour; the incremental ticks keep clearing, so dead floor asks probably wait about an hour longer, not indefinitely. Nothing user-facing is broken. Note that a kill counts as `ok=false` with 0 counts, so `floors_found` on that row is an empty reading and does not mean zero floors were found.

**Status:** symptom observed under possible saturation. Re-measure in a quiet window before acting.

**Suggested action (night pass):** first, read the full-mode duration distribution over at least 7 days. If kills keep happening outside IO spells, check the full branch's buffers/call (pgss), not its wall-clock time. Only then decide whether the full sweep needs a bounded slice or cursor. Don't raise the timeout based on this filing alone.

## ✅ RESOLVED (not recurring) — 2026-12-16 5:22 PM PT (Claude Code)

jobid 825 over 3 days: 432 runs, 0 pg_cron failures, p50 12 s. The only killed full tick was 12-14 5:30 PM PT (pipeline_runs ok=false, 120,002 ms, honest: the function catches the timeout and records it, so pg_cron reads 'succeeded'). Since 12-15, no tick over 100 s. Reopen on a new ok=false.
