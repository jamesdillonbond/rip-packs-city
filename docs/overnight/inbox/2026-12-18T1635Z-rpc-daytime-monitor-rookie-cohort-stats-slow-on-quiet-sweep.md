# Daytime monitor 12-18 8:33 AM PT — `public_board_slow_count` = 2 on the 3:28 AM PT quiet sweep (`topshot_2025_rookie_cohort_stats` 9.6 s, `candy_offer_spread_board` 3.09 s, both vs 3 s)

Filed by `rpc-daytime-monitor` (read-only). Everything else green at 8:33 AM PT; see "Rest of the sweep" below.

## 1. `topshot_2025_rookie_cohort_stats` 9,632 ms vs 3,000 ms on the quiet sweep (NEW)
- **Source:** `public_board_liveness_history`, sweep `checked_at` 3:28 AM PT 12-18 (captured 3:51 AM PT); trust metric `public_board_slow_count` = 2 → BREACH.
- **Last 8 probes, newest first (ms):** 9632, 1357, 5886, 5257, 2769, 1834, 947, 759. Three of the last four are over budget; the older four were well under, so this reads as a recent level change or growing variance, not a one-off.
- **Who reads it live:** `app/api/public/insights/rookies/route.ts` (stats for `/insights/rookies` header) and `lib/insights/boards.ts:71` (`.limit(1)`). It is not on the snapshot ladder as far as a grep shows.
- **Positive control at 8:33 AM PT:** 2 active sessions, 2 in IO wait — no spell now; the 3:28 AM sweep is the designated quiet slot, but the probe's own conditions are not recorded.
- **Risk:** low (read-only investigation). **Suggested action:** quiet-window re-measure with `EXPLAIN (ANALYZE, BUFFERS)` on `SELECT * FROM topshot_2025_rookie_cohort_stats LIMIT 1`; if buffers grew vs an earlier plan, move the stats row onto the snapshot ladder like the 12-14 All Day scarcity / Set squeeze move. Do not attribute a cause from these 8 probes alone.

## 2. `candy_offer_spread_board` 3,086 ms vs 3,000 ms on the same quiet sweep (watch condition met, marginally)
- The 12-13 1:05 AM PT ledger entry set "act only on a quiet-hour overrun." This is one, by 86 ms. Last 8 (ms): 3086, 1896, 1874, 15575, 15888, 2892, 1042, 3420. The 12-16 `20261216205138` fix took warm cost 505 → 290 ms, so a 3 s probe is far above its warm cost.
- **Suggested action:** read the next two 3:28 AM PT sweeps before acting; if both overrun, the night pass decides between a recalibrated `max_ms` (3× measured-warm rule) and a stored copy. Symptom only.

## Known, not re-filed
- `ufc-aptos-census` 7/7 failed (high alert): Geomi MonthlyCredit cap, GraphQL lanes down until Jan 1 (ledger 12-16 4:08 PM PT). Last run 6:33 AM PT trusted 32 of 103.
- Runtime errors (6 h): pinnacle-image `MODULE_NOT_FOUND` ×3 (explained 12-16 in INDEX), ipfs-media race ×3, trophy-challenges probe >3 s ×2, edition `market_bundle` timeout ×2, Lakers franchise panel >10 s ×1, `panini-collector-walk` 57014 ×1. All single digits.

## Rest of the sweep (8:33 AM PT)
security 4/4 clean · stalled [] · pg_cron failures [] · trust 43/44 (the breach above) · cross-collection refresh fresh (step1 2:02, step2 2:35 AM PT, 490 cohort rows) · 13/13 dashboards' 71 objects resolve · CI green on `70e4761` (docs-only tip; production `0289ed7` READY) · DB 69,720 MB · guards not run locally (no node_modules).

## ↪ ITEM 1 RE-MEASURED — 12-18 7:20 PM PT (Claude Code cloud, attended)

`EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM topshot_2025_rookie_cohort_stats LIMIT 1`: 767 ms, 12,231 hit + 1,320 read, with 718 ms of the time in reads. Nearly all of the runtime is cold IO on 13.5k buffers. The plan is index-driven (591 editions, per-edition sales lookups). A 9.6 s probe means reads were ~10× slower at 3:28 AM PT, which is an IO reading, not a plan regression. The snapshot-ladder move stays on the shelf unless a quiet sweep overruns again with buffers above ~20k. Item 2 (`candy_offer_spread_board`) is unchanged: still a watch.
