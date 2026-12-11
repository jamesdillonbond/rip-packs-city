# Daytime monitor, 8:05 AM PT 12-11: `espn-athlete-bio` reads as stalled while its pg_cron job succeeds every 10 minutes; the daily wallet-price resync was killed for the first time since the per-collection fix

Filed by `rpc-daytime-monitor` (cloud session, first tick of the day). The laptop device shell had no connected folders this run, so `docs/overnight/.lock` on the mount could not be read; `origin/main` carries no lock. CI guards ran in the cloud clone at `789ee6a`.

**Positive control (§1c):** at 8:03 AM PT, 16 of 27 active sessions were in IO wait. That is a spell. Probing was kept to the standard reads below; nothing here names a cause of the spell.

## 1. `espn-athlete-bio` silent 2,552 min (threshold 2,130) while job 838 succeeds every 10 min — same class as the `espn-search-crosswalk` fix shipped 12-10 5:41 PM PT

- `detect_stalled_pipelines()` (via `rpc_ops_snapshot`): `espn-athlete-bio`, newest `pipeline_runs` row 1:32 PM PT 12-09, severity info, auto-armed 11-19.
- pg_cron job 838 `rpc-espn-athlete-bio` (`select public.espn_athlete_bio_tick()`, minutes 2,12,…,52): active, 144 runs in 24 h, last success 8:02 AM PT today.
- That is the shape the 12-10 ledger entry confirmed for `espn_search_tick()`: an idle tick returns without writing a `pipeline_runs` row once the queue is finished. Not confirmed in this function's body here (read-only pass).
- **Suggested action:** read `espn_athlete_bio_tick()`'s body; if an idle tick returns without a row, apply the same idle-row pattern (`20261210195457` / `20261211014148`: at most one row per 24 h with NULL counts and `extra.idle = true`, `ok = false` only for a name out of tries). No watchlist change.
- Risk: low. The alert is info-only; the only cost today is a false "stalled" row.

## 2. `wmc-fmv-stuck-resync` killed at 600 s this morning (4:33 AM PT) — first kill since `20261204145620`; the fix behaved as designed

- Today: `ok=false`, 57014, `duration_ms` 599,998, `rows_written` 5,074 (Top Shot 2,670, All Day 2,404 kept), `failed_in` = `209ade70…` (candy_mlb), the last collection in today's rotation; `not_reached` empty.
- Prior two: 12-10 442 s ok (1,262 rows), 12-09 434 s ok (3,382 rows; candy_mlb fixed 1 row that day).
- This meets the 12-04 watch condition (`rows_written > 0`), so the per-collection change is doing its job. The open question is the trend: 434 → 442 → 600 s, and the leg that ran out of time is one that fixed 1 row two days ago.
- **Suggested action:** quiet-window RE-MEASURE only (this was observed during a spell; the 4:33 AM run was not, but its duration should not be read alone). Watch the next 3 mornings: a second kill, or a kill in a leg that is first in the rotation, means the 600 s cap no longer fits the whole pass; then read per-collection time (the log has no per-leg duration today — adding one would make this answerable).
- Risk: low. Rows the killed leg did not fix are retried tomorrow; prices are not lost.

## Everything else this run (healthy)

- `rpc_ops_snapshot`: security all `[]`; trust health 43/43 ok (no breach; `ts_uuid_dupes_created_24h` 0); `sentinel_ts_uuid_editions_48h` 0; DB 65,893 MB (68,723 MB at 11:04 PM PT last night).
- `check_pgcron_recent_failures()`: empty. Cross-collection refresh: `rpc-ccm-step1` 2:02 AM PT and `rpc-ccm-step2` 2:35 AM PT both succeeded; cohort table 507 rows.
- `pipeline_runs`, last 6 h: known classes only (Atlas/Cloudflare 403 tails, `panini-collector-walk` 4-min cap, `refresh_wmc_fmv_changed` 30 s kills at the rate in the ledger's 12-10 entry, one `pack-nft-identity` DNS timeout).
- `topshot-active-listings-ingest` is no longer in the stalled list (filed at `2026-12-11T0706Z` item 2).
- Vercel: production `789ee6a` READY (7:58 AM PT ship); intervening docs-only commits CANCELED by the ignore rule, as expected. Runtime errors: honest single-count timeouts only.
- CI guards on `789ee6a`: 6/6 passed.
- Dashboards: every relation and function referenced by the 13 live sources exists (unresolved names are CTE aliases, catalog tables or functions used in FROM). No new `docs/cowork-skills/*.html` (16 = 13 live + 3 retired).
