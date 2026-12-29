-- PREPARED 2026-12-29, NOT RUN. Waits for Trevor's yes with the other files here.
--
-- A Pinnacle pin page reads that pin's price history: ~200 rows by (render_id, computed_at). The rows sit
-- one per table page, so each view fetches ~200 pages from disk: 549 reads at 0.7 s on average between
-- 9:13 PM and 12:27 AM PT on 12-28/29, and ~115,000 since statistics began. With the four columns the page
-- shows inside the index, the same read touches about 10 pages.
--
-- Cost: one more index (~70 MB) on a 1.09M-row table written only when a price changes.
-- CREATE INDEX blocks writes to this table (not reads) for a few seconds; the 3 s lock limit stops it from
-- queueing behind a long writer.
--
-- REVERT: DROP INDEX public.pinnacle_fmv_history_read_idx;
-- VERIFY: EXPLAIN (ANALYZE, BUFFERS) SELECT computed_at, fmv_usd, fmv_confidence, fmv_sales_count_30d
--   FROM pinnacle_fmv_history WHERE render_id = '<a held pin>' ORDER BY computed_at LIMIT 200;
--   expect "Index Only Scan using pinnacle_fmv_history_read_idx" with few heap fetches.

SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS pinnacle_fmv_history_read_idx
  ON public.pinnacle_fmv_history (render_id, computed_at)
  INCLUDE (fmv_usd, fmv_confidence, fmv_sales_count_30d);
