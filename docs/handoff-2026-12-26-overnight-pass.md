# Overnight pass — 2026-12-26 (~1:00–1:20 AM PT, scheduled, cloud)

**GREEN with one board-timing breach · 0 shipped · idle: collision (another session is live: its last commit `c386169` landed ~1:00 AM PT and holds a built code push for after the design session's next deploy; last production code deploy `93db48e` ~12:03 AM PT) + routed-to-trevor · oldest routed: wmc prune backlog watch, 10 nights.** Items routed 3+ nights: plan usage (10), wmc prune backlog (10), Supabase fsync-stall support question (9), Top Shot MEDIUM $2–10 band (9), All Day paired vs naive (9), Top Shot HIGH ratio (6), `get_wallet_tc_report` cold cost (6).

> This run pushed from the cloud clone (`git push --dry-run` exit 0). No environment blocker.

## What was reviewed

- Gates: no `docs/FREEZE.md`; DB `now()` 09:02Z = 1:02 AM PT, inside the overnight window; shell clock agrees. The clone started on a detached HEAD at `c386169`; reset onto `main` = `origin/main` before any work.
- Ledger top (entries through 12:02 AM PT 12-26), the 12-25 overnight handoff, `metrics-latest.json`, `focus.md` (newest steer 12-25 7:05–8:40 PM, evening-audit thread), `scripts/report-ready-queue.mjs`.
- Inbox: one filing since the last pass, `2026-12-26T0735Z` (E2E DOM Smoke red on `89365ad`). Already marked ✅ RESOLVED in INDEX by the 12:02 AM PT push (`98c8486`, the test opens the binder's Filters fold). No action from this pass. The two 12-25 Candy art mirror filings are also marked resolved.
- Collision: production deploys since midnight are `93db48e` READY (`dpl_J24aEstoodnPBeiw6kzMpdECAXcw`, ~12:03 AM PT) and three docs-only tips CANCELED by the ignore step. Another session is working right now and has a held code push queued behind a third session's deploy. A code push from this pass would take that slot; nothing tonight needed one.

## Post-ship watch (other sessions' ships in the last 24 h)

- **Pinnacle burns fix (10:48 PM PT 12-25):** `pinnacle-burns` 8 runs since 11 PM PT, 8 ok (was 4 timeouts on 12-25). Holding.
- **Rookie boards stored header (12:02 AM PT 12-26):** the `rookies/stats` 8 s error group last fired 6:17 PM PT 12-25, before the fix; `refresh-insights-cache` 8 of 8 ok since 11 PM PT. Holding; the `pg_stat_statements` call-count read named in the ledger is for a later session (it needs a day of calls).
- **Candy board kept for an hour (10:48 PM PT):** `api/candy-properties` group 3 in 24 h, all before the deploy window by its own entry. Too early to read.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; `stalled_pipelines` `[]`; `check_when_others_timeout_blind()` 0; TS UUID sentinel 0; trust precompute 5.3 h old (breach 13).
- **Trust breach: `public_board_slow_count` = 1.** `v_topshot_parallel_premiums` 8.5 s at the 10:28 PM PT sweep and 5.7 s at 4:28 PM PT; no other board over 5 s in 14 h. That view is now slow on most sweeps of the last two days (see queue item 10).
- Pipeline alerts: medium `ufc-aptos-census` failure_rate (3/8; Geomi credit cap until Jan 1, on the Declined list), the rest info-level Atlas Cloudflare 403 base rate and the designed `no nft` hydrate 400s.
- `pipeline_fails_24h`: largest `atlas-pack-market` 7 and `topshot-store-sales` 7 (25 and 10 tops last night). `pinnacle-burns` 4, all before its 10:48 PM fix.
- Statement-timeout rows in `pipeline_runs`: 22 in 24 h vs 25 the 24 h before. Not a spell.
- Vercel prod: `93db48e` READY. 50 error groups in 24 h (the cap; 50 last night). Top: ipfs-media "another gateway answered first" 82 (by design), `/sealed` board 10 s bound 12 (31 last night; last 8:37 AM PT 12-25), `analytics_packs_summary` 57014 background refreshes ~28 across three groups (the 12-24 steer's class; kept answer served), `panini-pack-market/ev` 8 s 8.
- Client-error beacon: 0 in 24 h.

### FMV accuracy (R125, 7-day backtest)

| | published ALL | naive last3 ALL | published HIGH | naive HIGH |
|---|---|---|---|---|
| Top Shot | 0.950 / 14.8 % | 1.000 / 13.0 % | 0.941 / 10.5 % | 0.955 / 9.1 % |
| All Day | 0.864 / 20.0 % | 0.833 / 23.1 % | 0.900 / 11.1 % | 1.000 / 10.0 % |

### Deltas vs 12-25

| | 12-25 | 12-26 |
|---|---|---|
| Top Shot HIGH+MED | 7,618 | 7,609 |
| Panini HIGH+MED | 31,662 | 31,974 |
| All Day HIGH+MED | 1,700 | 1,701 |
| Pinnacle HIGH+MED | 1,023 | 1,037 |
| Candy HIGH+MED | 162 | 156 |
| Golazos HIGH+MED | 9 | 9 |
| Editions (Panini / Candy) | 76,868 / 22,012 | 77,564 / 22,012 |
| DB size | 77,859 MB | 78,136 MB |
| unmapped_sales open | 1,058 | 1,057 |

## Shipped

Nothing. No item tonight was both in the SHIP set and free of the collision with the live session.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 9 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`; add the 12-21 6.5 h spell and the 12-22 ~4:50 PM PT spell.
2. **[P2, Trevor, 10 nights] Plan usage.** This run fired on time.
3. **[watch, 9 nights] Top Shot MEDIUM in the $2–10 band.** Not re-measured tonight.
4. **[watch, 9 nights] All Day paired vs naive.** Published 0.864 / 20.0 % vs naive 0.833 / 23.1 %. Published still ahead; both under 0.90. Past its 12-25 due date: whoever owns the estimator should close or extend it.
5. **[watch, 10 nights] Daily wmc prune backlog** — not re-measured tonight (535 of 566 not reached on 12-25). Close at 0.
6. **[watch, 6 nights] Top Shot published FMV HIGH ratio 0.941 vs naive 0.955** (0.905 / 0.950 on 12-25). Moving toward naive; trigger not met.
7. **[P3, Claude Code, 6 nights] `get_wallet_tc_report` cold cost.** Not in tonight's 24 h groups.
8. **[watch, 2 nights] `v_topshot_parallel_premiums` slow on the liveness sweep** (8.5 s at 10:28 PM PT, 5.7 s at 4:28 PM PT, 31.9 s the night before). The only board over 5 s in 14 h. If it is over 5 s on the 4:28 AM PT sweep too, profile it (blocks a call, not seconds) in a daytime session.

### Closed tonight

- 12-25 item 7, `/nba-top-shot/collection` plain-object rejection (19 nights): no error group in 24 h on a second night running. Closed; reopen on a new group.
- 12-25 item 8, Candy Market cold read (17 nights): the 12-25 7:05 PM steer (item 3) says its `revalidating cache with key` lines are background refreshes that serve the kept answer. One `candy_collection_index` 8 s group of 4 in 24 h remains, which the steer covers. Closed as the steer asks.
- 12-25 item 10, `/sealed` board bound: 12 events in 24 h (31), under the 20-a-day line set last night. Closed.
- 12-25 item 11, `public_board_slow_count` 5: down to 1; carried as item 8 above, narrowed to the one view.

## Failed / reverted

Nothing.
