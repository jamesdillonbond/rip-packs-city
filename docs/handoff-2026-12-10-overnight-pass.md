# Overnight pass — Thu 2026-12-10 (~1:02–1:10 AM PT)

**GREEN (1 trust breach, explained below) · 0 shipped · idle: blocked (pacing rule 5 — 7 statement-timeout kills 10:05 PM → 1:05 AM PT vs 0 / 1 / 2 the three nights before) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 7 nights.**

Items routed 3+ nights (all P3 or watches, none broken): board-census ladder rule (7), UFC price-withdrawal rule from Fri 12-11 (7), `get_set_activity` timeouts #266 (5), unsold-tier-comps (5), Candy Sunday prune 12-13 (5), `candy-tier-median-fmv` (5), `/nba-top-shot/collection` plain-object rejection (4).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the cloud clone (dry-run exit 0). The scheduler listed two laptop folders, but `device_bash` and `device_list_dir` both answered "no folders are connected to this session", so the mount lock (`docs/overnight/.lock`), the mount FREEZE check and the stranded-output sweep were **skipped** (`docs/FREEZE.md` is absent on origin). Trevor's machine and Claude Code push normally. Nothing here is a fact about the repo.

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; newest `sales.ingested_at` 4 min earlier; shell clock agrees. Genuine overnight run.
- Production `485b9aa` (`dpl_GdXufUEvUrETRhUpRdwNcEAoiiQj`, READY, ~11:55 PM PT 12-09). The docs tip `69ba2e2` was correctly CANCELED by `ignoreCommand`.
- The 12-09 evening Cowork pass (9:08 PM PT, "work autonomously for the next 8 hours") may still be running until ~5 AM PT. It owns its watches; this pass read them and did not act on them.

## Health (Section 2)

