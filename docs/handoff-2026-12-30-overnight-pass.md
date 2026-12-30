# Overnight pass — 2026-12-30 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN at 1:02 AM PT · 0 code or schema shipped · one approved data step: the three re-price record files from focus item 1 (12-29), run as written. All Day +0, Golazos +0, Panini +242.

Mode: normal overnight window (DB `now()` 1:04 AM PT; shell clock agrees). No FREEZE. Clone on `main` at `5600f21`; `git push --dry-run` clean. Laptop folders not used.

## What was reviewed
- `rpc_ops_snapshot()` 1:02 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; direct catalog checks 0 and 0; stalled `[]`; trust 44 of 44, 0 breaches; sentinel TS UUID editions 48 h 0.
- Pipeline alerts: four info rows (pack-pull "no nft" 10 of 664, the designed outcome; pack identity 403 ×1; pack ask book 403 1 of 699; on-demand Atlas 403 ×6 against 563 200s). Each carries its own attribution. Nothing to do.
- Pipeline failures 24 h: `topshot-store-sales` 98 of 1,440 ticks ("every answer failed", the Atlas challenge rate on an every-minute lane; 0 in the last 6 h, last success 1:04 AM PT), `atlas-pack-market` 65. Everything else 6 or fewer.
- Production deploy: `5600f21` READY (`dpl_5FfxVb5GCfWnNAvrpjaMDvfjhGJy`); the docs-only `d8d6c3c` before it was canceled by the ignore step, as expected.
- Vercel runtime errors, 6 h: 17 groups, 1 to 5 each, all read timeouts of known classes. Largest: Candy collection index 8 s ×5, pack lifecycle 5 s ×4, MFL listings 8 s ×2+1+1. `candy/property-board` 8 s ×2 is back after being closed last night as "absent a second night": low count, noted, not re-opened.
- Dashboards: `rpc-live-health` and `rpc-deploys-and-cost` only (focus 12-26); no monitor flag; nothing repaired.

## Approved data step (focus 12-29, item 1)
Ran each file in `docs/pending-sql/` once, as written, at about 1:03 AM PT. `fmv_restatements` by source after the run:

| source | before | after | net (new − old) |
|---|---|---|---|
| `audit_20261229_allday_fmv_1_9_1` | 592 | 592 | +$13.70 |
| `audit_20261229_golazos_ask75` | 30 | 30 | −$822.15 |
| `audit_20261229_panini_medium_trim` | 0 | **242** | −$3,165.66 |

All Day and Golazos added nothing for the first time. Panini's first run; the file says to run it daily until a run adds 0 (expected until about 01-04), so focus item 1 stays open for the Panini file only.
**Revert:** `DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_panini_medium_trim';` (the other two added no rows).
**Re-check tomorrow:** run the Panini file again; the count should rise by roughly 1,000.

## Inbox dispositions
- `2026-12-29T0740Z` (job 303 `rpc-refresh-wmc-fmv-changed` at its budget): **closed.** Hourly average run length since 7 PM PT 12-29: 33, 25, 25, 27, 26, 25 s, 0 failed; the threshold set last night was 60 s.
  - Its two named jobs also ran clean: `rpc-allday-ev-corrected-refresh` 4 runs, 123 to 167 s; `rpc-fmv-activity-gap` 4 runs, 30 to 67 s. **Closed.**
- `2026-12-29T1640Z` (Candy house-wallet candidate `DoXbjt…`): **closed.** `candy_house_wallet_candidates` reads 0 tonight; the scheduled auto-review cleared it as the filing expected.
- `2026-12-29T0440Z`: closed last night.

## Post-ship watch (ships of 12-29 evening)
- **Thin-sales guard and hourly Steps 5/5b** (8:09 PM, `20261230040958` + route commit `5600f21`): `fmv-recalc` 14 runs since, 0 failed, 40 s average, 72 s at most. Healthy.
- **`refresh_sold_pack_work_recent()`** (8:13 PM, `20261230041355`): `rpc-sold-pack-pull-seed` 1.2, 1.3, 1.4 s a run from 10 PM on (35 to 135 s before), 0 failed. Healthy.
- **Panini MEDIUM trim** (`panini-1.5.0`): 242 cards cut so far, all recorded (above). The trust metrics show nothing out of range.
- **Rip EV for equal-copies drops, sealed-pack EV / ask sort, whole Atlas lists**: every pack-EV lane ran clean since 8 PM PT (Top Shot Atlas and container EV, All Day, Golazos, Pinnacle, Panini legs: 0 failed). `pack_ev_board_depleted_ranked` 0, `pack_ev_publish_shortfall_pct` 1.24.
- **Wallet-change watch** (10:52 AM 12-29): 294 runs since 8 PM PT, 0 failed, 1.5 s average.
- **Analytics answer store**: 15 runs since 8 PM PT, 0 failed; `still_due` 66. Per focus item 3 that is expected until about 12-31; read it again after then (above ~20 means the job can't keep up).

## Deltas vs last night
FMV HIGH+MED: Top Shot 7,658 → 7,699, Panini 32,480 → 32,699, All Day 1,712 → 1,703, Pinnacle 1,269 → 1,318, Candy 142 → 139, Golazos 9 → 9, UFC 0. Editions: Top Shot 15,703 → 15,776, Panini 78,744 → 79,238, Candy 22,012 → 22,040. DB size 77,527 → 78,811 MB (+1.28 GB, after +1.86 GB the day before; not measured by table). Open `unmapped_sales` 1,058 → 1,058. R125 accuracy backtest not re-run.

## Shipped
Nothing beyond the approved record run above.

## Queued for Trevor / Claude Code (carried)
1. **[P2, Trevor, 13 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`.
2. **[P2, Trevor, 14 nights] Plan usage.** This run fired on time.
3. **[watch, 2 nights] DB growth +1.3 to 1.9 GB a day.** Nobody has measured it by table yet. Suggested read: `pg_total_relation_size` for the top 20 relations, compared against the 12-28 sizes if a record exists.
4. **[Trevor] prepared, not applied:** `docs/pending-sql/20261229-allday-pack-ev-copies-left.sql` (+ `.patch`), All Day rip EV from the copies actually left (ledger 8:44 PM PT 12-29). It waits for a yes.
5. The evening-audit thread's queue stays in `docs/handoff-2026-12-23-evening-full-audit.md` (focus 12-27, item 6).

## Failed / reverted
None.
