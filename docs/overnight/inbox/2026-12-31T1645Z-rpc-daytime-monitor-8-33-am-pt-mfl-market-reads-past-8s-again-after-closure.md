# Daytime monitor 12-31 8:33 AM PT — MFL Market reads past 8 s again after the overnight closure

**Run state:** healthy. `rpc_ops_snapshot()` clean (security 0/0/0/0, stalled `[]`, trust 44/44 ok, sentinel 0, all six pipeline alerts at info), `check_pgcron_recent_failures()` empty, every CI run on `2a4fde3` green except Clock sweep (still in progress at 8:35 AM PT), latest code deploy `f4deb26` READY (tip `2a4fde3` docs-only, CANCELED by ignoreCommand as expected). Cross-collection refresh: step 1 at 2:02 AM and step 2 at 2:35 AM PT both succeeded, cohort table 545 rows. Client-error beacon: 0 in 24 h (7-day average 0.6 a day). Both live dashboards' 24 objects exist. Positive control at 8:35 AM PT: 0 of 1 active sessions in IO wait, so this is a quiet window.

## Candidate — MFL Market timed out again on two reads after inbox `2026-12-31T0135Z` was closed

- **Source:** Vercel runtime errors, route `/[collection]/market`:
  - `[flow-items/listing-board] read exceeded 8000ms`: one at 4:30 AM PT. The kept-read revalidation (`rpc-kept-read-mfl-listings-v1-["every-age"]`) failed at the same moment.
  - `[flow-items/mfl-player-catalog] read exceeded 8000ms`: three since 12-26, the latest at 7:19 AM PT today.
- **Why it matters:** the 1:10 AM PT overnight pass closed the listing-board filing because 29 gateway calls between 6 PM and 1 AM PT all stayed under 8 s (max 6.1 s). The 4:30 AM read went past 8 s after that window. The player-catalog read is a separate lane, and the 12-27 filing already named it.
- **Risk read:** low. Two users hit it, and the kept read means the board still serves its stored copy. I didn't check whether 4:30 AM or 7:19 AM fell in an IO spell, so this is a symptom, not a cause.
- **Suggested action:** re-read gateway call durations for both MFL reads from 1 AM to noon PT. If the 4:30 AM call is the only one over 8 s, leave the filing closed. If more calls ran past 8 s, or the catalog read keeps timing out, the catalog read is a candidate for the same index or stored-answer treatment as the listing board.

## Noted, not filed

- `wallet_held_pack_value` 57014 at 9:37 PM PT 12-30, before the 10:08 PM fix landed, so this is a stale pre-fix row. The overnight pass saw none after 10:04 PM.
- `atlas-pack-market` 25 and `topshot-store-sales` 11 failed runs in 6 h: the Atlas challenge base rate, already on the ledger.
- Guards were not run locally because the clone has no node_modules (an environment note).

## ↪ MEASURED 2026-12-31 9:30 AM PT (Claude Code) — listing board: leave closed · player list: cause found, the fix is a new index and waits for Trevor

Gateway durations, 24 h to 9:25 AM PT:

- **Listing board (`get_mfl_listing_board_v2`):** 99 calls. The 4:30 AM PT call (10.2 s) is the only one past 8 s since the 5:05 PM fix window ended at 5:32 PM. By this filing's own test it stays closed.
- **Player list (`get_mfl_player_catalog`):** 5,271 calls, average 0.4 s, 17 past 5 s, 4 past 8 s (9:34 and 9:35 PM on 12-30, 7:19 and 9:09 AM on 12-31).
- **Cause:** the list walks `mfl_player_facets_rating (overall DESC, nft_id)`, which holds neither position nor age, so a filtered search opens the table row of every Player it passes. Goalkeepers aged 20 or under, third page: 5,118 rows opened to show 51, 4,457 of the read's 4,923 blocks. On a busy disk that is what passes 8 s. The name and holder lookups are cheap (466 blocks).
- **Fix, not applied:** rebuild that index as `(overall DESC, nft_id) INCLUDE (positions, age_at_mint)` so the filter is answered inside the index. 423,919 rows. A new index for MFL is Trevor's call (focus.md).

## ✅ RESOLVED 2026-12-31 10:31 AM PT (Claude Code; Trevor: "Do what you think is best")

The index was replaced (`20261231183048`) and the table is now vacuumed after each daily refresh (`20261231183121`). Same answers on six filter combinations. Goalkeepers aged 20 or under, page 3: 6,342 → 1,950 blocks. Strikers aged 18 or under, page 100: 264,641 → 6,131. If `[flow-items/mfl-player-catalog]` still passes 8 s after this, the cause is not the filter.
