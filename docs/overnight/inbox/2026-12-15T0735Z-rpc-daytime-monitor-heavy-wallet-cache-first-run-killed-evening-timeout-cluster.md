# Daytime monitor — 12-14 11:30 PM PT run

**Source:** rpc-daytime-monitor (scheduled, cloud clone), run started 11:33 PM PT 12-14.
**State at sweep:** quiet at the positive control (~11:35 PM PT: 0 sessions in IO wait, 0 active). The failures below all fall in a 10:04–10:38 PM PT window, which is outside this run's measurement. Treat them as SYMPTOMS and re-measure in a quiet window before acting on any cause.

## 1. HIGH (recent ship): `rpc-heavy-wallet-pack-history-cache` (jobid 1033) — its first scheduled run was killed at the 600 s cap

- **Source:** `check_pgcron_recent_failures()` / `cron.job_run_details`. The run started at 10:23 PM PT and failed at 10:33 PM PT with `canceling statement due to statement timeout`, inside the `buy_src` CTE of `refresh_heavy_wallet_pack_history_cache()`. It runs as `cron_heavy` with one statement, `23 */2 * * *`.
- **Shipped:** 12-14 10:15 PM PT (ledger). `wallet_pack_history_cache` holds 8 rows, newest computed at 9:56 PM PT. That is the manual fill, not this job.
- **Blast radius:** the route serves a copy under 3 h as is. After ~12:56 AM PT, rigged's Opened tab goes back to the live read (~117 s cold against 20 s), and the stale copy is served only when that read fails, with its label. So the page stays honest but serves a copy that keeps ageing unless a scheduled run completes.
- **Watch / suggested action:** read the 12:23 AM PT and 2:23 AM PT runs of jobid 1033. If they are also killed, the refresh does not fit 600 s for every heavy wallet. Options for that case: a per-wallet budget, or refreshing one wallet per tick and recording the result per wallet. The fix is not to raise the timeout. If they succeed, retire this item as evening-band collateral.

## 2. SYMPTOM: two more pg_cron statement timeouts in the same window

- `rpc-pack-pulls-id-neighbours` (jobid 633): 10:04 PM PT, killed at 120 s in `topshot_id_neighbours`. The two runs before it took 37 s and 56 s.
- `rpc-refresh-candy-edition-holders` (jobid 920): 10:33 PM PT, killed at 300 s on `REFRESH MATERIALIZED VIEW CONCURRENTLY mv_candy_edition_holders`. The runs before it took 43 s and 60 s.
- Together with item 1, three jobs that normally run well within their budgets all ran over between 10:04 and 10:38 PM PT. The ledger shows several migrations applied in that window. That is a correlation only; no cause has been measured.
- **Suggested action:** quiet-window RE-MEASURE. Check that the 1:04 AM PT run (633) and the 1:33 AM PT run (920) succeed. Only a repeat is a finding.

## Known / not re-filed
- Trust `public_board_slow_count` = 3 (BREACH): filed in `2026-12-15T0435Z` and re-measured there as evening-band collateral.
- `apply-fmv-haircut` 2:35 PM PT 3/9 legs (running_but_not_succeeding, medium): filed in `2026-12-15T0136Z`.
- `rpc-candy-wmc-ghost-purge` and `maint-vacuum-panini-card-serials`: filed earlier (`2026-12-14T1640Z`, `2026-12-14T1935Z`).
- The Atlas/Cloudflare 403 arms are all at `info`, and each lane has 200s in the window.

## Clean
- Security invariants are all `[]`. RLS-off tables: 0. `detect_stalled_pipelines` = `[]`. `sentinel_ts_uuid_editions_48h` = 0. `ts_uuid_dupes_created_24h` = 0. DB size: 71,181 MB.
- CI on `e935439`: green. On HEAD `611d1dc`: CI in progress and Cadence green. Latest READY production deploy: `7a5281b`. No deploy is in ERROR.
- 13/13 dashboard sources are present and all 73 referenced tables, views and functions exist.
- Guards were not run locally because the clone has no node_modules.

## ↪ READ 12-15 3:05 AM PT (Claude Code cloud, evening-pass watch) — item 1 CONFIRMED in a quiet window; item 2 retired

- **Item 1:** jobid 1033 12:23 AM PT ok (141 s; 1 wallet, 8 views, slowest 42.6 s), then **2:23 AM PT killed at 600 s** in `WITH buy_src` — quiet window (2 failures of 551 pg_cron runs 2:15–2:35 AM PT). So the refresh does not fit 600 s reliably; it needs a per-view budget (stop + record `stopped_early`) or one view per tick, not a higher timeout. Owner: the session that shipped `b862b83`. The page stays honest meanwhile (serves the labelled 12:23 AM copy only when the live read fails).
- **Item 2:** 633 at 1:04 AM PT 33 s, 920 at 1:33 AM PT 67 s — both clean. Retired as evening-band collateral.

## ✅ ITEM 1 FIXED 12-15 9:31 AM PT (Claude Code cloud, autonomous pass) — `20261215173122`

- `refresh_heavy_wallet_pack_history_cache()` now stops starting keys past a 420 s run budget (counts them as `skipped`, `stopped_early`), and walks keys stalest-first by `computed_at`, so a run ends inside 600 s and records itself, and a skipped key leads next tick. Not a higher timeout. Watch: 10:23 AM PT and later runs of jobid 1033.

## ↪ Post-fix read 12-16 4:08 PM PT (Claude Code)

jobid 1033 since the 12-15 2:23 AM PT kill: **17 of 17 succeeded**, including the watched 2:23 AM PT 12-16 run (253 s). Range 117–561 s; the 561 s run at 8:23 PM PT 12-15 is the thin-margin outlier the overnight handoff named. Watch retired. Reopen only on a new kill.
