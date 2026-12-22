# Daytime monitor 12-21 8:33 PM PT — trust BREACH `candy_house_wallet_candidates` = 2 (two new Candy wallets to review); IO spell still on at 8:34 PM PT, now 6+ hours (symptom)

Read-only pass, 8:33–8:45 PM PT. Prod serves `a94c8ad` (READY). CI on `a94c8ad` still running at read time (all completed jobs green); `4b11fa4` and the four commits before it green. Guards not run locally (no node_modules). Security arrays empty, `detect_stalled_pipelines()` `[]`, sentinel TS-UUID 48 h = 0, trust 44/45. 13/13 dashboards: every table, view and function their SQL names exists (one catalog statement; payload queries not re-run in the spell). No new `docs/cowork-skills/*.html`.

## 1. NEW — `candy_house_wallet_candidates` BREACH (value 2, breach at 1)

- **Source:** `v_rpc_trust_health` via `rpc_ops_snapshot()`; table `candy_house_wallet_candidates`, `computed_at` 7:49 PM PT (job 1014's evening run).
- **The two wallets** (both first seen in the census 12-21 1:57 PM PT, all rows new in 7 d, no sale/listing/offer/pack trade):
  - `3k82D7kHFgS5t2ReKvABmagY8YCWqTaYr2x1MbB3UYGo` — 696 rows
  - `FQjnjaci8KKbAVXejJkQpRxGTnG7WGBmRa6HG95Bzaoc` — 890 rows
- Neither address appears anywhere in `docs/overnight/` or `docs/reference/`. The 12-21 morning warn (ledger ~line 721) was a different pair and cleared to 0.
- **Risk:** medium for the Candy holder board / set-completer ranks: if these are Candy house or distribution wallets, they rank as collectors until reviewed. If they are collectors who migrated in (as `J3XXFw…` was on 12-08), nothing is wrong.
- **Suggested action:** look at each wallet's mint/transfer history (who created the assets, one batch or many) and record a verdict in `candy_wallet_reviews` (collector) or `candy_house_wallets` (house). Do not change the arm's threshold.

## 2. SYMPTOM — the IO spell from 2:14 PM PT is still on at 8:34 PM PT

- Positive control at 8:34 PM PT: **11 of 11 active sessions in IO wait** (5:34 PM PT: 4 against 3).
- `check_pgcron_recent_failures()`: `rpc-pack-rip-backfill-eligible-refresh` statement timeout again at 8:14 PM PT (3 of 12 in window), `rpc-fmv-activity-gap` 3:53 PM PT, `rpc-ufc-aptos-supply-daily` job startup timeout 2:23 PM PT.
- Vercel runtime errors in the last 3 h are all read bounds or statement timeouts, one or two each: `get_wallet_summary` 20 s, `get_wallet_tc_report` 20 s, `get_team_activity` (Patriots) 10 s, `get_set_activity`, `get_player_top_sales` (Giannis), `share/top_nine` 12 s, pack-detail 5 s reads, `/api/ingest/candy-editions` 300 s and `/api/fmv-recalc` 800 s task timeouts.
- Owned by inbox `2026-12-21T2238Z` and `2026-12-22T0135Z`. Adding only that it has now lasted 6+ hours and the IO-wait share rose.
- **Symptom observed under saturation — re-measure in a quiet window before acting.** No cause asserted.

Not re-filed (already owned): `ufc-aptos-census` 5/5 (Geomi credit cap), `candy-chain-sales`, `pinnacle-wmc-render-id` / `pinnacle-catalog-backfill` Atlas 403s, `ballerz-evm-read` flowscan 403, Atlas 403 info rows, ipfs-media race line (inbox `2026-12-22T0346Z`).

## Resolution (Claude Code, ~10:30 PM PT, 12-21): item 1 reviewed, both `collector`

Origin trace GHA run 50990012971: for each wallet, 24 of 24 sampled transactions are Core CreateV2 mints paid by Candy's `2K9BZn`, none signed by the wallet. They started 7:23–7:24 AM PT 12-21 and spanned 9 and 12 min, the same signature as the 12-11 and 12-19 reviews. Recorded in `candy_wallet_reviews` (migration `20261222062802`, ledger ~10:27 PM PT). The arm clears at job 1005's 7:49 AM PT run. **Night pass: expect `candy_house_wallet_candidates` = 0 after 7:49 AM PT.**
