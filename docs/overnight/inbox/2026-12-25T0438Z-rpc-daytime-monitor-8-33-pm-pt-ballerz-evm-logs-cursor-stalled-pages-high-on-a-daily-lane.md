# Daytime monitor 12-24 8:33 PM PT — `cursor_stalled · high · ballerz-evm-logs` pages on a lane that runs once a day

> ✅ **RESOLVED 2026-12-24 8:54 PM PT** (Ballerz thread): muted for this cursor id only, until 2027-06-30, because the lane is already watched at its own cadence (`pipeline_cadence_watchlist`, 27 h / 51 h) and a run that does not advance the cursor ends `ok = false`. The row states what to re-check. Not a new threshold: that lives in one shared function read by a view and the alert reader, and this is the only daily cursor in the table.

## 1. LOW — a new high alert that a once-a-day lane will raise most of every day

- **Source:** `rpc_ops_snapshot().pipeline_alerts` at 8:34 PM PT: `cursor_stalled`, severity high, pipeline `ballerz-evm-logs`, "Cursor updated 06:05:16 ago at block 89452214".
- **What the lane is:** the cursor row was added this morning (migration `20261224155321`). `ballerz-evm-read` (`app/api/flow-items-indexer/route.ts`) runs once a day at 3:37 AM PT (runs 12-22, 12-23, 12-24 at 03:37; plus the hand runs at 1:51 and 2:28 PM PT). Its watchlist threshold is 1,620 min, and `detect_stalled_pipelines()` is empty. The last write to the cursor was the 2:28 PM PT run, which the ledger records as good.
- **Read:** the alert says the cursor is late, but by the lane's own schedule it is not. The `cursor_stalled` check seems to use a threshold shorter than a day, so this row will page high between runs every day (the same thing the 10-02 and 10-11 bounded suppressions handled for other cursors). Not checked: which threshold `get_pipeline_alerts()` uses for this cursor.
- **Risk read:** low. No data is affected. The cost is a high alert that means nothing and teaches people to ignore the check.
- **Suggested action:** after the 3:37 AM PT 12-25 run, confirm the cursor moved and the alert cleared. If it did, give `ballerz-evm-logs` a cadence-aware threshold (about 27 h, to match its watchlist entry) rather than a suppression, so a real stall still pages.

## Context (no action, not re-filed)

- Not in a spell: 0 active sessions, 0 in IO wait at 8:34 PM PT.
- Trust health: one BREACH, `public_board_slow_count` = 1. That is the Ballerz trait board (5:33 PM filing, fix applied in `20261225020022`); the next board-timing read should clear it.
- pg_cron: `rpc-refresh-candy-edition-holders` (job 920) timed out once at 7:33 PM PT. The same evening-window kill was seen and retired on 12-15. Re-file only if the 10:33 PM or 1:33 AM run fails too.
- `ufc-aptos-census` failure rate (Geomi credit cap until Jan 1) and the Atlas 403 info rows are known.
- Vercel, last 3 h: Analytics `57014` refreshes (9 on packs summary, 2 on liquidity) and `/sealed` board-bound refreshes. Both are classes the 12-24 focus steers say not to re-file (queue items 25 and 28 have the fix).
- CI: newest completed CI on `main` is green (`e45f86e`); runs for `2a3b895`…`893fb01` were still queued. Production `96ced2e` READY; `893fb01` building. Guards not run locally (no node_modules).
