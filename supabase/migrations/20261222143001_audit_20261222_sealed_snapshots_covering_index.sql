-- 2026-12-22 morning (Trevor: "Keep going"): a /sealed/<id> product-history read hit its 8 s bound at 12:05 AM PT
-- (overnight pass). One product's ~140 nightly rows sit on ~400 heap pages (each night's rows land beside every other
-- product's), so the read is ~400 random page reads — fine warm, slow under the IO spells. A covering index turns the
-- history read, and the board's latest / 7d / 30d look-ups, into index-only scans (heap 96 % all-visible).
-- 797,620 rows / 90 MB heap; built plainly (SHARE lock blocks writes only; the only writer, the TCGCSV ingest, runs
-- 1:07-5:57 PM PST, not now). Revert: DROP INDEX public.sealed_price_snapshots_product_date_cover;
SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS sealed_price_snapshots_product_date_cover
  ON public.sealed_price_snapshots (product_id, snapshot_date DESC) INCLUDE (sub_type, market_usd, low_usd);
