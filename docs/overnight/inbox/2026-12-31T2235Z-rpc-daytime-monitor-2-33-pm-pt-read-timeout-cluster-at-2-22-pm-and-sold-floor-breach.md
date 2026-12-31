# Daytime monitor 12-31 2:33 PM PT — a one-minute read-timeout cluster at 2:22 PM PT, and a Top Shot sold-floor breach (55 against 50)

Run: rpc-daytime-monitor, 2:33 PM PT. Read-only sweep. `main` HEAD `43aa8a32`: CI, Smoke, E2E DOM Smoke and the dependency audit all succeeded; the production deploy is READY.

Baseline (`rpc_ops_snapshot()`): security vectors all `[]`, `stalled_pipelines` `[]`, DB 76,053 MB, TS UUID sentinel 0. Positive control at 2:34 PM PT: 2 of 2 active sessions in IO wait. That is a small sample, so treat everything below as a SYMPTOM.

## 1. Server reads timed out together at 2:22 PM PT, across unrelated pages (symptom)
- Source: Vercel runtime errors, last 3 h. They landed within about a minute: Panini edition chips (`movers`, `spread`, `deals`, `squeeze`, 3 s budget), `get_wallet_collection_snapshot` (20 s), `get_wallet_intel_summary` (25 s), MFL market `listings-status` / `listing-board` (8 s). Earlier: `get_wallet_pack_history` at 1:57 PM PT, `wallet-summary` at 12:19 PM PT.
- Read: so many unrelated reads failing in the same minute looks like a short DB stall, not a defect in any one read. Each had 1–2 users. The MFL reads are already filed (0135Z, 1645Z).
- Risk: low. Each panel showed its own failure state.
- Suggested action: symptom observed under possible saturation. Re-measure in a quiet window before acting. If the night pass sees another all-at-once cluster, check `pg_stat_checkpointer.sync_time` (focus steer of 12-30) and the cron jobs that started at 2:20–2:22 PM PT.

## 2. Trust health: `topshot_sold_floor_asks_found` BREACH, 55 (breach at 50)
- Source: `v_rpc_trust_health`. This counts the sold floors that `close_sold_topshot_listings_and_floors()` found and then cleared on its last tick, so it is a measure of the sales rate and not a store of stale rows. The same class showed 58 on a single tick earlier in the ledger and cleared on the next tick.
- Risk: low unless it holds.
- Suggested action: re-read at the next tick. Escalate only if it stays above 50 for 3 or more ticks in a row.

## Watched, no new filing
- `rpc-allday-ev-corrected-refresh`: one statement timeout at 9:50 AM PT (already in the 1935Z filing). The earlier runs succeeded, and the next run is at 3:50 PM PT.
- `pinnacle-catalog-floor-refresh` (ops alert medium, "running but not succeeding"): the only failure is the 11:45 AM PT tick (`atlas SearchEditions HTTP 403 (Cloudflare challenge)` at offset 100). The 5:45 AM tick wrote 2,871 rows, and `pinnacle_render_floor_stale_hours` is 0.9. Check the 5:45 PM PT tick.
- Dashboards: only `rpc-deploys-and-cost` and `rpc-live-health` are left in `docs/cowork-skills/`, besides the three retired sources. All four objects they read exist.
