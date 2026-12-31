-- The sales date-window index carries the price.
--
-- WHY. get_period_comparison (the Analytics tab's "vs the period before") passed 8 s on 28 of 116 calls and hit the 30 s limit
-- on 4 in the 24 h to 10:45 AM PT 12-31. It needs date, edition, collection and price, and no index led with a date and held all
-- four, so each half walked the whole 110 MB edition index: 29,462 blocks for 96,447 Top Shot sales, 7.1 s with 14,002 read
-- from disk. idx_sales_2026_fmv_recalc_window held all but the price.
-- WHAT. The same index with price_usd in INCLUDE, under the same name (code and docs name it); 107 MB, was 141 MB. The 2026
-- copy was built first, without blocking, by a one-time pg_cron job at 10:56 AM PT (33 s; job removed):
--   CREATE INDEX CONCURRENTLY idx_sales_2026_fmv_recalc_window_v2 ON public.sales_2026 USING btree (sold_at DESC)
--     INCLUDE (edition_id, collection_id, price_usd) WHERE (price_usd > (0)::numeric);
-- sales_2027 was empty, so its copy is built here, before the year turns at 4 PM PT.
-- MEASURED. The same read: 4,109 blocks, 0.3 s; per-edition counts and sums identical to a read that cannot use the index.
-- Revert: build the same index without price_usd (CONCURRENTLY, by a one-time pg_cron job), then swap the names as below.
--
-- A database built from these files has no _v2 copy, hence IF NOT EXISTS below: a no-op on production.
SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS idx_sales_2026_fmv_recalc_window_v2 ON public.sales_2026 USING btree (sold_at DESC) INCLUDE (edition_id, collection_id, price_usd) WHERE (price_usd > (0)::numeric);
DROP INDEX public.idx_sales_2026_fmv_recalc_window;
ALTER INDEX public.idx_sales_2026_fmv_recalc_window_v2 RENAME TO idx_sales_2026_fmv_recalc_window;
DROP INDEX public.idx_sales_2027_fmv_recalc_window;
CREATE INDEX idx_sales_2027_fmv_recalc_window ON public.sales_2027 USING btree (sold_at DESC) INCLUDE (edition_id, collection_id, price_usd) WHERE (price_usd > (0)::numeric);
