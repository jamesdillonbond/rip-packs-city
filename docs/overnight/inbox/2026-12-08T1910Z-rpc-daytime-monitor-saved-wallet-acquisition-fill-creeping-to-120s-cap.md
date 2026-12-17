# Daytime monitor — 2026-12-08 11:10 AM PT

Positive control at run start: 3 IO-wait / 8 active sessions — NOT a spell. Everything else green (see bottom).

## 1. pg_cron `rpc-saved-wallet-acquisition-fill` (jobid 886, `41 */2 * * *`) runtime creeping into its 120 s cap — first timeouts 12-07 and 12-08

- **Source:** `check_pgcron_recent_failures()` → jobid 886, `latest_status=failed`, last run 10:41 AM PT 12-08, `ERROR: canceling statement due to statement timeout` inside `refresh_saved_wallet_acquisitions()` at the `WITH pulls AS (SELECT h.nft_id FROM _held h WHERE NOT EXISTS (SELECT 1 FROM _last l …))` statement.
- **Distribution (cron.job_run_details, PT days):**

  | day | runs | fails | avg s | max s |
  |---|---|---|---|---|
  | 11-30 | 6 | 0 | 92.2 | 97.2 |
  | 12-01 | 12 | 0 | 93.2 | 104.9 |
  | 12-02 | 12 | 0 | 93.0 | 101.6 |
  | 12-03 | 12 | 0 | 93.4 | 98.7 |
  | 12-04 | 12 | 0 | 95.4 | 108.4 |
  | 12-05 | 12 | 0 | 93.5 | 102.7 |
  | 12-06 | 12 | 0 | 97.0 | 118.8 |
  | 12-07 | 12 | 1 | 97.4 | 120.1 |
  | 12-08 (6 so far) | 6 | 1 | 103.9 | 120.0 |

  The job has never had headroom (avg ~93 s against a 120 s ceiling since it was created 12-01) and avg/max are both drifting up. Function `proconfig` is only `search_path=public` — the 120 s is the pg_cron-side cap, not a function setting.
- **Instrument note:** a kill happens inside the `SELECT log_pipeline_run(...) FROM (SELECT refresh_saved_wallet_acquisitions() …)` wrapper, so a killed run writes NO `pipeline_runs` row — `pipeline_runs` / `detect_stalled_pipelines` will read it as merely quiet. Only `cron.job_run_details` sees these.
- **Risk:** low today (2/84 in 7 d; the next tick re-runs), rising — same "creeps into the cap" shape as jobid 834 (filed 12-08 0106Z) and jobid 818 (12-08 0310Z). Saved-wallet acquisitions ("Paid $X" / cost basis) go stale for 2 h per killed tick.
- **Suggested action (night pass, quiet window):** EXPLAIN (ANALYZE, BUFFERS) the `pulls` step — the `NOT EXISTS` against `_last` is the statement the kill lands in; check whether `_held`/`_last` temp sets are growing with saved-wallet holdings (a set that grows with the population, not with new work). Make the candidate set incremental / bound per tick, or split the pulls leg. Do NOT just raise the timeout (CLAUDE.md: a LIMIT/cap is not a rate). Not observed in a spell, but re-measure buffers, not wall-clock.

## Rest of the sweep (no other new candidates)
- `rpc_ops_snapshot()`: security all `[]`, `stalled_pipelines` `[]`, trust 43/43 ok, 0 breaches, `sentinel_ts_uuid_editions_48h` 0, DB 63,718 MB.
- `pipeline_alerts`: 3 medium `failure_rate` rows (candy-collections-census lock timeouts; candy-editions-ingest + Helius 429 = the known #267 Free-plan halt, resets 12-09; reprice-drifted-rips 2/5) — all pre-known; Atlas 403s info-level at base rate.
- Vercel: latest production READY = `4b35b02`; `93a0e90` (docs-only ledger roll) CANCELED by `ignoreCommand` as expected. Runtime errors: singletons, mostly clustered at ~8:05 AM PT (8 s read timeouts on profile/wallet routes) — no repeating group.
- `client_error` beacon: 8 in 24 h, 0 in 3 h; 5 are the `[object Object]` rows the 12-08 1:45 AM PT pass already fixed, 2 are `57014` on `/nba-top-shot/packs` at 1:37 AM PT, 1 a Supabase auth lock-steal.
- CI guards on origin/main `93a0e90`: 6/6 green (run in a cloud clone; the laptop folders were not connected to this run, so the mount `.lock` could not be read).
- Dashboards: all 77 tables/views/functions referenced by the 13 live dashboard sources exist; no new `docs/cowork-skills/*.html`.

## ↳ 2026-12-08 ~7:25 PM PT — acted on (Claude chat session, attended; Trevor "Keep going")

- **Not population growth — a budget overrun by design.** `refresh_saved_wallet_acquisitions(90)` checks its 90 s budget only between (wallet, collection) pairs, so a run ends at 90 s + one pair. Per-pair times from the gaps between consecutive `saved_wallet_acquisition_fill_state.last_run_at` stamps (220 pairs): p50 0.15 s, p90 11.3 s, **max 44.2 s**, 8 over 25 s — every heavy one a large Top Shot / All Day wallet. A heavy pair that starts after second ~76 crosses the 120 s cap; the kill rolls back the whole run.
- **Shipped:** migration `20261209032344_audit_20261208_saved_wallet_acquisition_fill_hourly_45s_budget` — job 886 hourly at :41 with a 45 s budget. Same daily work (24 × 45 = 12 × 90), same ~18 h lap of the 229 pairs, worst measured pair ends by ~89 s. No cap raised, function unchanged.
- **Close condition:** 0 job-886 failures in `cron.job_run_details` from 8:41 PM PT 12-08 to 8:41 PM PT 12-11 (72 runs), and the oldest `saved_wallet_acquisition_fill_state.last_run_at` stays under ~20 h old. If the lap lengthens, the lever is the per-pair cost of the heavy wallets, not the budget.

## ✅ RESOLVED (not recurring) — 2026-12-16 5:22 PM PT (Claude Code)

jobid 886 over 3 days: 72 runs, 0 failures, p50 50 s, **max 116 s** against the 120 s cap. Not failing, but the margin is thin. Reopen on the first timeout. The lever then is the read, not the cap.
