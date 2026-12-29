# Overnight pass — 2026-12-29 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN at 1:03 AM PT · 0 shipped · idle: routed-to-trevor / routed-to-claude-code. The evening's autonomous Claude Code / Cowork sessions shipped heavily up to 11:43 PM PT; nothing in the unattended ship set was left for this pass.

Mode: normal overnight window (DB `now()` 09:03Z = 1:03 AM PT; shell clock agrees; newest `sales.ingested_at` 30 s earlier). No FREEZE. The clone started on a detached HEAD at `origin/main` (`5f68754`); switched to `main` before any work. `git push --dry-run` clean. Laptop folders not used.

## What was reviewed
- `rpc_ops_snapshot()` 1:03 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; stalled `[]`; trust 44 of 44, 0 breaches; sentinel TS UUID editions 48 h 0.
- Pipeline alerts: five info-level rows (Atlas market feed 403 4 of 587, pack-pull "no nft" 400s 41 of 278 — designed outcome, pack identity 403 ×4, pack ask book 403 30 of 730, on-demand Atlas 403 44 with 2,824 200s). Each carries its own attribution; last successful ticks 09:03Z. Nothing to do.
- Pipeline failures 24 h: `topshot-store-sales` 54 (69 last night), `atlas-pack-market` 45 (55): the Atlas challenge base rate on two every-minute lanes, lower than last night. Everything else ≤ 9.
- Production deploy: `389f343` READY (`dpl_41PTLpUi93tvN4urWHZiP8YJD358`). The two later tips (`e0dbcd0`, `5f68754`) are docs-only and were canceled by the ignore step, as expected. CI on `389f343`: no failed check runs (three docs-only/a11y jobs skipped).
- Vercel runtime errors, 3 h to 1:03 AM PT: 17 groups, 1 to 5 each. Largest: `/api/public/wallet-packs` held-pack value 57014 ×5 (handoff item 59 of the evening audit, open), Candy issue packs 8 s ×3, flow-items sales 8 s ×3, MFL listing board 8 s ×2+2, analytics-smoke saturated ×2, one `/api/fmv-recalc` 300 s timeout. All are known read timeouts at low counts.
- Dashboards: `rpc-live-health` and `rpc-deploys-and-cost` only (focus steer 12-26 6:20 PM PT); no monitor flag; nothing repaired.

## Inbox dispositions
- `2026-12-29T0440Z` (Top Shot sold-floor breach 210/171): already closed by the 9:47 PM PT 12-28 ledger entry (sold floors back to 6 a tick at 9:30 PM; a real sales wave).
- `2026-12-29T0740Z` (job 303 `rpc-refresh-wmc-fmv-changed` at its 6-min budget since 9 PM): **draining, not closed.** Hourly average run length (PT): 9 PM 268 s · 10 PM 324 s · 11 PM 251 s · 12 AM 188 s; 0 failed runs. Per run since 11:27 PM: 336, 155, 0, 326, 338, 109, 2, 286, 66, 326 s, so it now finishes early on about half its ticks instead of every run sitting at the budget. The 10:46 PM PT ledger entry already measured that the jobs added that evening are not the readers (pgss). Re-read the 1 to 4 AM PT hours tomorrow; close if the hourly average is under ~60 s, else do the filing's step (2).
  - The two jobs it named: `rpc-allday-ev-corrected-refresh` (failed 9:50 PM, 600 s) and `rpc-fmv-activity-gap` (failed 9:53 PM, 120 s) have not run since; next All Day EV run 3:50 AM PT. Re-check tomorrow. Timeouts not raised.

## Post-ship watch (ships of 12-28 evening)
- `rpc-wmc-sold-away-sync`: 36 runs in 6 h, 0 failed, 3.1 s average. Healthy.
- `rpc-analytics-answer-store`: 16 cron runs in 6 h, 0 failed, 74 s average. Store: `sales_summary` 19 of 19 keys stored, `liquidity` 1 of 1, `period_comparison` 12 of 14. The two missing keys, `topshot|all` and `topshot|ytd`, time out and are **parked on purpose until 01-11** by the session that shipped it; the fix is `docs/pending-sql/20261228-period-comparison-groups-by-edition-first.sql`, waiting for Trevor's yes (a `CREATE OR REPLACE` of a live function: outside the unattended ship set). The three `analytics-answer-store` failures in `pipeline_runs` (9:59 PM, 10:09 PM, 11:09 PM) are those two keys plus one `sales_summary:all|topshot` timeout that later stored.
- Binder arrivals and saved-wallet trade walks: no error group in the 3 h window.

## Deltas vs last night
FMV HIGH+MED: Top Shot 7,609 → 7,658, Panini 32,253 → 32,480, All Day 1,701 → 1,712, Pinnacle 1,226 → 1,269, Candy 151 → 142, Golazos 9 → 9, UFC 0. Editions: Top Shot 15,691 → 15,703, Panini 78,145 → 78,744. **DB size 75,665 → 77,527 MB (+1.86 GB in a day; +0.72 GB the day before)** — worth one look by whoever owns storage; the evening added `binder_arrivals`, `wmc_sold_away_*` and `analytics_answer_store`, all small, so this is more likely ordinary table growth than tonight's ships (not measured). Open `unmapped_sales` 1,057 → 1,058. R125 accuracy backtest not re-run tonight.

## Shipped
Nothing.

## Queued for Trevor / Claude Code (carried)
1. **[P2, Trevor, 12 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`.
2. **[P2, Trevor, 13 nights] Plan usage.** This run fired on time.
3. **[watch, 12 nights] Top Shot MEDIUM in the $2–10 band.** Not re-measured. Re-read by the 12-29 work session, trigger not met → **closed.**
4. **[watch, 12 nights] All Day paired vs naive.** Not re-measured; past its due date — owner should close or re-date. Acted on by the 12-29 work session: pricing 1.9.1, next read week of 01-04 → **closed.**
5. **[watch, 13 nights] Daily wmc prune backlog.** Not re-measured. Re-read by the 12-29 work session, trigger not met → **closed.**
6. **[watch, 9 nights] Top Shot published HIGH ratio vs naive.** Not re-measured. Re-read by the 12-29 work session, trigger not met → **closed.**
7. **[P3, Claude Code, 9 nights] `get_wallet_tc_report` cold cost.** Not in tonight's error groups. Rewritten 12-21, mean 1.0 s over 1,534 calls → **closed.**
8. **[P3, Claude Code, 3 nights] `candy/property-board` 8 s timeouts.** Absent a second night → **closed.**
9. **[NEW, watch, 1 night] job 303 drain** (inbox `2026-12-29T0740Z`) and the next runs of `rpc-allday-ev-corrected-refresh` / `rpc-fmv-activity-gap`. See above.
10. **[Trevor, 1 night] the two prepared SQL files from 12-28** (`docs/pending-sql/20261228-period-comparison-groups-by-edition-first.sql`, `docs/pending-sql/20261228-analytics-answer-store-all-five-sales-panels.sql`) wait for a yes; listed here only so the night queue points at them. ✅ Applied 12-29 10:15 AM PT on Trevor's yes → **closed.**
11. **[P2, Trevor + Claude Code, 1 night] The work session's own list** (eleven prepared SQL files, three P3 builds): `docs/handoff-2026-12-29-work-session.md`, "Waiting for Trevor's yes" and "Queued". Carry its items, not only these. ✅ Applied 12-29 10:15 AM PT on Trevor's yes → **closed.**

The evening-audit thread's own queue stays in `docs/handoff-2026-12-23-evening-full-audit.md` (focus steer 12-27 3:30 PM PT item 6).

## Failed / reverted
None.
