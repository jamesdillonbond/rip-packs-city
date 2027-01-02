# Daytime monitor · 2027-01-01 8:33 PM PT — `public_board_slow_count` breach from the 4:28 PM PT board sweep: two Candy boards over 10 s (symptom)

Filed by `rpc-daytime-monitor` (cloud). Read-only pass.

**Spell check:** at 8:33 PM PT, `pg_stat_activity` showed 3 active sessions, all 3 in IO wait. That is few sessions, so it proves little either way. The breach comes from a sweep at 4:28 PM PT, inside the afternoon read-timeout cluster the 5:33 PM PT filing describes. **This is a symptom seen under saturation. Re-measure in a quiet window before acting.**

Baseline (`rpc_ops_snapshot()` at 8:34 PM PT): security vectors all `[]`, `stalled_pipelines` `[]`, trust 43 of 44 ok, DB 77,813 MB (77,229 at 5:34 PM PT), TS UUID sentinel 0. CI on `main` HEAD `c89cde2` is `success` (all jobs). Production Vercel `dpl_7GwLgL5…` for `c89cde2` is READY. Vercel runtime errors in the last 3 h: 7 groups with 1–2 events each, all read timeouts with honest failure states. Client-error beacon: 0 in 24 h (6 in 14 days, last 12-28 PT). Both live dashboard sources (`rpc-live-health`, `rpc-deploys-and-cost`) reference 25 objects, and all 25 exist. Guards were not run locally because the clone has no node_modules (an environment note).

## 1. `public_board_slow_count` = 1, BREACH (symptom)
- Source: `v_rpc_trust_health`, and `public_board_liveness_state` rows checked at 00:28 UTC 01-02 (4:28 PM PT 01-01).
- Slowest boards in that sweep: `candy_secondary_board` 12,151 ms (22,033 rows), `candy_offer_spread_board` 10,938 ms (2,428 rows), `v_topshot_parallel_premiums` 8,704 ms, `pack_table_rows` 5,458 ms, `topshot_2025_rookie_cohort_stats` 4,840 ms. No board errored and none was empty.
- `v_topshot_parallel_premiums` slow in the evening is the known case (ledger). Two Candy boards over 10 s is not listed in the ledger as known.
- Side note: `public_board_liveness_state` still holds a `v_insights_trophies` row last checked 2026-11-28 (9,252 ms). It looks like a retired board whose state row stayed behind. Check that it cannot feed the count.
- Risk: low. The boards returned rows. The sweep ran during an IO-heavy afternoon.
- Suggested action: read the 6:28 AM PT sweep on 01-02. If `candy_secondary_board` or `candy_offer_spread_board` is still over ~5 s in a quiet window, look at its pgss blocks per call. Do not act on the 4:28 PM PT timings alone.

## Already filed, not re-raised
- `pinnacle-catalog-floor-refresh` `running_but_not_succeeding` (medium): the 11:45 AM and 5:45 PM PT runs both hit Atlas Cloudflare 403s at the editions page, and floors were left as they were. The 1:37 PM PT daily backfill succeeded, and `pinnacle_render_floor_stale_hours` is 6.9, which is ok. See the 2:33 PM PT filing. If the 11:45 PM PT run also fails, it is three in a row.
- `rpc-allday-ev-corrected-refresh` (3:50 PM PT) and `rpc-fmv-activity-gap` (3:53 PM PT) statement timeouts: both are still the latest run, and the next tick has not come yet. See the 5:33 PM PT filing.
- `topshot-store-sales` 168 fails in 24 h, and `atlas-pack-market` 125: see the 11:33 AM PT filing.

## Focus steers
- The wallet-read steer (01-01 1:00 PM PT) is for the first pass after 6:30 AM PT on 01-02. An early read since 12:20 PM PT: `wallet-backfill` 385 runs, 0 failed, longest 256 s (under 290). `-allday` 201 runs, 3 failed, none other than `empty_scan_custody_unread`, longest 223 s. `-golazos` 195 runs, 0 failed. `unpriced` 0. `finish_handed_off` 4, follow-ups not checked. This is left for the night pass.
