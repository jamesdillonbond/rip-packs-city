# Daytime monitor 12-29 8:33 AM PT — `candy_house_wallet_candidates` BREACH 1 (`DoXbjt…`, new today); auto-review should clear it

Filed by `rpc-daytime-monitor` (cloud), first tick of 12-29. Read-only.

## The one finding

- **Source:** `rpc_ops_snapshot()` → `trust_health_breaches = ["candy_house_wallet_candidates"]`, value 1 (breach at 1).
- **Row:** `candy_house_wallet_candidates.wallet_address = DoXbjtCTPFKzLzhcydaYLEQTMA12H8bgjuqGKiCwzPEq`, 571 census rows, all new in 7 d, `first_seen` 3:57 AM PT 12-29, `computed_at` 7:49 AM PT 12-29 (the job 1014 morning refresh).
- **Why it is still red:** the last `Candy wallet auto-review` GHA run was 4:20 AM PT 12-29 (success). It read the candidate table as of the 7:49 PM PT 12-28 refresh, which did not hold this wallet yet. So no review has seen it.
- **Risk:** low. Same shape as the 15 wallets reviewed since 12-11 (571 rows ≈ the 541/573/568-row migrations into customer wallets). The arm is the guard working.
- **Suggested action:** none unless it survives. The next auto-review run (scheduled `11 4,16 * * *` UTC; recent runs landed about 8 h late, at ~4:20 AM/PM PT) should write a `collector` row if the trace matches `auto-collector-v1`, and the 7:49 PM PT refresh then retires it. If the arm is still red on the 12-30 8:30 AM PT tick, the script left it for a person: read that run's printed reasons and do the hand trace.

## Everything else this tick (not filed)

- Security 4/4 clean; `stalled_pipelines` []; `check_pgcron_recent_failures()` []; sentinel TS UUID 48 h = 0; `ts_uuid_dupes_created_24h` = 0.
- Cross-collection refresh: step1 3:02 AM PT and step2 3:35 AM PT 12-29 both succeeded; cohort mat 585 rows.
- CI: HEAD `2396980` 8 success / 13 skipped; the only failure on `main` in the last 60 runs is vitest shard 4/4 at 11:21 PM PT 12-28 (`3f9ca6b6`), already followed by green commits. Latest READY production deploy is `f9f3af49`; the five newer commits are docs-only and were CANCELED by `ignoreCommand` as designed.
- Only two dashboards are live since the 12-26 retirement (`rpc-live-health`, `rpc-deploys-and-cost`); all 22 tables/views they name and `get_pipeline_alerts` exist.
- First positive control read 12 of 13 active sessions in IO wait; a re-read a minute later found 2 active sessions. Vercel showed scattered 8 s read timeouts in the last 6 h (MFL listing board 15, others 1–2 each), the class already filed 12-27. Symptom only: re-measure in a quiet window before reading anything into it.
- `pg_net_http_408` / `_429` (1 each, Aptos GraphQL) and the Atlas 403 info rows are the known base rate.
