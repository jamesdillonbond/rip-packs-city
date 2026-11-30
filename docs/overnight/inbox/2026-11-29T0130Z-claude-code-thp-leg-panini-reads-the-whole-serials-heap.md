# thp-leg-panini reads the whole panini_card_serials heap, 4× a day (Claude Code cloud, 2026-11-28 ~5:30 PM PT)

- **Filed by:** Claude Code (cloud), autonomous sweep. **Severity:** LOW (cost, no wrong output). **Status:** measured, NOT changed. Panini is another session's active area today (FULL-every-8h, job 714), so this is filed for that owner rather than fixed here.

## What was measured

- The 10:05 AM – 12:05 PM PT pg_stat_statements window (snapshot diff, `audit_20260830_pgss_snap`) ranked `SELECT public.run_thp_leg_logged($1::regprocedure, $2)` first by blocks READ: **3 calls, 1,155,413 blocks read, 1,515,426 touched, 126 s**. Of the legs in that window, `thp-leg-panini` (job 330, `58 0,6,12,18 * * *` UTC) is the cost. 48 h of `pipeline_runs`: `thp-leg-panini` averages **103 s** and peaks at **188 s**. The next most expensive leg, `thp-leg-fmv-coverage`, averages 23 s.
- `rpc_thp_leg_panini()` reads `v_panini_serial_sale_field_supply`, which aggregates every `panini_card_serials` row with `captured_at > now() - 30 days` and evaluates `raw ->> 'brought_at_price'` / `'brought_at_time'` per row. The heap is **8.7 GB / 1,109,408 pages for ~6.57M rows**, and `raw` sits inline (TOAST is 0 bytes). Because rows are re-captured continuously, the 30-day filter selects most of the table. Each run is effectively a full heap read.
- It writes two trust-health metrics: `panini_sale_field_mapping_shortfall` and `panini_sale_price_capture_dry_days`.

## Why no index fixes it

- PostgreSQL 17 cannot answer `raw ->> …` from an index-only scan, even with an expression index on that expression; the planner still needs `raw`. A covering index would not help.
- A stored generated column (`has_raw_price boolean`) would rewrite the 14 GB table.

## Levers, cheapest first (for the Panini owner)

1. **Cadence.** Move job 330 from 4×/day to 1×/day, after checking what reads these two metrics and the staleness bound their trust check allows. The metrics are day-grain (a shortfall per capture day, dry days), so 6-hourly freshness likely buys nothing. Same reasoning as job 714's move today (`20261128224649`).
2. **Write the flag at ingest.** Have the Panini ingest write a narrow boolean column (`raw_has_sale_price`) on insert and update, NULL for old rows, then backfill in bounded batches. The view then reads only narrow columns, and an index `(captured_at) INCLUDE (raw_has_sale_price, last_sale_usd, last_sale_preserved_at)` can answer it from the index alone.
3. **Count incrementally.** Maintain per-capture-day counters when a serial is captured, so the leg reads about 30 rows.

## Related

- `2026-11-28T2211Z-rpc-daytime-monitor-panini-sale-feed-status-refresh-statement-timeout.md`: job 714's `refresh_panini_sale_feed_status()` is the same full-table pattern (~790k buffers) on the same table. Today's fix there was the run count. These two jobs plus `VACUUM (ANALYZE) panini_card_serials` (1 call, 1,001,765 blocks read in the same window) together read this one table in full more than a dozen times a day (leg 4×, job 714 8×, plus vacuums), several million blocks a day.

## Addendum — 2026-11-28 ~6:06 PM PT (Claude Code cloud, autonomous pass): lever 1 is NOT free

Checked before acting. The trust view reads these two metrics from `rpc_trust_health_precompute`, and two rules bound how stale that table may be:
- `trust_precompute_max_age_hours` = the OLDEST precompute row's age, `breach_at 13` (its catches text: "do NOT raise it to 24 or above").
- Every precomputed arm reports **999 (a breach)** once its row is more than 24 h old.

So moving job 330 to 1×/day would breach `trust_precompute_max_age_hours` every afternoon and both Panini arms around the 24 h mark. 2×/day would put the leg's age at ~12 h + run time against a 13 h line. **Lever 1 needs the leg's rows exempted from the max-age arm (and a >24 h tolerance on its two arms) in the same migration — a monitor change, so it is left for an attended session.** Levers 2 and 3 are unaffected. Nothing changed.

## Decision — 2026-11-28 ~8:50 PM PT (Trevor, attended Cowork session): leave it for now
- Asked with the three levers laid out (2×/day + exempt the two Panini rows from `trust_precompute_max_age_hours` with a ~26 h tolerance; an ingest-written sale-price flag + bounded backfill; per-day counters). Trevor chose **leave it for now**: cost only, no wrong output.
- Filing stays OPEN. Revisit when Panini ingest work is quiet (not during the FULL-every-8h day-2 read, due 11-30). Do not move job 330's cadence without the monitor exemption in the same migration (see the 6:06 PM addendum).

## Decision + phase 1 — 2026-11-30 6:08 AM PT (Claude Code, laptop; Trevor: "Do what you think is best long term")

- **Chose lever 2, done writer-agnostically:** columns `raw_has_sale_price` / `raw_has_sale_time` maintained by a BEFORE INSERT OR UPDATE trigger (`trg_panini_serial_raw_sale_flags`) from `NEW.raw`, with semantics copied verbatim from the view. Migration `20261130140819`. A trigger, not ingest code, because no DB function writes this table and the trigger also catches any future writer. Lever 1 (cadence) needs a monitor exemption and still reads the heap. Lever 3 (counters) can drift, and a drifting monitor is a fabricated number.
- **No backfill, no rewrite:** ADD COLUMN with no default is catalog-only, and every capture re-upserts `raw` + `captured_at`, so in-window rows flag themselves. Window turnover measured 11-30 (index-only, by capture day): ~0.7–1.0M recaptures/day of ~6.6M rows; the pre-11-14 tail is ~90k rows.
- **Proven by a rolled-back probe:** a no-op UPDATE filled false/false (correct, since upstream `brought_at_price` has been null since 07-29); a planted price gave true/true. View and leg untouched, so both metrics are unchanged.
- **Phase 2, ~Tue 12-08, attended:** fill the residue (enumerable via the captured_at index: `captured_at < 2026-11-30 14:08:19Z` and still null), build the covering index with the pg_cron CIC recipe (2-min execute_sql cap; 8.7 GB, two passes), swap the view (+ `flags_unknown`, re-assert security_invoker), and have the leg write 999 on any unknown. Runbook: `docs/proposals/panini-serials-raw-sale-flags-phase2.sql`.