- `rpc_ops_snapshot()` 1:03 AM PT: security invariants / secdef-anon / RLS-off / anon write holes all `[]`. `stalled_pipelines` `[]`. R118 WHEN-OTHERS blind 0. `trust_precompute_max_age_hours` 5.35 (breach 13).
- **Trust breach: `public_board_slow_count` = 3** (breach 1). It reads the 10:28 PM PT liveness sweep (`public_board_liveness_state`): `v_topshot_parallel_premiums` 12.6 s, `pack_table_rows` 3.9 s, `topshot_2025_rookie_cohort_stats` 3.3 s, all `count(*)` with rows and no error. The sweep ran in the evening's busiest stretch (kills below). `/insights/parallel-premiums` reads its snapshot, not the view, and that snapshot refreshed on every `refresh-insights-cache` tick from 11:22 PM PT on (100 rows). **No user-facing effect; re-read at the next sweep.** `public_board_empty_count` 0.
- **Statement-timeout kills, 10:05 PM → 1:05 AM PT: 7** (prior three nights, same window: 0 / 1 / 2). `refresh-insights-cache` parallel-premiums leg ×3 (10:07, 10:22, 11:07 PM — each a partial run; the next tick refreshed the snapshot, longest gap 45 min; 4 in 72 h, all since 5 PM 12-09), `refresh_wmc_fmv_changed` ×2 (30 s cap, the 30-min lookback re-covers it), `pinnacle-metadata-backfill` discovery ×1, `lock-check-batch` nba_top_shot ×1. None since 12:10 AM PT. This is pacing rule 5 (3+ above the highest prior night): **no production push or page sweep this pass.**
- `pipeline_alerts`: `candy-editions-ingest` failure_rate (2/5 in 3 days; `metadata fetch failed for 47 of 266 unhydrated cards`, skipped not written — Helius 429s, known), plus the usual `info` rows (Atlas 403 at the base challenge rate, Flow `no nft` 400s by design).
- `pipeline_fails_24h`: `panini-collector-walk` 10 (all before the fix reached the runner, below), `refresh_wmc_fmv_changed` 7, `atlas-pack-market` 6, `candy-wallet-refresh` 5 (all before the 5:29 PM PT fix), `wallet-backfill-*` 8, the rest ≤ 3. Every lane has an ok run after its last failure.
- **Vercel runtime errors (12 h): 17 groups, all count ≤ 6.** `collection-snapshot` 20 s read timeout ×6 (2 users), `get_set_activity` background revalidation timeouts (#266, ~6, plus 1 "degrading to empty" at 5:02 PM PT), team-hub panel 10 s bounds ×3, the 10:23 PM PT wallet-backfill 300 s (answered by the evening pass). Nothing new in kind.
- **Client-error beacon (24 h): 0 rows.**
- **FMV accuracy (R125), Top Shot 7 d:** published ALL n 22,862, median abs err **15.3 %**, within ±25 % **65.0 %**, median_ratio **1.000** (naive last-3: 16.3 % / 64.1 %). HIGH within ±25 % 76.7 %. All Day not re-read (the evening pass read it at 9 PM PT: ratio 1.125, the sub-$1 band).
- **Deltas vs the 12-09 metrics:** HIGH+MED Top Shot 7,327 → **7,427** (+100), Panini 26,026 → **26,135** (+109), All Day 1,696 → 1,703, Pinnacle 688 → 685, Candy 148 → 150, Golazos 5 → 4, UFC 0. Editions Panini 62,787 → 63,005, Candy 21,594 → 21,606. DB 67,004 → 67,313 MB. `unmapped_sales` open 1,061 → 1,063.

## Post-ship watch (the 12-09 evening pass's four ships)

| change | read | verdict |
|---|---|---|
| Panini collector walk `8bc4230` | `panini-collector-walk` rows since 11 PM PT: **15 of 15 ok**; collections that needed a reload (`loads = 2`) **6 of 153 (3.9 %)**, against 413 of 921 (44.8 %) in the 30 h before | ✅ **Working.** The laptop runner has picked it up. Close the watch after one full day at this rate. |
| Candy card asks on chain `34cdbbf` | 11:47 PM PT market run read by the evening pass (ok, chain errors 0); the indexer's first post-deploy run is 1:35 AM PT, after this read | no regression; indexer still to read |
| stats-sync chunk retry | no `player-stats-sync` run since the deploy (last 7:21–7:24 PM PT, pre-fix) | not yet exercised |
| wallet-backfill `phase_ms` `485b9aa` | two whale runs, 12:02 AM (281 s) and 12:07 AM (259 s) PT, wallet `0x8e58…`: **`walk` 220 s / 218 s** of the total; `post_pass` 29 s / 37 s; `stamp` 29 s once (0.7 s the next run) | ✅ field present. **The walk dominates**, not the post-pass — so the evening queue's item 12 ("if `post_pass` dominates, bound it") does not apply on this sample. Neither run crossed 290 s; keep the watch for one that does. The single 29 s `stamp` is worth a second look if it repeats. |

No ship from the last 48 h correlates with a regression; nothing reverted.

## Inbox

- `2026-12-10T0715Z` (wallet-backfill 309 s row): answered by the evening pass (INDEX ✅).
- `2026-12-10T0108Z` (5:05 PM PT IO spell; two SYMPTOMS, "re-measure in a quiet window"): **re-measured.** Item 1 — `candy-wallet-refresh` since 5:30 PM PT: **8 of 8 ok**, max 30.5 s (the 5:29 PM PT budget + continuation fix). Item 2 — entity-section timeouts: the 12 h Vercel read above, within the #266 watch (its 72 h read is PART 2 of the 12-12 1:17 PM PT task). Disposition: **resolved / folded into #266.** (Inbox is append-only; this line is the record. The INDEX marker is left for an attended session.)
- `2026-12-09T1815Z` (board-census reads from the Smoke Tests logs): acted on 12-09 (allday-serial-premiums on the ladder); this pass did not re-read the census because the last read was 46 / 46 ok after `34cdbbf`.

## Shipped

Nothing. Pacing rule 5 (kills) stopped production pushes and sweeps, a concurrent autonomous session may still be active, and nothing open is both broken and in the SHIP set.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 7 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named (last census 46 / 46 ok).
2. **[watch, 7 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. Not due.
3. **[watch, 5 nights] `get_set_activity` / entity-section timeouts (#266).** 12 h: ~6 background revalidation timeouts + 1 "degrading to empty". The 72 h read is PART 2 of the 12-12 1:17 PM PT scheduled task.
4. **[watch, 5 nights] `rpc-topshot-unsold-tier-comps`.** Act only on 3+ failures in 7 evenings.
5. **[watch, Cowork, 5 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.** Not due.
6. **[watch, Cowork, 5 nights] `candy-tier-median-fmv` (job 977).** A filing only after two failures in a row.
7. **[P3, Claude Code, 4 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Beacon 0 rows in 24 h.
8. **[P3, Claude Code, 2 nights] Port the census REUSE path to `candy-editions-ingest`** (evening handoff item 8). Tonight's `candy-editions-ingest` failure-rate alarm (47 of 266 unhydrated cards, Helius 429) is that lane re-fetching.
9. **[P3, any session, 2 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err` (none in 12 h).
10. **[watch, 3 nights] Job 886 close condition (72 clean runs to 8:41 PM PT 12-11)** and job 990 parallel-on-base through 12-10.
11. **[P3, Claude Code + Trevor's call, 2 nights] UFC "Hype" editions have no series the site can show** (evening handoff item 11).
12. **[watch, 2 nights] `/api/wallet-backfill` past 290 s: read `extra.phase_ms`.** First two whale rows: walk-bound (220 s). If a >290 s row is also walk-bound, the lever is the walk's page budget, not the post-pass.
13. **[watch, new] `public_board_slow_count` and the `refresh-insights-cache` parallel-premiums leg.** 4 leg timeouts in 72 h, all after 5 PM 12-09, during busy evening stretches; snapshot refreshed every tick since 11:22 PM PT. Act if the leg fails on 3+ ticks in a row (the snapshot would then age past 45 min), or the next liveness sweep still shows `v_topshot_parallel_premiums` over 10 s in a quiet hour.

## Failed / blocked / reverted

None failed or reverted. Blocked: production shipping (pacing rule 5); mount lock / FREEZE / stranded sweep (no folders connected to this session).
