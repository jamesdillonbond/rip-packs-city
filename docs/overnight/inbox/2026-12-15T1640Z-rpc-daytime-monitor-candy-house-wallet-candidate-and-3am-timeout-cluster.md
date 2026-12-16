# Daytime monitor 12-15 8:30 AM PT — new Candy house-wallet candidate (trust BREACH); 3 AM PT timeout cluster (symptom)

Run: `rpc-daytime-monitor`, first tick of the day (cloud clone). Prod `cfe4b85` READY; CI on that sha all green. Security `[]` ×4, stalled `[]`, `sentinel_ts_uuid_editions_48h` 0, cross-collection ccm step1 2:02 AM / step2 2:35 AM PT both succeeded (521 cohort rows). 13/13 dashboard sources: every referenced table/view/function exists. Guards not run locally (no node_modules).

⚠ Positive control at 8:34 AM PT: 5 of 8 active sessions in IO wait — **treat every duration/timeout below as a SYMPTOM; re-measure in a quiet window before acting.**

## 1. Trust BREACH `candy_house_wallet_candidates` = 1 — NEW today (medium-high)
- **Source:** `v_rpc_trust_health`; table `candy_house_wallet_candidates` (refreshed 7:49 AM PT, jobid 1014).
- **Wallet:** `AAHqNDMkgsivJiTKo7DeD7vQTUWQq6pnPaxXrG9TsSok` — 691 census rows, all new (first seen 12-14 10:57 PM PT), no sale/listing/offer/pack trade.
- **Risk:** if it is Candy property it will rank on the public Candy holder board / Top Fan pages (the Bh43uN and 8nD7st incidents). Not a verdict.
- **Action (per the arm's own text):** trace on chain. Core CreateV2 minted into it by Candy's authority (late migration to a customer, the `J3XXFw…` 12-08 pattern) → insert into `candy_wallet_reviews` as collector. Core Transfers in from many owners with Candy paying the fee → insert into `candy_holder_board_exclusions` (see `20261212002631`). A data insert — attended or night pass.

## 2. `rpc-chain-arrivals-seed` killed at 3:13 AM PT (statement timeout after 5 min 3 s) — SYMPTOM
- **Source:** `check_pgcron_recent_failures()`. Prior 5 days all succeeded, durations 2:38 → 3:03 → 3:16 → 4:16 → 3:36, now 5:03 + timeout; failing statement is the `saved_wallets` DISTINCT-wallet CTE.
- **Risk:** one missed daily seed; low unless it repeats tomorrow.
- **Action:** re-read the 12-16 3:13 AM PT run. A second kill → measure the seed's buffers in a quiet window (do not conclude from the durations above, read under IO).

## 3. 3:02–3:29 AM PT public read-timeout cluster — SYMPTOM, same window as item 2
- **Source:** Vercel runtime errors (last 6 h), 1 hit each: `get_team_squeeze` (All Day, kansas-city-chiefs) statement timeout 3:02; franchise panels nba_top_shot 76ers / Timberwolves >10 s 3:13 / 3:18; `get_player_top_sales` degrade 4:05; `get_wallet_summary` 20 s 3:26; trophy-challenges probe 3:29; analytics-smoke "(saturated)" 3:13. Plus `/api/collection-snapshot` 20 s ×4 (last 5:47 AM) and `/api/best-asks` 300 s timeout 6:24 AM.
- **Risk:** all degrade honestly (no fabricated values seen); user effect = slow/empty panels for a few minutes.
- **Action:** read `pipeline_runs` / pgss for the 3:00–3:30 AM PT band to name what was running; quiet-window re-measure only. No cause asserted.

## Notes (not new candidates)
- `rpc-candy-wmc-ghost-purge` failed again 1:10 AM PT (2nd consecutive 120 s timeout; 12-10..12-13 ran 18–85 s). Already filed `2026-12-14T1640Z`/`2026-12-14T1935Z` — this is the recurrence datum.
- `apply-fmv-haircut` 12-14 2:35 PM PT 3/9 legs (All Day + Top Shot upstream timeouts) — filed `2026-12-15T0136Z`; today's 2:35 PM PT run is the read.
- Dune history/mints/reveals failure-rate alerts — known (credit limit, lanes removed 3:25 AM PT, ledger).
- `public_board_slow_count` 4 (was 3 overnight) — known spell collateral.
- Top Shot HIGH+MED 7,209 vs 6,691 at the 1:05 AM PT baseline (recovered).

## 🟢 Item 1 follow-up — 2026-12-16 ~1:15 PM PT (Claude Code)

`candy_house_wallet_candidates` is empty again, but no person decided anything: there is no `candy_wallet_reviews` row and no `candy_holder_board_exclusions` row for `AAHqNDMk…TsSok`. It left through the refresher's own `NOT EXISTS candy_listings` test. The wallet now has **20 open listings**, **1,803** Candy cards (all first seen in the last 7 days, up from 691), and **0** sales, offers or pack trades. Thousands of cards with no purchases, then listings, fits a heavy pack opener, which is a collector. It also fits a house wallet that sells. Not traced on chain from here (no Solana RPC host in this session's network). **Still open, low:** if this wallet tops the public Candy holder board, trace its mints, as the item's original action says. Note that a listing clears ANY candidate, including a house wallet that lists, so the arm cannot see that case.

Read ~1:18 PM PT: the wallet has **no row in `candy_holder_board`**, so nothing public ranks it today.
