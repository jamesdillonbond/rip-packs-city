# Overnight pass — 2026-12-28 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN at 1:02 AM PT · 0 shipped · idle: routed-to-trevor / routed-to-claude-code · oldest routed: Plan usage (P2, Trevor) and the wmc prune backlog watch, 12 nights each.

⚠ Items routed 3+ nights: Supabase Support fsync question (11 nights), Plan usage (12), Top Shot MEDIUM $2–10 watch (11), All Day paired-vs-naive watch (11), wmc prune backlog watch (12), Top Shot HIGH ratio watch (8), `get_wallet_tc_report` cold cost (8).

Mode: normal overnight window (DB `now()` 09:02Z = 1:02 AM PT; the shell clock agrees). No FREEZE. `git push --dry-run` clean from the cloud clone (it started on a detached HEAD at the same commit as `main`; switched to `main` before any work). The laptop folders were not used.

> ⚠ Nothing in this pass was blocked by the environment. Trevor's machine and Claude Code push normally; commit as usual.

## What was reviewed
- `rpc_ops_snapshot()` at 1:02 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; stalled `[]`; trust 44 of 44 ok, 0 breaches; `trust_precompute_max_age_hours` 5.34 (breach 13); `public_board_slow_count` 0; sentinel TS UUID editions 48 h 0; function search-path drift `[]`.
- Pipeline alerts: all info-level Atlas / Flow 403 and 400 rows with their own attribution text, plus `candy-owner-cards-upstream-403` at high (known since 12-14: candy.io has challenged every read since 12-13; 32 Solana big spenders unnamed, nothing written wrong; no action possible from this egress). `ufc-aptos-census` no longer appears.
- Pipeline failures 24 h: `topshot-store-sales` 69 (30 last night) and `atlas-pack-market` 55 (22). Read per hour over 48 h: 3 to 17 failures an hour out of 60 runs, spread across the day, highest at noon PT 12-27; errors are the lanes' own "every answer failed: N" / "N page(s) failed" lines. That is the Atlas challenge base rate on two every-minute lanes, rising with daytime traffic, not a new fault; both lanes re-ask on the next tick. Statement-timeout kills in `pipeline_runs`: 8 in the last 24 h against 10 the 24 h before. No spell.
- Production deploy: `f1303fe` READY (`dpl_6DUAwVVQYwQYdqoHARGYgxo2crQQ`, the daily Discord post commit). Later tips `9913fc5` and `8cc4e6c` are docs-only and were canceled by the ignore step, as expected.
- Vercel runtime errors, 3 h to 1:03 AM PT: 10 groups, each 1 or 2 occurrences (21 groups last night). MFL listing board 8 s (2), Candy collection index 8 s (1), Ballerz team header 8 s (1, Alaska Whales), Panini movers chip 3 s, Panini set slug 8 s, sniper feed 8 s, pack lifecycle 5 s (1 each). All honest degraded-panel paths already tracked. `candy/property-board` (queue item 9) does not appear tonight.
- Inbox: one filing since the last pass, `2026-12-27T1640Z` (Ballerz team header not shown for 7 teams). Disposition: covered by ledger 8:25 AM PT 12-27, item 54 (`20261227162532`, the team summary reads about 2,400 blocks against 12,780); the filing's 6 h window ends minutes after that change. Tonight's 3 h window shows 1 header miss. Nothing for this pass to add. Inbox left untouched (append-only).
- Dashboards: `rpc-live-health` and `rpc-deploys-and-cost` only; no monitor flag; nothing repaired.
- Post-ship watch: the 12-27 daytime ships (games card index, Dort alias delete, Panini league totals, pack value 5 s answer, signed-out profile check, Discord post off) are covered by the one-time read `trig_01HC4W1VKibyeRnPp6t3Uzxz` at 1:10 PM PT today (focus steer 12-27 3:30 PM PT, item 5). Not repeated here. No error group tonight traces to any of them.

## Accuracy (R125), `fmv_sales_backtest(…, 7)`
| | published ratio / abs err | naive last3 ratio / abs err | HIGH published / naive |
|---|---|---|---|
| Top Shot | 0.967 / 13.0 % (n 18,982) | 1.000 / 11.8 % | 0.947 / 1.000 |
| All Day | 0.889 / 20.0 % (n 2,056) | 0.867 / 24.0 % | 0.900 / 1.000 |

Top Shot ALL 0.955 → 0.967; HIGH unchanged at 0.947. All Day unchanged and still ahead of naive.

## Deltas vs last night
FMV HIGH+MED: Top Shot 7,609 → 7,609 (1,918 + 5,691), Panini 32,037 → 32,253, All Day 1,705 → 1,701, Pinnacle 1,096 → 1,226, Candy 150 → 151, Golazos 9 → 9, UFC 0. Editions: Panini 77,836 → 78,145, Candy −1. DB size 74,942 → 75,665 MB. Open `unmapped_sales` 1,057 → 1,057.

## Shipped
Nothing. Every open item is route code, a Trevor decision or a watch; none is in the unattended ship set.

## Queued for Trevor / Claude Code
1. **[P2, Trevor, 11 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`; add the 12-21 and 12-22 spells.
2. **[P2, Trevor, 12 nights] Plan usage.** This run fired on time.
3. **[watch, 11 nights] Top Shot MEDIUM in the $2–10 band.** Not re-measured.
4. **[watch, 11 nights] All Day paired vs naive.** Published 0.889 / 20.0 % vs naive 0.867 / 24.0 %, the same as last night. Past its due date: whoever owns the estimator should close or re-date it.
5. **[watch, 12 nights] Daily wmc prune backlog.** Not re-measured.
6. **[watch, 8 nights] Top Shot published HIGH ratio 0.947 vs naive 1.000.** Trigger not met.
7. **[P3, Claude Code, 8 nights] `get_wallet_tc_report` cold cost.** Not in tonight's error groups.
8. **[P3, Claude Code, 2 nights] `candy/property-board` 8 s timeouts.** None in tonight's 3 h window; close if it stays absent tomorrow.

Closed tonight: **`v_topshot_parallel_premiums` watch** — `public_board_slow_count` 0 for a second night, as the 12-27 handoff set as its close condition.

The evening-audit thread's own queue (P2 items 4, 5, 25, 28; P3 items; Trevor's 3, 11, 17, 18, 23, 58) stays in `docs/handoff-2026-12-23-evening-full-audit.md`, per focus steer 12-27 3:30 PM PT item 6.

## Failed / reverted
None.
