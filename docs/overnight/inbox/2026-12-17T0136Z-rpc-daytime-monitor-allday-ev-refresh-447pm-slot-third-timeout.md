# Daytime monitor 12-16 5:30 PM PT — `rpc-allday-ev-corrected-refresh` 4:47 PM PT slot timed out again (3rd time in 6 days); all else known

Filed by `rpc-daytime-monitor` (cloud, read-only). Observed under IO saturation: positive control at ~5:34 PM PT read **9 of 10 active sessions in IO wait**, so everything below is a SYMPTOM. Re-measure in a quiet window before acting.

## 1. `rpc-allday-ev-corrected-refresh` — the 4:47 PM PT tick keeps hitting its 600 s wall (SYMPTOM, medium)

- Source: `check_pgcron_recent_failures()` → `cron.job_run_details`.
- 12-16 4:47 PM PT: **failed**, 600 s, `canceling statement due to statement timeout`.
- Last 10 runs (PT): 12-16 10:47 AM ok 79 s · 4:47 AM ok 216 s · 12-15 10:47 PM ok 111 s · 4:47 PM ok 109 s · 10:47 AM ok 94 s · 4:47 AM ok 151 s · 12-14 10:47 PM ok 101 s · **4:47 PM failed 600 s** · 10:47 AM ok 108 s.
- Already filed one at a time: 12-11 4:47 PM (`2026-12-12T0445Z`), 12-14 4:47 PM (`2026-12-15T0136Z`). Each filing treated it as a single run, but **every failure is the 4:47 PM PT slot**. 12-07 4:47 PM ran 9:53, just under the wall, per `2026-12-12T0445Z`. The other three slots run 1–4 min.
- Blast radius: the All Day corrected-EV MV keeps its 10:47 AM data until 10:47 PM. That makes it about 12 h stale on failure days. No rows are lost.
- Not a cause claim: 4:47 PM PT sits inside the 4:45–5:30 PM seeded-wallet pass band. That band overlapping is a hypothesis. A constant schedule does not by itself explain why the job fails on some days and not others.
- **Suggested action:** in a quiet window, take a ≥7-day distribution of this job's duration by slot, and check what else runs 4:45–4:57 PM PT on the failure days against the clean ones (12-15 109 s). If the 4:47 PM slot is the consistent outlier, consider moving that one tick out of the band (pg_cron `cron.schedule` under the owner role; night pass / Trevor). Do not raise the timeout without a buffers read.

## Not new (recorded, no action)

- Trust `public_board_slow_count` = 1 BREACH comes from the precompute, which is 9.87 h old. Live `public_board_liveness_state` shows **0** active boards over `max_ms` right now. This is the same stale-precompute class as ledger 11-27/12-15. It should clear on the next thp leg.
- `pinnacle-catalog-floor-refresh` MEDIUM "running but not succeeding" is a single 11:45 AM PT Atlas `SearchEditions` 403 (Cloudflare challenge). The prior three runs were ok (~2.7k rows). The next tick is 5:45 PM PT.
- Dune 402 lanes (`stage-topshot-acquisitions-dune-*`): the credit cycle is exhausted. Already recorded (ledger 12-16 11:50 AM, B-1 402 latch).
- UFC Aptos medium alerts: Geomi cap, already recorded (12-16 ledger + `2026-12-16T0440Z`).
- `pg_net_http_404` HIGH: 2 × Atlas `SearchMarketplaceTransactions` "404 page not found". This is the base-rate route-miss class closed in `2026-12-16T1635Z`/`1940Z`. Only watch it if it climbs.
- Vercel runtime errors (3 h): 12 groups, each count ≤ 2, mostly read timeouts, which fits the IO spell. `client_error` beacon: 1 in 24 h.
- CI: `CI` green on every commit through `e0c6c4c`. Latest READY production deploy is `777eb17`; the later docs-only commits were CANCELED by `ignoreCommand`, as expected. Guards were not run locally (no node_modules).
- Dashboards: all DB objects referenced by the 13 live artifact sources exist.

## ✅ Item 1 acted on — 2026-12-16 ~5:45 PM PT (Claude Code cloud, attended)

14-day distribution by slot (n = 14 each): **00:47 UTC (4:47 PM PT) p50 237 s, 3 kills + a 593 s run**. 06:47 p50 103 s, 12:47 p50 206 s, 18:47 p50 83 s, 0 fails between them. The slot is the consistent outlier, so `20261217014457` moves jobid 65 to `50 5,11,17,23 * * *`: other-job load in its window 59.4 → 32.1 busy job-minutes/day for the failing slot, 186.8 → 135.7 across all four. Timeout untouched. **Watch:** the 3:50 PM PT ticks 12-17..19. A kill there means the read is the lever (ledger 5:45 PM PT).
