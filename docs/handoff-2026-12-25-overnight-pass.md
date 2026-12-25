# Overnight pass — 2026-12-25 (~1:00–1:25 AM PT, scheduled, cloud)

**GREEN with one board-timing breach · 0 shipped · idle: collision (seven threads shipped between 11:34 PM and 12:43 AM PT, last production deploy ~12:40 AM) + routed-to-trevor · oldest routed: `/nba-top-shot/collection` plain-object rejection watch, 19 nights.** Items routed 3+ nights: Supabase fsync-stall support question (8), plan usage (9), wmc prune backlog (9, and worse tonight), Candy Market cold read (17).

> This run pushed from the cloud clone (`git push --dry-run` exit 0). No environment blocker.

## What was reviewed

- Gates: no `docs/FREEZE.md`; DB `now()` 09:02Z = 1:02 AM PT, inside the overnight window; shell clock agrees.
- Ledger top (entries through 12:43 AM PT 12-25), the 12-24 overnight handoff, `metrics-latest.json`, `focus.md` (newest steer 12-25 12:04 AM, Panini), `scripts/report-ready-queue.mjs`.
- Inbox, three filings since the last pass, none needing action from this pass:
  - `2026-12-24T2240Z` (main red, unregistered UFC pin): cleared by 3:28 PM PT per the 5:33 PM filing.
  - `2026-12-25T0136Z` (Ballerz trait board over its 8 s bound): resolved 6:00 PM PT (`20261225020022`). Post-ship read below: the error group last fired 5:18 PM PT, before the fix.
  - `2026-12-25T0438Z` (`ballerz-evm-logs` cursor alert): resolved 8:54 PM PT by a bounded mute. The 3:37 AM PT run has not happened yet; its own filing asks for that read after it.
- Collision: commits from 11:34 PM to 12:43 AM PT by other threads, the last code commit `2b20a98` deployed READY (`dpl_9krL71enZSrTidKNxg6nsoMzzjxc`). Under the pacing rules a code push before ~1:40 AM is out, and nothing tonight needed one.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; `stalled_pipelines` `[]`; `check_when_others_timeout_blind()` 0; TS UUID sentinel 0; trust precompute 5.3 h old (breach 13).
- **Trust breach: `public_board_slow_count` = 5.** From `public_board_liveness_history`, the 10:28 PM PT 12-24 sweep had 4 of 48 boards over 5 s: `v_topshot_parallel_premiums` 31.9 s, `candy_offer_spread_board` 14.1 s, `allday_scarcity_board` 13.1 s, `candy_secondary_board` 8.8 s. The 4:28 PM sweep had one (`v_topshot_parallel_premiums` 8.7 s), the two before that none. The 10:28 PM sweep sat inside the busiest stretch of the night (migrations and pushes from several threads 9:28–10:34 PM). One sweep under load, same shape as the 10-04 case in `focus.md`. Next sweep 4:28 AM PT; re-file only if it is slow too. `v_topshot_parallel_premiums` is the one board slow on three of the last five sweeps.
- Pipeline alerts: high `ufc-aptos-census` failure_rate (Geomi credit cap until Jan 1; Declined list), medium `pinnacle-wmc-render-id` (Atlas Cloudflare challenge, capped by design), the rest info-level Atlas 403 base rate.
- `pipeline_fails_24h`: `atlas-pack-market` 25, `panini-collector-walk` 10, everything else 1–5. Smaller than last night (162 for `atlas-pack-market`).
- Statement-timeout rows in `pipeline_runs`: **25 in 24 h vs 14 the 24 h before.** Spread over 11 hours of the day (largest: 6 at 8 AM PT 12-24), none clustered, the same pipelines as before (`analytics-smoke`, `refresh-insights-cache`, `price-recent-topshot-rips`). At 1:05 AM PT two sessions in IO wait, both `run_sold_container_open_search`. Not a spell.
- Vercel prod: `2b20a98` READY. 50 error groups in 24 h (36 last night). Top: `/sealed` board 10 s bound 31 (9 last night; first seen 12-22, last 11:13 PM PT), `analytics_packs_summary` 57014 refreshes 21 (a class the 12-24 11:45 AM steer names), pack-detail `ev_contributors` 5 s bound 21 (seen since 09-30), ipfs-media "another gateway answered first" 15 (by design). Four `PGRST002` schema-cache groups at 10:28 AM–12:09 PM PT 12-24 match migration applies.
- `sealed_board` in `pg_stat_statements`: mean 0.6–1.4 s, max 24–27 s, about 7–12k blocks a call. A tail, not a per-call cost: watch item below.
- Client-error beacon: 1 in 24 h, a React #418 hydration error from a HeadlessChrome agent on a Candy set page (10:23 AM PT). A test agent, not a collector.

