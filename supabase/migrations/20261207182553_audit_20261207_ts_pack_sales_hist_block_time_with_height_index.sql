-- audit_20261207_ts_pack_sales_hist_block_time_with_height_index
--
-- 2026-12-07 (PT, ~10:25 AM; Claude Code local, attended). A pg_stat_statements DIFF (9:38 → 10:25 AM PT; the pooled
-- view since 08-11 hid it) ranked run_pack_mint_probe_lane (pg_cron 622, every 5 min) first: 7.0 M buffers a call,
-- against 26.6 k pooled since August. All of it is the dispatch step, which estimates a start height for the 400
-- highest pending probes via flow_height_estimate(probe_at). That function's two topshot_pack_sales_history lookups
-- ("nearest row with a block_height on each side of p_at") walked idx_ts_pack_sales_hist_block_time past every row
-- with a NULL block_height: no row after 10-29 7:50 AM PT carries one, so for any instant after that date the
-- backward scan skipped ~11 k rows and the forward scan ~6.6 k (17.5 k buffers a call, ×400). Since 12-07 8:11 AM PT
-- the pending queue is the All Day tail (11-17 → 11-21, `20261207161111`), every row of it after 10-29.
--
-- WHAT. A partial index on exactly the rows those lookups can use. Measured after the CONCURRENTLY build via
-- execute_sql (this file is a no-op there and replays it): the dispatch read 7,007,001 → 6,915 buffers, 4.7 s →
-- 25 ms. 13 MB; the table gets no new height-bearing rows, so its write cost is ~0.
--
-- REVERT (one statement): DROP INDEX CONCURRENTLY IF EXISTS public.idx_ts_pack_sales_hist_block_time_hashgt;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_ts_pack_sales_hist_block_time_hashgt ON public.topshot_pack_sales_history (block_time) WHERE block_height IS NOT NULL;
