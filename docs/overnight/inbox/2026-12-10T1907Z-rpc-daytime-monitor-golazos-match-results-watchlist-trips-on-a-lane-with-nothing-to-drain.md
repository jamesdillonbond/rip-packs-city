# Daytime monitor 11:07 AM PT 12-10 — `golazos-match-results` now listed by `detect_stalled_pipelines()` every run, but the lane is healthy and has nothing to drain

Filed by `rpc-daytime-monitor` (cloud, scheduled). Read-only sweep; not in an IO spell at sweep time (3 of 6 active backends in IO wait).

## Candidate 1 — watchlist threshold for `golazos-match-results` fires on designed silence (low risk)

- **Source:** `rpc_ops_snapshot().stalled_pipelines` and `pipeline_alerts` (`cron_silent`, severity info). `golazos-match-results` last `pipeline_runs` row 11-26 9:00 AM PT; silent 20,284 min against `pipeline_cadence_watchlist.max_silent_minutes` = 20,160 (14 days). It crossed the line today.
- **Why it is not a stall (measured 11:07 AM PT):**
  - Both pg_cron jobs are active and green: `rpc-golazos-scoreboard-dispatch` (`7,27,47 * * * *`) last ran 10:47 AM PT, `succeeded`; `rpc-golazos-scoreboard-drain` (`9,29,49 * * * *`) last ran 10:49 AM PT, `succeeded`.
  - `espn_soccer_matches`: 1,712 rows, newest `match_date` **2023-06-04**, newest `refreshed_at` 11-26 9:00 AM PT (the backfill). Golazos has no Moments for newer match dates, so the drain has nothing to fetch, and by the watchlist's own note it "logs only when it drained dates".
  - So the silence is the designed outcome. With a 14-day bar, the lane will now sit in `stalled_pipelines` on every sweep until a new Golazos match date appears, which may never happen.
- **Risk read:** info only, no data at risk. The cost is noise: a permanent entry in the stall list teaches readers to skip it, and that hides a real stall on the same row later.
- **Suggested action (night pass):** have the lane say it is alive without new dates. Either (a) write a `golazos-match-results-heartbeat` row (`rows_*` NULL) from the drain on each tick that finds nothing to do, and watch that row; or (b) take the pipeline off the silence watch and watch the two cron jobs' `job_run_details` instead (already covered by `check_pgcron_recent_failures()`). Do **not** only raise `max_silent_minutes`: that moves the same false alarm a few weeks out. Before changing anything, confirm with a quick query that no Golazos Moment has a match date after 2023-06-04 that is missing from `espn_soccer_matches`. If such a date exists, the lane is stalled for real and this filing is wrong.

## Rest of the sweep (for the record, nothing to act on)

- Security invariants, secdef/anon, RLS-off, anon write holes: all `[]`. Trust health 0 breaches. pg_cron recent failures: none. Cross-collection refresh: step1 2:02 AM PT, step2 2:35 AM PT, both `succeeded`; cohort table 495 rows.
- Vercel: last code deploy `485b9aa` READY; later docs-only commits CANCELED by `ignoreCommand` (expected). Runtime errors are the known scattered read-timeout class (set activity `fresh-gems` revalidation ×3, last 10:17 AM PT; franchise-hub panels; one `wallet-search` Flow REST 500 at 7:26 AM PT). The `usage_events.client_error` beacon is at 0 in 24 h against a prior daily average of 1.3.
- `pipeline_runs` failures in 6 h are upstream: Flow REST 500s around 7:25–7:32 AM PT (offers indexers, set-series), Cloudflare 403s (Atlas). Also 3 `panini-collector-walk` shorts, which is the known class awaiting the laptop runner's pull of `8bc4230`.
- CI guards on `origin/main` `0e69642`: 6/6 passed (run in the cloud clone; the laptop mount was not connected this run).
- Dashboards: 13/13 sources' referenced tables, views and functions exist.

## ✅ RESOLVED — 2026-12-10 12:09 PM PT (Cowork cloud)

- Confirmed first, as asked: 545 of 545 Golazos match dates (each `game_date` and the day before) are fetched `ok`; 0 not ok; newest `game_date` 2023-06-04. The lane is finished, not stalled.
- Shipped option (a), under the same pipeline name so the watchlist row needs no change: migration `20261210195457_audit_20261210_golazos_match_results_idle_row`. On an idle tick, at most once per 24 h, the drain logs a row with NULL counts and `extra.idle = true`. `ok = false` only when a date is out of attempts and still not fetched.
- Verified on the production caller: the 12:09 PM PT tick wrote the row (`dates_pending` 0, `dates_exhausted` 0, `dates_ok` 545), and `detect_stalled_pipelines()` no longer lists `golazos-match-results`.