### Deltas vs 12-24

| | 12-24 | 12-25 |
|---|---|---|
| Top Shot HIGH+MED | 7,682 | 7,618 |
| Panini HIGH+MED | 31,369 | 31,662 |
| All Day HIGH+MED | 1,727 | 1,700 |
| Pinnacle HIGH+MED | 990 | 1,023 |
| Candy HIGH+MED | 170 | 162 |
| Golazos HIGH+MED | 9 | 9 |
| Editions (Panini / Candy) | 76,261 / 21,880 | 76,868 / 22,012 |
| DB size | 77,073 MB | 77,859 MB |
| unmapped_sales open | 1,058 | 1,058 |

### Accuracy (R125, 7-day backtest)

- Top Shot: published ALL ratio 0.947, abs err 15.0 %; naive `last3_median_30d` 1.000, 13.4 %. HIGH published 0.905 vs naive 0.950 (fifth night near 0.90).
- All Day: published ALL ratio **0.857** (0.867 last night), abs err 20.0 %; naive 0.818, 24.0 %. Published still beats naive on both and naive fell further, so the market is moving above trailing sales. The paired-vs-naive watch was due ~12-25: published remains ahead of naive; neither is at 0.90.

## Post-ship watch

- Ballerz trait board stored (`20261225020022`, 6:00 PM PT): the `get_ballerz_trait_board` error group last fired 5:18 PM PT. Cleared.
- Trophies last-sale ship (11:58 AM PT 12-24): its two error groups last fired 12:11 and 12:12 PM PT. Cleared.
- 12-25 ships (store recorder order, Panini names, movers, holder audit, two-h1 check, physical cards): no error group names any of them in the 24 h list. Too new for more than that.
- Daily wmc prune: **not reached 535** of 566 candidates (7:54 PM PT 12-24 run, stopped early at its 120 s budget, 31 pruned), against 277 the run before. Worse, not better. Likely the 12-23 wave reshape changing who is a candidate, not measured.

## Shipped

Nothing. No candidate was in the SHIP set, and seven threads had shipped in the 90 minutes before this run.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 8 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`; add the 12-21 6.5 h spell and the 12-22 ~4:50 PM PT spell.
2. **[P2, Trevor, 9 nights] Plan usage.** This run fired on time.
3. **[watch, 8 nights] Top Shot MEDIUM in the $2–10 band.**
4. **[watch, 8 nights] All Day paired vs naive.** Due ~12-25: published 0.857 / 20.0 % vs naive 0.818 / 24.0 %. Published ahead; both below 0.90. Keep a week more or close by whoever owns the estimator.
5. **[watch, 9 nights] Daily wmc prune backlog** — 535 not reached tonight (277 last night). Close at 0. Someone should check whether the 12-23 wave change widened the candidate set (566).
6. **[watch, 5 nights] Top Shot published FMV HIGH ratio 0.905 vs naive 0.950.** Trigger not met.
7. **[watch, 19 nights] `/nba-top-shot/collection` plain-object rejection.** No error group in 24 h.
8. **[P3, any session, 17 nights] Candy Market cold read.** Two `candy collection index` 8 s bound events in 24 h (`/[collection]/collection.rsc`). Low.
9. **[P3, Claude Code, 5 nights] `get_wallet_tc_report` cold cost.** Not in tonight's 24 h groups.
10. **[watch, 1 night, new] `/sealed` board 10 s bound: 31 events, 25 users in 24 h** (9 last night). `sealed_board` mean 0.6–1.4 s, max ~27 s. A tail. If it is above 20 a day again tomorrow, profile the slow calls by parameter (`p_game`, view) rather than the mean.
11. **[watch, 1 night, new] `public_board_slow_count` 5** from one 10:28 PM PT sweep under load. Re-read the 4:28 AM PT sweep; `v_topshot_parallel_premiums` is slow on 3 of the last 5.

### Closed tonight

- 12-24 items 10 and 11 (wallet-intel precompute, two tasks with connectors) were already closed in that handoff.

## Failed / reverted

Nothing.
