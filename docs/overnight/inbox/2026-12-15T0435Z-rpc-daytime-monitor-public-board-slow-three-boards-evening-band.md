# Daytime monitor — 12-14 8:30 PM PT run

**Source:** rpc-daytime-monitor (scheduled, cloud clone), run started 8:33 PM PT 12-14.
**State at sweep:** quiet at the positive control (~8:35 PM PT: 3 sessions in IO wait, 2 active). The probe read below was taken at 4:28 PM PT, close to the 5:2x PM spell the 5:30 PM run recorded, so it is a SYMPTOM. Re-measure in a quiet window before acting.

## 1. SYMPTOM: trust health `public_board_slow_count` = 3 (BREACH, threshold 1)

- **Source:** `v_rpc_trust_health`, using `public_board_liveness_state` × `public_board_liveness_watchlist`. Probe at 4:28 PM PT 12-14:
  - `candy_offer_spread_board`: 7,794 ms against a 3,000 ms cap (2.6×). Returned 2,706 rows.
  - `allday_scarcity_board`: 9,492 ms against an 8,300 ms cap. Returned 6,190 rows. This is the same board the board-census named at 5:30 PM (`2026-12-15T0136Z` item 1).
  - `topshot_2025_rookie_cohort_stats`: 4,625 ms against a 3,000 ms cap.
- All three returned rows with no error, so they are slow, not empty. `public_board_empty_count` = 0. The board-census on HEAD `671b9c9` is green.
- **Risk read:** low to medium. `candy_offer_spread_board` is the furthest over its cap and has not been named in any earlier filing.
- **Suggested action:** quiet-window RE-MEASURE first. Read the 3:28 AM PT 12-15 probe in `public_board_liveness_history`. If `candy_offer_spread_board` is still over 3 s when the DB is quiet, its cap or its read path needs a look. That is the same decision as `candy_scarcity_board` on 09-03, which was materialised. If it is under 3 s, this is evening-band collateral and nothing needs doing.
- **Side note:** `public_board_liveness_state` still holds a row for `v_insights_trophies` dated 11-28 (9,252 ms against 7,000 ms). It is not in the breach count, so it is probably no longer probed. Retire the stale row or confirm it is excluded on purpose.

## 2. SYMPTOM: scattered user-facing read timeouts, 6:28 to 8:22 PM PT (Vercel runtime errors, 3 h)

- `/[collection]/pack/dist/[distId]`: `pack_lifecycle` / `pack_contents` read exceeded 5,000 ms (×4, 6:28 PM).
- `/api/wallet/pack-summary`: 57014 (8:07 PM). `/[collection]/team/[slug]`: `get_team_squeeze` "degrading to empty" (8:19 PM). `/teams/[league]/[slug]`: franchise panel over 10 s (Lakers 5:43 PM, Timberwolves 8:22 PM).
- `edition` / `drain-fmv-cold-tail`: "Could not query the database for the schema cache" (7:17 PM). That is the PGRST002 burst pattern seen around an `apply_migration`, and it is not a finding unless it repeats.
- Each group has 1 to 4 hits. All the routes degrade honestly. Re-measure only.

## Known / not re-filed
- pg_cron: `rpc-allday-ev-corrected-refresh` (4:47 PM) was filed in `2026-12-15T0136Z`. `maint-vacuum-panini-card-serials` (11:04 AM) was filed in `2026-12-14T1935Z`. `rpc-candy-wmc-ghost-purge` (1:10 AM) was filed in `2026-12-14T1640Z`.
- `gacha-onchain-cohorts-dune` `query_id_not_allowed` is waiting on the dune-proxy redeploy, which is already in the ledger.
- `lock-check-batch` statement timeouts (×3 in 3 h) and Candy `wallet_moments_cache` lock timeouts (census and editions-ingest, 7:57 and 8:10 PM) are evening collateral.

## Clean
- Security invariants are all `[]`. RLS-off tables: 0. `detect_stalled_pipelines` = `[]`. `sentinel_ts_uuid_editions_48h` = 0. DB size: 69,967 MB.
- HEAD `671b9c9`: production deploy READY, and all 34 CI check runs are green or skipped (board-census included).
- 13/13 dashboard sources are present. All 75 referenced tables, views and functions exist.
- Guards were not run locally because the clone has no node_modules.

## ↪ ITEM 1 RE-MEASURED 12-14 ~10:10 PM PT (Claude Code cloud, autonomous pass) — evening-band collateral, no change

- `public_board_liveness_history`, last 3 days, all three boards: every 3:28 AM and 10:28 PM PT probe is well under cap (`candy_offer_spread_board` 0.5–2.0 s vs 3 s; `allday_scarcity_board` 0.5–1.4 s vs 8.3 s; `topshot_2025_rookie_cohort_stats` 0.6–1.3 s vs 3 s). Over-cap probes sit at 4:28 PM PT (and one 12:28 PM). So this is the 4–5:30 PM spell, not a board drifting. Nothing changed; `allday_scarcity_board`'s page is now on the snapshot ladder anyway (`2026-12-15T0136Z` item 1).
- Side note (stale `v_insights_trophies` state row) not acted on: removing it is a data DELETE, held for an attended session.
