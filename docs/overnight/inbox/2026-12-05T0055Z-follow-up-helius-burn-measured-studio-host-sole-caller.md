# Follow-up to 2026-12-04T2206Z: Helius DAS burn measured, pack-index-mints is the only lane left on the studio host, continuation watch confirmed false

**Filed by:** Claude Code (cloud), 12-04 ~4:55 PM PT, after Trevor said "keep going". Read-only. No production change.

## 1. Helius DAS 429 "max usage reached": still failing, now 5 runs in a row
- `candy-collections-census` runs at 11:57 AM, 12:57, 1:57, 2:57 and 3:57 PM PT all failed on every collection with `HTTP 429: max usage reached` and wrote 0 rows.
- **Our own DAS call volume (from `pipeline_runs.extra`; the Helius dashboard was not readable from this session):**

| Lane | Volume |
|---|---|
| census `getAssetsByGroup` (1,000-asset pages), 12-02 | 3,663 calls |
| census, 12-03 | 3,279 calls |
| census, 12-04 until the 429s began | 1,603 calls |
| `candy-editions-ingest` | ~115k assets twice a day, ~230 pages/day |
| user wallet refresh and `getAsset` in the sales indexers | not counted; no per-call log exists |

- The census walks continuously, with no minimum interval before it re-walks a collection: oldest first, inside a time budget, every hour (`lib/candy/collections-census.ts` ~L292). It finished 393 of 401 collections in the last 24 h, so about 1.5–2 full laps a day. It is by far the largest DAS caller we can see.
- **Lever, if the cap is a monthly credit plan:** add a re-walk floor (skip a collection whose last clean walk is under ~24 h old). That cuts census calls roughly in half without dropping coverage below the 3-day touch window that `prune_stale_wmc` needs (14-day prune; the touch fires at >3 days stale). Not shipped: it changes census freshness, and the right floor depends on the plan's credit limit, which only Trevor can see.

## 2. pack-index-mints: the Dapper studio-platform host has been down about 8 h, and this lane is its only live caller
- 49 of 54 runs in the last 9 h answered `http 530 error code: 1033`. The last ok run was 8:27 AM PT.
- Only `run_pack_index_mint_lane` and `run_allday_drop_windows_lane` contain `api.production.studio-platform.dapperlabs.com` in their source. `allday-drop-windows` now runs from `atlas_pack_market` (its `extra.source` on every run since 20261124), so pack-index-mints is the only lane still calling that host. Every other pack lane is ok: pack-nft-identity 108/108, wallet-pack-pulls 108/108, chain-arrival-pack-pulls 9/9.
- 20261119 already moved the Disney/Pinnacle lanes off studio. With an 8 h outage, this looks like Dapper retiring or moving the host, not a short blip. That is unconfirmed.
- **Options:** pause the `pack-index-mints` pg_cron job (it has written 0 rows since 10-09 by design, and each tick now sends 1 failing request), or move it to Atlas like the other lanes. Pausing is reversible; whether to retire the lane is Trevor's call.

## 3. `wallet-backfill-continuation` silence watch: confirmed false
- The parent lanes are healthy: `wallet-backfill` ran 402–505 times a day 12-01→12-04, all ok, and `wallet-backfill-resume` ran 144 a day, all ok. The continuation row is written only when a deferral happens: 2, 18, 2, 7 a day in the last week, then none since 12-01.
- Fix: set `pipeline_cadence_watchlist.is_active = false` for that row, with a note. The row must stay so `arm_unwatched_pipelines()` (`ON CONFLICT DO NOTHING`) does not re-arm it. Revert: `is_active = true`. **Attempted 12-04 ~4:50 PM PT and blocked by the session's permission check; needs Trevor's OK or the night pass.**
