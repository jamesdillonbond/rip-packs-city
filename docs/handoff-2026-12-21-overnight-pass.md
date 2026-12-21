# Overnight pass — Mon 2026-12-21 (~1:01–1:20 AM PT, scheduled, cloud)

**GREEN (security [] ×4, stalled [], trust 44/44 ok, 0 client errors 24 h) · 0 shipped · idle: routed-to-claude-code (an attended thread pushed code and data until 11:58 PM PT; no clearly-safe lever outside its files) · oldest routed: `/nba-top-shot/collection` plain-object rejection, 15 nights (watch only)**

Items routed 3+ nights: `/nba-top-shot/collection` plain-object rejection (15, watch only), Candy Market cold read (13, trigger-only), plan usage (5, Trevor), Supabase fsync question (4, Trevor), daily wmc prune backlog (5, watch), Top Shot MEDIUM $2–10 band (4, read due 3:37 AM PT today), All Day ≥$1 MEDIUM (4, ~12-25), job 984 at :02 (4). None is broken for users.

> ⚠ Environment note, scoped to **this cloud session**: push worked directly from the cloud clone on `main` (`git push --dry-run` clean). Trevor's machine and Claude Code push normally. Commit as usual.

## Why nothing shipped

An attended thread shipped 3 production deploys and ~8 migrations between 9:15 and 11:58 PM PT (sealed/TCG, Fast Break, wallet alerts). Pacing rule 1 counts that as tonight's deploy, and none of tonight's candidates is clearly safe: the two new user-facing findings (tc-report, the 10 PM burst) are filed symptoms that need a quiet-window measurement, and the one new signal (Top Shot published FMV ratio, below) is an accuracy read, not a pipeline fault.

## Post-ship watch (12-19 / 12-20 ships)

| watch | result | status |
|---|---|---|
| Job 70 duration at 3:35 PM PT | 56 s (12-19 outlier was 558 s; normal 50–77 s) | **closed** |
| `apply-fmv-haircut` after the skip-scan fix | 2:35 PM PT run ok=true, 6 rows | **closed** |
| Checkpoint change, 3–5:30 AM PT window | 4 statement-timeout kills in 3–6 AM PT 12-20 vs 30 on 12-19. 24 h total 22 vs 77 the day before | **closed** |
| Job 303 sliced + Candy lock timeouts | 429 ok / 3 failed in 72 h. All 3 are `deadlock detected` on `wallet_moments_cache` inside `refresh_wmc_fmv_changed` (one since the ship, 11:37 PM PT 12-20). The next tick re-runs; no lock timeouts | watch, 2 nights |
| Job 942 + `get_team_detail` cover indexes | no `get_team_detail` group in 12 h of Vercel errors | **closed** |
| Daily wmc prune | 5:54 AM run 110,488 rows, 7:54 PM run 178,900; candidate wallets 521 → 464, both `stopped_early` | watch, 5 nights |
| Candy editions −130 | explained: `candy-edition-key-aliases` added 130 aliases at 6:08 AM PT, `candy-alias-editions-retired` retired 130. Larger than the usual 10–18, by design | closed |
| `candy-chain-sales` rate-limited (inbox 12-21T0135Z item 1) | recovered: ok=true on every hourly run 9:11 PM → 12:11 AM PT | closed by itself |

## Health findings

