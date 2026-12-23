-- 2026-12-22 ~7:40 PM PT (Claude Code cloud; Trevor: "Do it all and keep going").
-- Drops idx_panini_sales_edition_sold (118 MB), redundant since 20261222061754 built
-- idx_panini_sales_edition_sold_cover on the SAME keys (edition_external_id, sold_at DESC) INCLUDE (sku, amount_usd).
--
-- Dropped out-of-band with DROP INDEX CONCURRENTLY via execute_sql (no write lock on panini_sales); this migration
-- records it and is a no-op on production.
--
-- MEASURED before the drop: 0 constraints use the index; it still took ~80k scans in the 21 h since the cover index
-- (key-only reads that preferred the narrower index) against 1.13M on the cover index. Same key order, so every
-- such read is served by the cover index: after the drop a key-only read on the newest edition is an Index Only Scan
-- on idx_panini_sales_edition_sold_cover, 13 buffers, 5 ms. Saves 118 MB and one index write per panini_sales insert.
--
-- REVERT: CREATE INDEX CONCURRENTLY idx_panini_sales_edition_sold ON public.panini_sales
--   USING btree (edition_external_id, sold_at DESC);   (via execute_sql, then record it IF NOT EXISTS)

DROP INDEX IF EXISTS public.idx_panini_sales_edition_sold;
