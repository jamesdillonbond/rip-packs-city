# Daytime monitor, 5:05 PM PT 12-10: the evening IO spell is back at the same hour as 12-09; espn-search-crosswalk crosses its silence line while its cron is green

Filed by `rpc-daytime-monitor` (cloud session; the laptop device shell had no connected folders this run, so `docs/overnight/.lock` on the mount could not be read. CI guards ran in a fresh cloud clone at `df489f7`).

**Positive control (§1c):** at ~5:04 PM PT, 11 sessions in IO wait against 9 active. That is a spell. Probing stopped there. Nothing below names a cause.

## 1. Evening statement-timeout cluster, second evening in a row at about the same hour (SYMPTOM)

- `pipeline_runs`, last 6 h: statement timeouts on `refresh_wmc_fmv_changed` (3), `pinnacle-metadata-backfill` (2), `lock-check-batch` (2), `candy-sales-buyer-paid`, `check-alerts`, `pack-metrics-snapshot`, `sold-pack-pull-seed`, `sold-container-open-search`; one `wallet-backfill` lock timeout (3 chunks, 600 rows). Most are between 4:05 and 4:22 PM PT; the rest are 4:54 to 5:03 PM PT.
- pg_cron (`check_pgcron_recent_failures`): `rpc-pack-pulls-id-neighbours` 2 of 8 failed (last 4:29 PM PT, `topshot_id_neighbours` statement timeout); `rpc-pack-rip-backfill-eligible-refresh` 1 of 12 (4:14 PM PT, statement timeout). No logic errors.
- Vercel runtime errors, same windows: entity-section statement timeouts on Top Shot sets `fresh-gems`, `run-it-back-origins`, `level-up`, series `series-4`, player `shai-gilgeous-alexander`; All Day sets `spark-of-greatness`, `genesis`; Pinnacle `palm-garden-inklings`; franchise panel `minnesota-timberwolves` past its 10 s bound (5:00 PM PT); `/insights/serial-premiums` and `/insights/topshot-pack-market` initial fetch past 8 s (5:02 PM PT); `/api/wallet-summary` 20 s (4:30 PM PT). Each count 1–3; the panels fail honestly.
- Last evening's filing (`2026-12-10T0108Z`) recorded the same shape at 4:20 to 5:07 PM PT on 12-09. Two evenings at about the same hour is worth a quiet-window comparison, not a conclusion. A migration (`20261211002549`) was applied at about 4:25 PM PT today, inside the window; the 4:05–4:22 cluster came before it.
- **Suggested action:** quiet-window RE-MEASURE only. Compare the 4:00–5:10 PM PT minutes of 12-09 and 12-10 against `cron.job_run_details` (which heavy jobs start in that window, read from `cron.job.command`) and against `pg_stat_statements` blocks per call. Do not attribute this to today's ships (UFC Hype analytics, candy-editions-ingest retry, seeded-stats gate) on this reading.
- Risk: user-facing panels go empty with an honest error for a few minutes; no data lost.

## 2. `public_board_slow_count` BREACH = 4 in the precompute; the live state shows one slow board (SYMPTOM, known class)

- `v_rpc_trust_health` (precompute, max age 9.4 h) reads `public_board_slow_count` 4 (breach at 1). `public_board_liveness_state` at its 4:28 PM PT sweep shows one board over its line: `v_topshot_parallel_premiums` 18,128 ms against `max_ms` 9,100 (5,509 rows, no error).
- Same view, same class as the 12-09 10:28 PM PT reading in the ledger (12.6 s). The board is snapshot-backed.
- **Suggested action:** re-read after the next quiet-hour sweep (about 3:28 AM PT). If the view is still over its line in a quiet window, measure it with EXPLAIN (ANALYZE, BUFFERS) before any change.

## 3. `espn-search-crosswalk` past its 2,133-min silence line while pg_cron job 839 succeeds every 10 min (likely designed idle silence; verify)

- Newest `espn-search-crosswalk` row: 4:56 AM PT 12-09 (6 runs, all ok, since 12-07). Silent 2,168 min at 5:04 PM PT.
- pg_cron `rpc-espn-search` (jobid 839, `6,16,26,36,46,56 * * * *`, `select public.espn_search_tick()`) is active; its last run, 5:06 PM PT, `succeeded`.
- Hypothesis, not measured: the tick logs a `pipeline_runs` row only when it drains or dispatches, so an empty queue is silent. That is the same shape as `golazos-match-results`, fixed today by `20261210195457` with one idle row a day.
- **Suggested action:** read the live `espn_search_tick()` / drain body (`prosrc`) and the queue depth. If the queue is empty and the function only logs on work, apply the Golazos idle-row pattern (one `extra.idle = true` row per 24 h) rather than raising `max_silent_minutes`.
- Risk: low; info severity on the watchlist today.

## 4. `backfill-offer-fill-sales` (GHA `offer-fill-backfill.yml`) silent since 12:37 AM PT 12-10 (info)

- 15 runs, all ok, 12-08 12:41 AM PT to 12-10 12:37 AM PT, then nothing for about 16 h (threshold 963 min). The repo-wide `gha-schedule-heartbeat` landed at 4:35 PM PT and `gha-schedule-watchdog` reads ok, so GitHub is delivering some schedules.
- Known class (GitHub per-workflow delivery, R61). **Suggested action:** read the workflow's recent runs in the Actions tab. File only if it is still silent after the night pass, or if the GitHub API shows the schedule disabled.

## Everything else this run (healthy)

- `rpc_ops_snapshot`: security all `[]`; `sentinel_ts_uuid_editions_48h` 0; `ts_uuid_dupes_created_24h` 0; DB 67,135 MB; trust: one breach, the one above. Pipeline alerts: `ownership-onchain-walk` and `panini-team-walk` medium failure rates (known); the rest are info-level Atlas/Cloudflare 403 tails and the designed `no nft` 400s, every one within its escalation rule.
- Vercel: production `b69fb3b` (code) and `80e9624` READY; `df489f7` (migration + ledger) CANCELED by the ignore rule, as expected.
- CI guards on `df489f7`: 6/6 passed.
- Dashboards: all 72 objects referenced by the 13 live sources exist. No new `docs/cowork-skills/*.html` (16 files = 13 live + 3 retired).
- FMV HIGH+MEDIUM: Top Shot 7,351; All Day 1,655; Pinnacle 685; Panini 26,154; Candy 140; Golazos 4; UFC 0.
