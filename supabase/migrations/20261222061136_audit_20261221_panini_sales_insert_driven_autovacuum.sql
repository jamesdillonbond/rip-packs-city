-- 2026-12-21 ~10:11 PM PT · panini_sales: the moments autovacuum override, so its visibility map recovers once the
-- ingest stops rewriting re-seen sales (20261222060743).
--
-- MEASURED (10:05 PM PT): 1.36 M rows, 499 MB heap, 34.7 % of pages all-visible, 87k dead tuples, last autovacuum
-- 12-20 10:15 PM PT. Until 20261222060743 the ingest rewrote ~197k rows a day, and those dead rows were the table's
-- only autovacuum trigger (default 50 + 0.2 x reltuples ~ 272k). With ~8k inserts and few updates a day it would
-- rarely vacuum again, leaving the Panini player-page sales read (lib/panini/player-sales.ts) heap-fetching every
-- sale it orders. Same values as moments (20261130201559) and moment_acquisitions.
-- 87k dead already clears the new 0.02 trigger (~27k), so a throttled autovacuum follows without a manual VACUUM.
--
-- REVERT: ALTER TABLE public.panini_sales RESET (autovacuum_vacuum_scale_factor, autovacuum_vacuum_insert_threshold,
--   autovacuum_vacuum_insert_scale_factor);

SET LOCAL lock_timeout = '3s';
ALTER TABLE public.panini_sales SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_vacuum_insert_threshold = 5000,
  autovacuum_vacuum_insert_scale_factor = 0.0);
