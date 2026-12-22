-- 2026-12-21 ~10:18 PM PT · covering index for the Panini player-page sales read (lib/panini/player-sales.ts).
--
-- Built out-of-band with CREATE INDEX CONCURRENTLY via execute_sql (154 MB, valid, < 60 s, 10:18 PM PT); this
-- migration records it so it is not fileless and is a no-op on production.
--
-- MEASURED (largest Panini player, 315 editions / 7,208 sales, after the 10:12 PM PT autovacuum set panini_sales
-- 100 % all-visible): the read selects sku + amount_usd, which idx_panini_sales_edition_sold lacks, so it was a
-- plain Index Scan paying a heap fetch per sale: 7,013 buffers (1,174 read, 1.18 s cold). With this index: Index
-- Only Scan, Heap Fetches 0, 3,554 buffers. The amount_usd-ordered variant is index-only too (3,474 buffers).
-- idx_panini_sales_edition_sold is now redundant; DROP INDEX CONCURRENTLY raises the destructive prompt, so it is
-- left for a human.
--
-- REVERT: DROP INDEX CONCURRENTLY public.idx_panini_sales_edition_sold_cover;

CREATE INDEX IF NOT EXISTS idx_panini_sales_edition_sold_cover
  ON public.panini_sales USING btree (edition_external_id, sold_at DESC) INCLUDE (sku, amount_usd);
