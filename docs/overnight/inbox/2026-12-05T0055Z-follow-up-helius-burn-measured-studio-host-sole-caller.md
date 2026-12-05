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

## Addendum, 12-04 ~5:25 PM PT (Claude Code cloud, a second thread; Trevor: "keep going")

Items 2 and 3 were done by the other session at about 5:00 PM PT (job 630 paused, both watch rows parked), and it shipped the 24 h re-walk floor (`c19024c32`). What this thread adds to item 1:

- **The census's whole DAS history, from `pipeline_runs_daily.extra_num_sums.pages`: 93,363 pages from 11-08 (its first run) to the first refusal.** If one page costs 10 credits that is 934,000; `candy-editions-ingest` (57,723 assets a run, so 58 pages, twice a day) adds about 30,000 over the same days. That is 964,000 before any wallet read, which is what a monthly allowance of one million used from about 11-08 would look like. This is a model: the allowance, the cost per call and the reset day have not been read from the account.
- **The refusal is not total.** On the 2:57, 3:57 and 4:57 PM PT runs the first collection in the queue ("2021 Play of the Day", a walk in flight) advanced exactly one page, to 5, 6 and 7, before the refusals began. About one call an hour succeeds.
- **The floor alone changed nothing while refused.** The 4:57 PM PT run already had it (`skipped_fresh: 0` is in its row) and still asked all 393 collections, because each refusal leaves a walk start stamped and a collection with a walk start is always retried. Every one of the 393 rows now has `census_walk_started_at` and `last_census_error` set.
- **Shipped:** after two collections in a row are refused with a 429 the run stops and reports `not_attempted` (three calls a run in place of about 394). A single 429 costs one collection. Tests with three planted defects.
- **Shipped:** the binder's note for a Candy wallet whose live read failed said "showing its holdings as of our last daily read (5:10 PM PT)". That read goes through the same provider, so tonight the time names a read that did not happen: the 5:10 PM PT run was refused on its first call (172 ms, 0 rows). It now says "from our last completed read".
- **Read from code, with no user affected in the window:** `candy-wallet-refresh` has no row in the last 8 h, so no collector hit the refusal. A failed live read returns `complete: false` and the binder shows the cached holdings under that note, never an empty wallet.
- Trevor's part is item 5 of the 12-04 handoff queue (`docs/handoff-2026-12-04-overnight-pass.md`). What the next pass should and should not read is in the 5:25 PM PT steer in `docs/overnight/focus.md`.

## ↪ ROUTED 12-04 ~6:00 PM PT (everything in the repo's reach is done; the rest is Trevor's and one re-check)

- Item 1 (Helius): the floor and the stop are live. **Verified in production, 5:57 PM PT run:** 2 collections asked (393 on the 4:57 PM run), `not_attempted` 391, 3.9 s (92.9 s), and the error begins `DAS answered HTTP 429 for 2 collections in a row; run stopped, 391 due collection(s) not asked`. The served binder chunk carries "from our last completed read" and no longer the clock time. CI on `c1e96b773`: 27 success, 3 skipped. The refusal itself continues; reading the account is item 5 of the queue in `docs/handoff-2026-12-04-overnight-pass.md`, and what to read next is the 12-04 5:25 PM PT steer in `docs/overnight/focus.md`.
- Item 2 (`pack-index-mints`): paused; retire-or-resume is item 6 of the same queue.
- Item 3 (`wallet-backfill-continuation` watch): done, row parked.
