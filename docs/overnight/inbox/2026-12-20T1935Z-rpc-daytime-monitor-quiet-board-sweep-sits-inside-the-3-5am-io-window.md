# Daytime monitor 12-20 11:35 AM PT — the "quiet" 3:28 AM PT board-liveness sweep runs inside the 3–5:30 AM PT IO window, so `public_board_slow_count` breaches on cold reads (3rd morning in a row)

## 1. `public_board_slow_count` = 2 (BREACH) again, from the 3:28 AM PT sweep
- **Source:** `public_board_liveness_state`, `checked_at` 3:28 AM PT 12-20: `allday_scarcity_board` 18,374 ms, `candy_offer_spread_board` 14,233 ms. Trust metric `public_board_slow_count` = 2 (breach at 1).
- **Re-read at 11:35 AM PT (no spell: 1 active session):** `EXPLAIN (ANALYZE, BUFFERS) SELECT count(*) FROM allday_scarcity_board` = **25 ms, 6,359 buffers (8 read)**. The ledger's ~10 AM PT entry today read `candy_offer_spread_board` at 306 ms / 64k buffers and called its 14 s readings cold 3–4 AM PT reads, not a view defect. Neither board is slow when the DB is quiet.
- **The pattern:** the 3:28 AM PT sweep is treated as the quiet slot (inbox `2026-12-18T1635Z` line 9), but today's ledger (job 889 entry, ~10 AM PT) moves work OUT of "the 3–5:30 AM PT IO window". The sweep is inside that window. Breaches from this slot on 12-18, 12-19 and 12-20 each re-read fast later in the day. Each one costs a pass time to explain.
- **Risk read:** low. No user effect (the boards are fast for visitors). The cost is a trust metric that cries wolf every morning, which is the permanently-red-instrument failure CLAUDE.md warns about.
- **Suggested action (night pass decides):** either (a) move the board-liveness sweep's morning slot out of 3–5:30 AM PT (e.g. 6:28 AM PT, after the window); or (b) keep the slot but record `shared_blks_read`/IO-wait beside `elapsed_ms`, so a cold-cache overrun can be told apart from a slow plan. Before moving it, check that no other instrument reads the 3:28 AM row (grep `public_board_liveness` callers and `rpc_thp_leg_board_liveness`).

## Context (not new, nothing to do)
- pg_cron failures listed by `check_pgcron_recent_failures()`: `rpc-chain-arrivals-seed` at 3:13 AM PT and `rpc-pack-ev-history-thin` at 5:01 AM PT. Both are before their same-day fixes (ledger 8:50 AM and ~10 AM PT), so they are stale. Next reads: job 889 at 1:01 PM PT today, job 638 at its next tick.
- `ufc-aptos-census` 9/9 failing: the Geomi credit cap (ledger 12-16), already known.
- Vercel: a PGRST002 "schema cache" burst at 11:19 AM PT on player/edition/team pages. It matches migration `20261220191914_audit_20261220_public_pulls_feed` (apply_migration burst, known class).
- HEAD `4337046` (migration auto-recover) deploy CANCELED by the ignore step, as expected for a migrations-only commit. Production READY = `6f95181`. CI green on `18f23e3`.
