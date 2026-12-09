-- audit_20261209_ts_listings_set_play_index
--
-- 2026-12-09 (PT, ~1:15 PM; Claude Code cloud, autonomous pass; Trevor: "Keep going").
--
-- WHY. get_edition_market_bundle (the edition page's market panel; 2.5M calls in pg_stat_statements, the largest
-- total-IO SQL function on the estate) counts a Top Shot edition's open listings as
--   SELECT count(*) FROM ts_listings tl WHERE tl.set_id = <set> AND tl.play_id = <play> AND COALESCE(tl.parallel_id, 0) = <par>
-- whenever the Atlas window holds the edition's whole book. ts_listings had indexes on listing_id, flow_id and
-- ingested_at only, so that count was a SEQ SCAN of the whole table (64,173 rows, 2,645 buffers) on every such call:
-- 905k sequential scans of ts_listings, ~41k rows each (pg_stat_user_tables). Measured on 220:7690 (count arm runs):
-- five calls from one call site = 18,339 buffers, ~3.7k per call with the plan already built.
--
-- WHAT. (set_id, play_id, parallel_id) — the count's equality columns, with parallel_id carried so the
-- COALESCE(parallel_id, 0) test is answered from the index. ts_listings is 21 MB and churns (6.4M inserts / 6.5M
-- deletes lifetime); set/play/parallel never change on a row, so existing HOT updates stay HOT.
-- Measured after (1:16 PM PT): indisvalid, 560 kB; the same five calls 18,339 -> 5,153 buffers (the remainder is the
-- first call planning the SQL function body).
-- Built first with CREATE INDEX CONCURRENTLY via execute_sql; this statement is a no-op there and replays it on a
-- fresh database.
--
-- REVERT (one statement): DROP INDEX CONCURRENTLY IF EXISTS public.idx_ts_listings_set_play_parallel;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_ts_listings_set_play_parallel
  ON public.ts_listings (set_id, play_id, parallel_id);
