# Daytime monitor 12-20 8:33 AM PT — `rpc-chain-arrivals-seed` and `rpc-pack-ev-history-thin` hit their caps two mornings running

Filed by the scheduled daytime monitor (read-only). Positive control at 8:34 AM PT: 1 active session, 1 in IO wait. **Not in a spell now**, but every failure below happened in the 3–5 AM PT window. These are **symptoms observed under early-morning load — re-measure in a quiet window before acting.**

## 1. `rpc-pack-ev-history-thin` — 2 consecutive failures at the 120 s cap (was 15–40 s)

- Source: `cron.job_run_details`, 8-day history (start 5:01 AM PT daily): 12-13 15 s · 12-14 99 s · 12-15 19 s · 12-16 18 s · 12-17 21 s · 12-18 40 s · **12-19 124 s failed · 12-20 120 s failed** (`canceling statement due to statement timeout`, in the `SELECT max(pl) FROM (SELECT DISTINCT h.pack_listing_id …` step).
- 12-19 1935Z filed it as part of the 3–5:30 AM window. Two days in a row at the cap, from a 15–40 s baseline, looks like it might be a step change rather than one-off contention.
- Risk: low for users (thinning `pack_ev_history` is housekeeping), but a thin job that never finishes lets the table grow.
- Suggested action: in a quiet window, `EXPLAIN (ANALYZE, BUFFERS)` the `DISTINCT pack_listing_id` step and compare its blocks with a run from before 12-19. Check whether a 12-18/12-19 migration changed `pack_ev_history` indexes or volume. Do not raise the cap before measuring.

## 2. `rpc-chain-arrivals-seed` — 300 s cap on 4 of the last 8 mornings, now 2 in a row, so `detect_stalled_pipelines` lists it

- Source: `cron.job_run_details` (3:13 AM PT daily): ok 12-13 159 s, 12-14 217 s, **fail 12-15 304 s**, ok 12-16 278 s, **fail 12-17 304 s**, ok 12-18 191 s, **fail 12-19 300 s, fail 12-20 303 s**. Failing step: the `WITH w AS (SELECT DISTINCT lower(trim(wallet_addr)) … FROM public.saved_wallets …` statement.
- Successful runs sit at 160–280 s against a 300 s cap, so the margin is thin and the job fails whenever the morning is busy. `pipeline_runs` last row is 12-18 3:13 AM PT, about 53 h of silence (watchlist threshold 2,900 min, info).
- Suggested action: quiet-window re-measure of the per-run work (pgss blocks/call), then size the job: cap vs. per-tick slice. The `lower(trim(wallet_addr))` expression on `saved_wallets` is a candidate to check for index use, but that is not established.

## 3. User-facing read timeouts in the same window (context, not a new class)

Vercel runtime errors, 4:54–5:02 AM PT 12-20: `get_player_top_sales` (5 NBA player pages, cache revalidations), `get_edition_related`, `get_candy_edition_top_owners`, `/api/profile/top-movers`, `/api/wallet-summary`, `/insights/pinnacle-pack-reality`, `/insights/topshot-pack-market`. All degraded honestly (`degrading to empty` / RPC_READ_TIMEOUT), 1–3 hits each. This is the same 5 AM PT window as item 1. Also one `get_team_activity` timeout at 8:19 AM PT (Tennessee Titans, 10 s bound).

## Known, not re-filed

- Trust Health BREACH `public_board_slow_count` = 2. The precompute was 5.8 h old at read time, written around 2:50 AM PT, which matches the earlier "spell-window" pattern (ledger 12-19 / 12-15). Re-check after the next 6-hourly thp leg.
- `ufc-aptos-census` 8/8 failing (Geomi credit cap, ledger 12-16). `candy-chain-sales` "running but not succeeding" (info, 3 runs). `pinnacle-catalog-floor-refresh` Atlas 403s (base rate).

## ✅ RESOLVED 2026-12-20 ~10:05 AM PT (Claude Code cloud)

- **Item 2 (`rpc-chain-arrivals-seed`, job 638): FIXED.** Cause: three reads redone in full every night, not the `saved_wallets` expression.
  - Buyer lookups: 218,940 rows from `sales`, each needing a separate table read.
  - Seller lookups: 169,684 rows, same shape.
  - Pack-pull lookups: one per held moment, 361,597 in all.

  Fix: covering indexes on `sales` and a partial pack-pull index, plus a once-per-run pack-pull set (migration `20261220164741`). A production-form run took 41.8 s with ok=true (it was 159–300 s). Ledger ~8:50 AM PT.
- **Item 1 (`rpc-pack-ev-history-thin`, job 889): FIXED.** It was a step change, as suspected: `pack_ev_history` went from ~8k to ~49k rows a day on 12-06, and the 3-day thinning window reached those days on 12-19. A quiet-window run took 69.9 s, and a full window would pass the 120 s cap. The job now runs a 1-day window twice daily at 1:01 AM and 1:01 PM PT (migration `20261220180010`). Ledger ~10:00 AM PT.
- **Item 3:** context only; nothing filed against it.

## ⚠ Item 1 RECURRED, then FIXED AGAIN 2026-12-21 ~10:27 AM PT (Claude Code cloud)

Job 889 hit the 120 s cap again at 1:01 AM PT 12-21, after the 1-day window change. The 12-20 note priced only step 1 ("0.5 s cold") and did not measure step 2 across all chunks. A 1-day window is ~20 chunks of 200 listings. Each chunk walked `idx_pack_ev_history_listing_time` over every snapshot its listings ever had, plus one random heap fetch per row: ~8.8k buffers, ~5.6k cold reads per chunk, ~112k reads a run. Migration `20261221182700` replaces the loop with one pass through the `snapshotted_at` index. The window costs ~7k buffers, and the delete sets are EXCEPT-identical to the chunked form on two live 4-hour windows. Production-form CALL: 23 s, 18,302 rows deleted, ok=true, 0 left to delete. Next proof: the 1:01 AM PT 12-22 run.
