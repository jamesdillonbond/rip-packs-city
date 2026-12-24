-- audit_20261223_2027_partitions_get_the_2026_indexes_trigger_and_vacuum
--
-- WHY NOW: `sales` and `fmv_snapshots` are RANGE-partitioned by year. From
-- 2027-01-01 00:00 UTC (Thu Dec 31, 4:00 PM PT) every new sale and every new FMV
-- snapshot lands in `sales_2027` / `fmv_snapshots_2027`. A census on 2026-12-23
-- found the 2027 partitions missing things the 2026 ones were given one at a
-- time during the year, each as a standalone object on the hot partition:
--
--   * 7 indexes (4 on sales_2026, 3 on fmv_snapshots_2026) that are scanned
--     today (pg_stat_user_indexes, 12-23: 24,490 to 4.8 billion scans each, all
--     seven last used within the hour);
--   * the AFTER INSERT trigger `trg_topshot_insider_marketplace_buyback`, which
--     exists on `sales_2026` only, so the Top Shot insider buyback capture would
--     stop on the first 2027 sale with nothing reporting it;
--   * the autovacuum scale factors set on both 2026 partitions;
--   * the twice-daily `VACUUM (ANALYZE)` that keeps the hot sales partition's
--     index-only scans index-only (job `maint-vacuum-sales-hot-partition` names
--     `public.sales_2026`).
--
-- Both partitions hold ZERO rows today (exact count(*), 12-23), so every build
-- here is instant and takes its lock on an empty leaf only. Done after Jan 1
-- each index would need CREATE INDEX CONCURRENTLY on a growing hot partition.
--
-- Mirrors the 2026 definitions exactly (pg_get_indexdef / pg_get_triggerdef).
-- Not twinned on purpose: `idx_sales_2026_ts_nullbuyer` (last scanned 11-10, a
-- finished backfill's index).
--
-- Locks: CREATE INDEX takes SHARE and CREATE TRIGGER takes SHARE ROW EXCLUSIVE
-- on the 2027 leaf only; neither conflicts with a reader's ACCESS SHARE. A
-- writer holding ROW EXCLUSIVE on the leaf makes this wait, so lock_timeout is
-- set and the whole file gives up in seconds instead of queueing behind it.
--
-- No function is created or replaced, no row is written, no 2026 object changes.
--
-- NOT covered here (needs function bodies changed, see the 12-23 evening
-- handoff): 14 functions and one materialized view that read or write the 2026
-- partitions BY NAME.
--
-- REVERT:
--   DROP INDEX IF EXISTS public.idx_sales_2027_fmv_recalc_window;
--   DROP INDEX IF EXISTS public.idx_sales_2027_ts_otherserial_cover;
--   DROP INDEX IF EXISTS public.idx_sales_2027_top_sales_board;
--   DROP INDEX IF EXISTS public.idx_sales_2027_candy_edition_serial_sold;
--   DROP INDEX IF EXISTS public.fmv_snapshots_2027_coll_ed_ct_fmv_conf_idx;
--   DROP INDEX IF EXISTS public.fmv_snapshots_2027_edition_id_computed_at_conf_idx;
--   DROP INDEX IF EXISTS public.idx_fmv_snapshots_2027_computed_at_desc;
--   DROP TRIGGER IF EXISTS trg_topshot_insider_marketplace_buyback ON public.sales_2027;
--   ALTER TABLE public.sales_2027 RESET (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);
--   ALTER TABLE public.fmv_snapshots_2027 RESET (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor, autovacuum_vacuum_insert_scale_factor);
--   SELECT cron.unschedule('maint-vacuum-sales-2027-partition');
--   REVOKE MAINTAIN ON TABLE public.sales_2027 FROM cron_heavy;

SET LOCAL lock_timeout = '3s';

-- sales_2027: the four standalone indexes sales_2026 has and it lacks.
CREATE INDEX IF NOT EXISTS idx_sales_2027_fmv_recalc_window
  ON public.sales_2027 USING btree (sold_at DESC)
  INCLUDE (edition_id, collection_id)
  WHERE (price_usd > (0)::numeric);

CREATE INDEX IF NOT EXISTS idx_sales_2027_ts_otherserial_cover
  ON public.sales_2027 USING btree (collection_id, sold_at DESC)
  INCLUDE (edition_id, price_usd)
  WHERE ((serial_number > 1) AND (price_usd > (0)::numeric));

CREATE INDEX IF NOT EXISTS idx_sales_2027_top_sales_board
  ON public.sales_2027 USING btree (sold_at DESC)
  WHERE ((price_usd >= (100)::numeric) AND (edition_id IS NOT NULL));

CREATE INDEX IF NOT EXISTS idx_sales_2027_candy_edition_serial_sold
  ON public.sales_2027 USING btree (edition_id, serial_number, sold_at DESC)
  WHERE (collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid);

-- fmv_snapshots_2027: the three standalone indexes fmv_snapshots_2026 has.
CREATE INDEX IF NOT EXISTS fmv_snapshots_2027_coll_ed_ct_fmv_conf_idx
  ON public.fmv_snapshots_2027 USING btree (collection_id, edition_id, computed_at DESC)
  INCLUDE (fmv_usd, confidence);

CREATE INDEX IF NOT EXISTS fmv_snapshots_2027_edition_id_computed_at_conf_idx
  ON public.fmv_snapshots_2027 USING btree (edition_id, computed_at DESC)
  INCLUDE (confidence);

CREATE INDEX IF NOT EXISTS idx_fmv_snapshots_2027_computed_at_desc
  ON public.fmv_snapshots_2027 USING btree (computed_at DESC);

-- The insider buyback capture: same trigger, same function, on the 2027 leaf.
CREATE OR REPLACE TRIGGER trg_topshot_insider_marketplace_buyback
  AFTER INSERT ON public.sales_2027
  FOR EACH ROW EXECUTE FUNCTION public.tg_capture_topshot_insider_marketplace_buyback();

-- Autovacuum: the scale factors the 2026 partitions carry. sales_2027 keeps the
-- insert threshold it already has (2000 / 0.01, set 2026-11-22).
ALTER TABLE public.sales_2027 SET (
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.02
);

ALTER TABLE public.fmv_snapshots_2027 SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.05,
  autovacuum_vacuum_insert_scale_factor = 0.05
);

-- The scheduled VACUUM (ANALYZE) of the hot sales partition, for 2027, four
-- minutes after job 383 (maint-vacuum-sales-hot-partition, which stays on
-- sales_2026). On an empty partition it is a no-op. It runs as postgres: a job
-- cannot be created for another role from a migration. Job 383 took 11 s on
-- average and 34 s at most over 62 runs on the 469 MB sales_2026, well inside
-- the postgres role's limit. cron_heavy gets MAINTAIN so the job can be moved
-- to that role later the recorded way (SET LOCAL ROLE cron_heavy, then
-- cron.schedule) without another grant.
GRANT MAINTAIN ON TABLE public.sales_2027 TO cron_heavy;

SELECT cron.unschedule('maint-vacuum-sales-2027-partition')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'maint-vacuum-sales-2027-partition');

SELECT cron.schedule(
  'maint-vacuum-sales-2027-partition',
  '57 10,20 * * *',
  $job$VACUUM (ANALYZE) public.sales_2027$job$
);
