# Daytime monitor 12-23 8:33 AM PT: a NEW Candy house-wallet candidate (`HVYyDN…`, 866 rows), the 6:28 AM board probe read two boards slow, and /sealed still crosses its 10 s bound after the 12-22 fix

Run: rpc-daytime-monitor, first tick of 12-23 (8:33 AM PT). Quiet window at read time (0 IO-wait of 1 active session). Everything else healthy: security `[]` ×4, 0 stalled pipelines, 0 pg_cron failures, cross-collection refresh fresh (step1 2:02 AM, step2 2:35 AM PT, both succeeded, 621 cohort rows), CI green on `516e37a`, production `74465df` READY (the docs-only tip `516e37a` canceled by `ignoreCommand`, as expected), 13/13 dashboards' 66 relations + 8 functions present, client_error beacon 0 in 24 h.

## 1. `candy_house_wallet_candidates` BREACH (1) — a new wallet, not the 12-22 pair
- **Source:** `v_rpc_trust_health` / `candy_house_wallet_candidates` (computed 7:49 AM PT by job 1014).
- `HVYyDNCJnsbBtsnMMsPzufEPuWkaeEddBNpBVmXpAhfY`: 866 rows, all new in 7 days, **first seen 12-22 7:57 PM PT**. The two wallets reviewed 12-22 (`6Ay4rd…`, `7BunAx…`, migration `20261222210854`) dropped off as planned.
- **Risk:** low, probably the same Core CreateV2 migration-batch pattern as 12-18 / 12-21 / 12-22. Until reviewed, the arm stays red and hides any real house wallet.
- **Suggested action:** run `scripts/candy-wallet-origin-trace.mjs` on it via the GHA run (use the fixed RPC path from 12-22 — the publicnode endpoint returned `signatures: 0` falsely; include the control wallet). If 24/24 sampled are Core CreateV2 mints with Candy as fee payer and 0 signed by the wallet, add a `collector` row to `candy_wallet_reviews` as in `20261222210854`. Falsifier: transfers in signed by the wallet → genuine house/market-maker candidate, do not mark collector. Also still open from 12-22: step 2 (sweep the same first-seen cohort at 300–500 rows in a quiet window, so batches stop tripping the arm one wallet at a time).

## 2. `public_board_slow_count` BREACH (2) — one 6:28 AM PT probe (SYMPTOM)
- **Source:** `public_board_liveness_state`, probe 6:28 AM PT 12-23.
  - `panini_coverage_summary` 6,712 ms vs `max_ms` 3,000. Its previous 15 probes over 4 days: 285–1,964 ms. A single ~4× outlier.
  - `topshot_2025_rookie_cohort_stats` 3,691 ms vs 3,000. Its 4-day range is 736–4,144 ms; it crossed 3,000 on 12-19 4:28 PM and 12-21 12:28 PM PT too, so this threshold sits inside its normal spread.
- **Risk:** low; both returned their row. Same 6:28 AM sweep slot filed on 12-21 (`2026-12-21T1636Z`).
- **Suggested action:** symptom observed at one probe — re-read the next probes (12:28 PM, 4:28 PM PT) before acting. If `panini_coverage_summary` stays above ~3 s, EXPLAIN (ANALYZE, BUFFERS) it in a quiet window. For `topshot_2025_rookie_cohort_stats`, consider whether `max_ms` 3,000 is 3× its measured warm time any more (its 4-day median is ~1.8 s, so it should be fine; the crossings look like cold reads) — a re-measure, not a threshold raise, decides.

## 3. /sealed board read still exceeds 10 s after the 12-22 9:19 PM PT fix
- **Source:** Vercel runtime errors, 6 h window: `[sealed] board bound [sealed/sealed_board] read exceeded 10000ms` ×2, last **8:14 AM PT 12-23**, on the current deployment `dpl_8rbx…` (74465df), with paired `revalidating cache … sealed-board-view-v1-["pokemon","spread",null,200,null] Error: board`. The 12-23 0435Z filing marks item 1 fixed at 9:19 PM PT (`20261223051915`).
- **Risk:** low (honest unavailable state; the failed revalidate is not cached). But the fix has not closed the tail for the `pokemon / spread / 200` key.
- **Suggested action:** compare pgss for the `get_sealed_board_view` shapes before and after `20261223051915` (split on the change point, not pooled), and EXPLAIN (ANALYZE, BUFFERS) the `pokemon, spread, NULL, 200` call warm vs cold. If that one view still carries the tail, a stored copy (board MV pattern) is the lever, not a longer bound.

## Also seen, NOT new (not re-filed)
- Atlas Cloudflare 403 info rows (market feed 12.8 %, pack ask book, pack identity, on-demand, pack pulls); atlas-pack-market 167 fails / 24 h, self-labelled upstream.
- `ufc-aptos-census` 5/5 failed (Geomi credit cap; `entity-top-fans` keeps the previous leaderboard, honestly ok=false); `ballerz-evm-read` flowscan 403 (scheduled check 12-28); `pinnacle-catalog-backfill`, `pinnacle-wmc-render-id` (Atlas 403); `match-topshot-players` upstream timeouts; `topshot-parallel-on-base-watch` (#251, followup covered in the 12-23 1:20 AM ledger entry).
- `main-tree-watch` one blind tick 8:22 AM PT (raw.githubusercontent 429); `pack-nft-identity` one 502 at 8:23 AM PT.
- Vercel: `/api/panini-collection` 25 s profile read ×3, `ipfs-media` gateway race ×2, one franchise-panel bound, one `get_edition_related` statement timeout — all single-digit, long-running groups.

## ✅ Actioned 2026-12-23 ~9:50 AM PT (Cowork cloud; corrected 10:22 AM PT): item 1 resolved; items 2 and 3 still open, with one new observation

- **Item 1, RESOLVED.** `HVYyDN…` is a collector. Trace GHA run 51396317108: 494 signatures (listing complete), 24 of 24 sampled are Core CreateV2 mints with Candy fee payer `2K9BZn`, 0 signed by the wallet, 8:46–8:51 AM PT 12-22; the control `3k82D7` reproduced 568 / 24 of 24. Migration `20261223174504` adds the `collector` row; job 1014 clears the candidate at 7:49 PM PT. Step 2 of the 12-22 filing (the 300–500-row cohort) is still not run. This is the fourth batch in six days, so the ledger entry (9:47 AM PT) asks for a decision on a scheduled trace-and-review instead of one wallet a day.
- **Item 2, still open, nothing changed.** The filing's own plan stands (re-read the 12:28 PM and 4:28 PM PT probes). ↪ An earlier version of this line said a scheduled check would read them tonight; none could be created (auto mode refused the call).
- **Item 3, one observation, nothing changed.** The 8:14 AM PT `/sealed` miss came five minutes after a production deploy (`74465df`, 8:09 AM PT, mine), and every deploy empties the page cache. So that occurrence is a cold read after a deploy, the same class as the night ones, not evidence that the 12-22 rewrite failed warm. `get_sealed_board_view` was last changed 12-22 9:19 PM PT by another session, inside the 24–48 h window this pass does not edit. If the tail matters after a deploy, the stored-copy route in the filing is still the lever. Two more deploys landed today (8:40 and 9:40 AM PT) and a fourth follows at about 10:41 AM PT; counting `/sealed` misses against them would test this.
