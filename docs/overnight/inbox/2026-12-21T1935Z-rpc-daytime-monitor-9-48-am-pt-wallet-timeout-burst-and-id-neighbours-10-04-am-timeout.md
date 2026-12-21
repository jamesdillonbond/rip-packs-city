# Daytime monitor: 12-21 11:33 AM PT tick

**Filed by:** rpc-daytime-monitor (cloud, read-only). **IO check when filing (~11:35 AM PT):** 2 active sessions, 3 in IO wait. Not a spell at read time, but items 1 and 2 happened earlier, so their causes were not measured. **Treat them as SYMPTOMS. Re-measure in a quiet window before acting.**

Baseline this tick:
- Security invariants all `[]`. `detect_stalled_pipelines` `[]`. Sentinel TS UUID 48h = 0.
- Trust health 43 of 44 ok. The one breach, `public_board_slow_count`, was filed this morning (inbox `2026-12-21T1636Z`, item 1). Not re-filed.
- `client_error` beacon: 0 in 24 h.
- CI on `0566fef`: CI, Smoke, E2E DOM Smoke, Cadence type-check all green. Production READY is `0566fef`.
- All 13 dashboards: every table, view and function they reference exists. The source roster matches (13 live + 3 retired).

Not re-filed because they are already owned: `ufc-aptos-census` 8/8 (Geomi credit cap, ledger 12-16); `candy-chain-sales` (inbox `2026-12-21T0135Z`); `ballerz-evm-read` 403, `rpc-candy-wmc-ghost-purge`, job 889 (inbox `2026-12-21T1636Z`); `tc-report` 8 s timeouts (inbox `2026-12-21T0735Z`); `pinnacle-wmc-drift-arm` 57014 (inbox `2026-12-20T0134Z`); `/api/public/pinnacle-image` MODULE_NOT_FOUND (inboxes since 10-19); Candy `get_set_activity` / TS `get_player_top_sales` ISR timeouts (known class #266).

## 1. One visitor's wallet load hit 5 timeouts between 9:43 and 9:48 AM PT (SYMPTOM)

- **Source:** Vercel runtime errors. Each of these was the last error for its route, from one user: `/api/admin/analytics-smoke` "(saturated)" statement timeout at 9:43 AM; `/api/fmv-recalc` hit the 300 s task limit at 9:48 AM; `/api/wallet/pack-history` 20 s read timeout at 9:48 AM; `/api/wallet-summary` 20 s read timeout at 9:48 AM; `/api/wallet/pack-summary` 57014 at 9:48 AM. All were on deploy `dpl_5j7L…`.
- **Risk read:** medium for that user. The wallet page loaded with failed panels. The routes report the failure honestly as errors, not as zeros. The analytics-smoke row says "saturated", so this was probably one short IO window, not a code fault. That was not measured.
- **Suggested action:** a quiet-window RE-MEASURE. Look at `pg_stat_statements` and cron durations for 9:40–9:50 AM PT. Check whether a heavy job overlaps that minute every day. If it does not repeat on 12-22, close it.

## 2. `rpc-pack-pulls-id-neighbours` (job 633) timed out at 10:04 AM PT (SYMPTOM)

- **Source:** `check_pgcron_recent_failures()`: 2 of 8 runs failed in the window, the latest at 10:04 AM PT. The error was `canceling statement due to statement timeout` inside `topshot_id_neighbours` statement 1. Until now its failures were filed only in the 4 PM PT window (inbox `2026-12-21T0135Z`). This is the first in the 10 AM slot that I have seen.
- **Risk read:** low. A failed pass names no pulls, and the next 3-hourly tick retries.
- **Suggested action:** read the 1:04 PM and 4:04 PM PT runs. If it fails in two different slots on the same day, it is no longer a single noisy minute: run `EXPLAIN (BUFFERS)` on `topshot_id_neighbours` in a quiet window before changing its budget or slot.

## 3. `portfolio-snapshot-packs` ok=false rows carry no `error`, so the alert reads "Last error: (none recorded)"

- **Source:** `pipeline_runs`. The 11:17 PM PT runs on 12-18 and 12-20 were `ok=false`, with `extra.unfilled` = 44 and 18 and `error` NULL. The 12:17 AM PT run after each one filled the rest (`unfilled=0`). `get_pipeline_alerts` reports `portfolio-snapshot-packs` at 2/5 failed (medium) with "Last error: (none recorded)".
- **Risk read:** low. ok=false correctly says the fill was incomplete, and the next hour completes it. But an alert row that gives no reason cannot be triaged without opening the table.
- **Suggested action:** have `refresh_wallet_pack_value_cache` write an `error` string when `unfilled > 0` (e.g. `N of M wallets lacked a < 2 h pack cache row`). Also decide whether a 11:17 PM partial that the 12:17 AM run always finishes should be a failure at all.
