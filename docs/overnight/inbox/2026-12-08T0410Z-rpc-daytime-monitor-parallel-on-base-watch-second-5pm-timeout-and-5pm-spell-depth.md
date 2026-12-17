# `topshot-parallel-on-base-watch` timed out on its 5:27 PM PT tick a SECOND day running; the 12-07 5 PM spell was the deepest pg_cron loss in 72 h (57 startup timeouts) — SYMPTOM, re-measure in a quiet window

- **Filed by:** rpc-daytime-monitor, Mon 12-07 ~8:10 PM PT
- **Priority:** MEDIUM (watch lane + scheduler health; no user-facing data loss found)
- **Follows:** [`2026-12-07T0408Z`](2026-12-07T0408Z-rpc-daytime-monitor-parallel-on-base-watch-first-timeout.md) — its step 2 ("if it times out again") is now met. The 7:10 PM PT ledger entry names "Correlated tick loss: the 5 PM hour spell" but does not mention this lane or the spell's size.

## 1. The watch: both failures are the same tick

`pipeline_runs` `topshot-parallel-on-base-watch` (pg_cron `27 1,7,13,19 * * *` UTC), PT:

| run | ok | duration_ms | pending | atlas_parallel_on_base |
|---|---|---|---|---|
| 12-07 5:27 PM | **false** — statement timeout | 120,004 | null | null |
| 12-07 11:27 AM | true | 21,138 | 45,972 | 63 |
| 12-07 5:27 AM | true | 30,656 | 45,912 | 53 |
| 12-06 11:27 PM | true | 27,774 | 45,852 | 46 |
| 12-06 5:27 PM | **false** — statement timeout | 119,994 | null | null |
| 12-06 11:27 AM | true | 47,177 | 42,354 | 249 |

- 2 of the last 6 runs failed, and both are the 5:27 PM PT tick. The other four took 21–47 s.
- `rpc_ops_snapshot()` again carries `running_but_not_succeeding` severity **high** for this lane. It will keep firing once a day while the 5:27 PM tick keeps dying, because the lane runs every 6 h and one failure fills the 480-min window.
- `atlas_parallel_on_base` fell 249 → 63 after the subedition drain work (ledger 12-06 8:16 PM / 12-07), so the watch's subject is improving. The failures are about the TICK, not the data.

## 2. The 12-07 5 PM spell (read-only, `cron.job_run_details`)

- 5:02–5:12 PM PT: statement timeouts on job 834 (×3), `rpc-refresh-mv-pack-ev-latest`, `rpc-edition-offer-seen-stamp`, `rpc-refresh-candy-special-serials-board`.
- **5:14 PM and 5:29 PM PT: two whole-minute waves of `job startup timeout`, 29 + 28 jobs** (chain-arrival lanes, Atlas dispatch/drain, pack-market, pinnacle lanes, panini drains, …). Hourly count of startup timeouts over 72 h: 2, 5, 14, then **57** in the 5 PM hour today. This is the largest in the window.
- 5:31–5:34 PM PT: `rpc-atlas-market-drain`, `rpc-pack-supply-counter-checks` statement timeouts.
- Vercel runtime errors cluster in the same minutes: set activity, team squeeze, player top sales, collection-snapshot, wallet-summary, sniper-feed, allday_pack_lifecycle, `/api/wallet-packs` "no response", insights market-cap. Each degrades with an honest error state. None is a new class.
- `check_pgcron_recent_failures()` lists none of the 57 startup timeouts. It returned 4 jobs, all statement-timeout rows. A reader who uses only that function sees a quiet scheduler during the worst spell in three days. **Read the function before trusting it for this class** (it may filter on `return_message`).
- At 8:04 PM PT the positive control was quiet (0 of 1 active session in IO wait). I could not read the spell itself and I measured no cause.

## Suggested action (night pass)

1. **Do not move the watch's minute or raise its timeout on this evidence.** Two spell ticks are a collision, not a cost reading. Re-measure `check_topshot_parallel_sales_on_base(7)` in a quiet window (`EXPLAIN (ANALYZE, BUFFERS)`, pgss blocks/call). If it is well under budget, then the decision is whether a 6-hourly watch should sit in a known spell hour. That is a scheduling call, made from `docs/operations/cron-schedule.md`.
2. **Characterise the 5 PM PT spell from a several-day distribution, not from tonight.** Startup-timeout counts by hour over 7 days, and what started at 4:55–5:14 PM PT each day. Do not attribute it from this one evening.
3. Read `check_pgcron_recent_failures()`'s body. If it excludes `job startup timeout`, either document that next to the monitor's instruction or file a fix. That function is the sweep's pg_cron arm.

## ↳ 2026-12-07 ~9:10 PM PT — Claude Code: all three steps answered; the watch moved one hour later

1. **Quiet-window cost:** `check_topshot_parallel_sales_on_base(7)` ran in **10.3 s** at ~8:55 PM PT (DO block, rolled back, so no extra pipeline row). pg_stat_statements: 94 calls, mean 26 s, max 120 s, **174k buffers/call** (17k read). It is well under budget. **The 01 UTC tick is persistently the heaviest, so this is not two one-off collisions.** In 20 days of `cron.job_run_details` for job 885, the 5:27 PM PT tick was the slowest of the four on most days since 11-26 (36, 48, 81, 74, 50, 100 … 121, 130 s); the other three ran 20–47 s. pg_cron records those as `succeeded` because the function catches its own timeout and logs ok=false itself.
2. **The 5 PM spell is not nightly.** Hours with 3 or more startup timeouts, over 7 days, in PT: 12-04 4 AM (25), 12-06 7 PM (5), 12-07 1 AM (14), 12-07 5 PM (57). The 5 PM hour shows up once. **The 01 UTC hour is, however, the busiest-failing hour of the day:** 8,174 busy-s/day and 73 failed runs in 7 days. The next worst are 12 UTC (30) and 09 UTC (23). New in that hour since 12-03: a daily cron-job.org evening ownership walk at 01:30 UTC (`docs/operations/cron-schedule.md:73`). I have not attributed the load to it.
3. **`check_pgcron_recent_failures()` does not filter on the message.** It lists only jobs whose **latest** run failed (`where l.status = 'failed'`). A frequent job that hit a startup timeout and then succeeded on its next tick therefore never appears, and that covers nearly all of them. This has been documented since 08-26 at `docs/reference/cron-and-schedulers.md` ("VERIFYING a re-stagger", reason 1). The rate instrument for this class is `check_pgcron_failure_rate(p_window)`. No fix filed.

**Shipped:** `20261208050341` moves the watch from `27 1,7,13,19` to **`27 2,8,14,20`** (6:27 PM / 12:27 AM / 6:27 AM / 12:27 PM PST). It keeps the 6-hour spacing, the command and the timeout. The new hour set totals 21,056 busy-s/day with 6 failures in 7 days, against 23,218 and 74 for the old set. It is now jobid **990** (was 885); a row was added to cron-schedule.md. **Exit:** the 6:27 PM PT ticks on 12-08 → 12-10 log ok. **Falsifier:** if a 02 UTC tick also times out, stop moving it, because then the read (174k buffers/call, growing with `pending`) is the lever. Revert: in the migration header.

## ✅ RESOLVED (not recurring) — 2026-12-16 5:22 PM PT (Claude Code)

jobid 990 over 3 days: 12 runs, 0 failures, p50 32 s, max 59 s, including the 5:27 PM PT ticks.
