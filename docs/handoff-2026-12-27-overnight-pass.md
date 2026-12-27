# Overnight pass — 2026-12-27 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN at 1:02 AM PT · 0 shipped · idle: routed-to-trevor / routed-to-claude-code · oldest routed: Plan usage (P2, Trevor) and the wmc prune backlog watch, 11 nights each.

⚠ Items routed 3+ nights: Supabase Support fsync question (10 nights), Plan usage (11), Top Shot MEDIUM $2–10 watch (10), All Day paired-vs-naive watch (10), wmc prune backlog watch (11), Top Shot HIGH ratio watch (7), `get_wallet_tc_report` cold cost (7).

Mode: normal overnight window (DB `now()` 09:02Z = 1:02 AM PT; the shell clock agrees). No FREEZE. `git push --dry-run` clean. The laptop folders were not used.

## What was reviewed
- `rpc_ops_snapshot()` at 1:02 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; stalled `[]`; trust 44 of 44 ok, 0 breaches; `trust_precompute_max_age_hours` 5.34 (breach 13); `public_board_slow_count` 0 (was 1 last night); sentinel TS UUID editions 48 h 0.
- Pipeline alerts: `ufc-aptos-census` failure_rate medium (2 of 6 in 3 days; filed 12-16, pools across fixes); the rest are info-level Atlas/Flow 403/400 rows with their attribution text. Nothing new.
- Pipeline failures 24 h: `topshot-store-sales` 30 (every-minute lane, known), `atlas-pack-market` 22, wallet backfills 7+7, the rest 1–4. Statement-timeout kills in `pipeline_runs`: 10 in the last 24 h against 22 in the 24 h before. No spell.
- Production deploy: `f9c9b01` READY (`dpl_Hw5rcH7NY5qD89P46ofBcy9NiWYa`, created about 11:51 PM PT 12-26). The docs-only tip `fc57b20` was canceled by the ignore step, as expected.
- Vercel runtime errors, 3 h to 1:03 AM PT: 21 groups, all low counts. Top: `mfl-player-catalog` 8 s read 5 (5 visitors, `/[collection]/market`; queue item 52 in the evening-audit handoff), `candy/property-board` 8 s 4 + 4 (3 visitors; background refresh of a kept read), `wallet_held_pack_value` 57014 4, `ballerz-team` 8 s 3. No 5xx cluster read; these are honest degraded-panel paths already tracked.
- Inbox: the two filings since the last pass (12-26 11:33 AM PT board census / MFL prerender, and 12-26 5:30 PM PT MFL catalog + wallet pack value). Both already carry a measured ↪ section from the evening-audit thread; nothing for this pass to add. Inbox left untouched (append-only).
- Dashboards: only `rpc-live-health` and `rpc-deploys-and-cost` remain (focus steer 12-26 6:20 PM PT). No monitor flag against either; nothing repaired.
- Collision: a Claude Code session pushed code through 11:51 PM PT. Its two code ships (Drops refresh wait 22bf171, MFL listings keep f9c9b01) are its own post-ship work, and it recorded read-backs in `fc57b20`. I did not re-measure them beyond the error groups above (no new group traces to either).

## Accuracy (R125), `fmv_sales_backtest(…, 7)`
| | published ratio / abs err | naive last3 ratio / abs err | HIGH published / naive |
|---|---|---|---|
| Top Shot | 0.955 / 13.5 % (n 20,933) | 1.000 / 12.4 % | 0.947 / 1.000 |
| All Day | 0.889 / 20.0 % (n 2,088) | 0.867 / 24.0 % | 0.900 / 1.000 |

Top Shot HIGH ratio 0.941 → 0.947. All Day published 0.864 → 0.889 and still ahead of naive; both still under 0.90 for All Day ALL.

## Deltas vs last night
FMV HIGH+MED: Top Shot 7,609 → 7,609 (1,937 + 5,672), Panini 31,974 → 32,037, All Day 1,701 → 1,705, Pinnacle 1,037 → 1,096, Candy 156 → 150, Golazos 9 → 9, UFC 0. Editions: Panini 77,564 → 77,836, Candy +1. DB size 78,136 → 74,942 MB (down 3.2 GB; not attributed tonight). Open `unmapped_sales` 1,057 → 1,057.

## Shipped
Nothing. Every open item is route code, a Trevor decision or a watch; none is in the unattended ship set.

## Queued for Trevor / Claude Code
1. **[P2, Trevor, 10 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`; add the 12-21 and 12-22 spells.
2. **[P2, Trevor, 11 nights] Plan usage.** This run fired on time.
3. **[watch, 10 nights] Top Shot MEDIUM in the $2–10 band.** Not re-measured.
4. **[watch, 10 nights] All Day paired vs naive.** Published 0.889 / 20.0 % vs naive 0.867 / 24.0 %. Published ahead; past its due date — whoever owns the estimator should close or re-date it.
5. **[watch, 11 nights] Daily wmc prune backlog.** Not re-measured. The 3.2 GB DB drop may be related; check before closing.
6. **[watch, 7 nights] Top Shot published HIGH ratio 0.947 vs naive 1.000.** Trigger not met.
7. **[P3, Claude Code, 7 nights] `get_wallet_tc_report` cold cost.** Not in tonight's error groups.
8. **[watch, 3 nights] `v_topshot_parallel_premiums`.** `public_board_slow_count` 0 tonight; acted on per ledger. Close if it stays 0 tomorrow.
9. **[P3, Claude Code, 1 night] `candy/property-board` 8 s timeouts** — 4 in 3 h from 3 visitors on Candy collection, edition and market pages and `/api/candy-properties`, as kept-read background refreshes. Read its cost before acting; may be the same cold-read class as the closed Candy Market item.

Closed tonight: 12-25 items 7, 10 and 11 stay closed (no new group).

## Failed / reverted
None.