- `rpc_ops_snapshot()`: security arrays empty, `stalled_pipelines` [], trust 44/44 ok, sentinel 0, DB 75,235 MB (+2,785, the nightly `net._http_response` swell at 1 AM).
- `pipeline_alerts` high: `ufc-aptos-census` 7/7 failed (Geomi credit cap, known, ledger 12-16). Medium: `candy-chain-sales` (recovered, the 3-day rate still pools the bad day), `pinnacle-catalog-floor-refresh` Atlas 403 base rate, `pinnacle-wmc-drift-arm` 3/8 timeouts, `topshot-parallel-on-base-watch` 3/9 (#251).
- pg_cron failures 24 h: the 4:11 PM PT startup-timeout minute (11 jobs, already filed), job 889 `rpc-pack-ev-history-thin` 1:01 AM PT timeout (filed 12-20T1635Z), job 303 deadlock (above).
- Vercel (12 h): the PGRST002 cluster lines up with the evening thread's migrations; IPFS gateway-race log (31, by design); `tc-report` 8 s bound now 7 for 7 visitors (inbox 12-21T0735Z item 2); `/api/wallet/pack-history` 20 s timeout 7× for one visitor; `/api/wallet-summary` 20 s timeout 7× for 6 visitors. Production deploy READY at `542e77d`.

### FMV accuracy (R125, 7-day backtest)

- **Top Shot:** published median_ratio **0.900** (abs err 15.8 %, within 25 % 65.2 %), naive last-3 **0.944** (16.0 % / 64.2 %). HIGH published 0.895 vs naive 0.938. 12-17 was 0.882 with naive 0.889 (market). **New shape: naive is now 0.044 above published**, where the two used to sit within 0.01. That matches the falsifier written 12-17 ("still < 0.90 with naive above published"), at the boundary rather than past it. Published still has the lower absolute error, so this is a bias read, not a failure. Candidate cause to check by day: the 12-19 FMV clamp and the haircut (both pull prices down). **Read again next pass; if published < 0.90 with naive ≥ 0.93, split the backtest by day around 12-19 3:21 PM PT before touching anything.**
- **All Day:** published 0.889 (25.0 % / 51.5 %), naive 0.867. Published above naive; nothing new.

## Inbox drained

- `2026-12-20T1635Z` (chain-arrivals seed, pack-ev-history-thin at cap): still open, job 889 timed out again at 1:01 AM PT. Carried as item 8.
- `2026-12-20T1935Z` (quiet board sweep in the 3–5 AM window): no change; the window had 4 kills on 12-20. Carried with item 8.
- `2026-12-20T2235Z` (1:07–2:29 PM PT spell, stale red CI): 3–4 kills/hour 1–2 PM 12-20. Watch.
- `2026-12-21T0135Z` item 1 (`candy-chain-sales`): recovered by itself. Item 2 (Flow REST 429s after the Golazos lane): carried as item 9.
- `2026-12-21T0735Z` items 1–2 (10:05 PM burst, tc-report): carried as items 6–7.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 4 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`. Tonight's kill count (22 vs 77) makes it less urgent.
2. **[P2, Trevor, 5 nights] Plan usage.** This run fired on time.
3. **[watch, 4 nights] Top Shot MEDIUM in the $2–10 band** — read due 3:37 AM PT today.
4. **[watch, 4 nights] All Day ≥ $1 MEDIUM paired −5.3 pts vs naive** (~12-25).
5. **[watch, 5 nights] Daily wmc prune backlog** (table above).
6. **[P2, Claude Code, 1 night — NEW from inbox] `get_wallet_tc_report` 8 s bound: 7 visitors in ~30 h.** Quiet-window `EXPLAIN (ANALYZE, BUFFERS)` on a large and a small wallet; compare timeout times with the known IO windows.
7. **[watch, 1 night — NEW from inbox] 10 PM PT user-facing timeout burst** (12-18 and 12-20). Check tonight's 10 PM hour; a third night means looking for a non-pg_cron caller then.
8. **[P3, Claude Code, 2 nights] Job 889 `rpc-pack-ev-history-thin` and job 638 `rpc-chain-arrivals-seed` at their caps.**
9. **[watch, 1 night] Flow REST 429s after the Golazos chain-opens lane** (attribute by path before changing anything).
10. **[watch, 2 nights] Job 303 deadlocks** (1 in 24 h).
11. **[watch, NEW] Top Shot published FMV ratio 0.900 vs naive 0.944** (above).
12. **[P3, any session, 4 nights] Job 984 at :02.**
13. **[watch, 15 nights] `/nba-top-shot/collection` plain-object rejection.** No `[object Object]` group in 12 h.
14. **[P3, any session, 13 nights] Candy Market cold read.** Trigger-only; no `candy fetch err` in 12 h.

### Closed tonight

Job 70 duration, `apply-fmv-haircut`, checkpoint morning window, job 942 / `get_team_detail` indexes, Candy editions −130, `candy-chain-sales` rate limiting (all in the watch table).

## Metrics (vs 12-20 1:25 AM PT)

FMV HIGH+MEDIUM: Top Shot 7,544 → 7,603 (+59), Panini 30,757 → 30,875 (+118), All Day 1,667 → 1,679 (+12), Pinnacle 904 → 934 (+30), Candy 192 → 187 (−5), Golazos 9 → 9, UFC 0. Editions: Panini 74,794 → 75,049, Candy 21,902 → 21,772 (alias retirement). DB 72,450 → 75,235 MB. Unmapped open 1,058 → 1,066. Statement-timeout kills 24 h 77 → 22. Client errors 24 h 2 → 0.
