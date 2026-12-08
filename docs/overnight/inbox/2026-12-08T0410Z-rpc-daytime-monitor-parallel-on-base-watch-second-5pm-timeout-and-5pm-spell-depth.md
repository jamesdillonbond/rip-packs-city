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
