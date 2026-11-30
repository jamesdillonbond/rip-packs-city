-- audit_20261130_editions_parallel_probe_partial_index
--
-- 2026-11-30 (PT, ~8:54 AM; Claude Code cloud, autonomous pass). New Vercel error group since 11-29 4:05 PM PT:
-- "[api/entity/team-checklist-full-editions] code=timeout … /probe read exceeded 8000ms" (2 in 15 h). The route's
-- probe asks "does this collection have parallel editions?" with
--   editions WHERE collection_id = $1 AND external_id LIKE '%::%' LIMIT 1
-- Only Top Shot uses the `::` parallel key; for every other collection the leading-wildcard LIKE matches nothing,
-- so the planner walked the whole editions_external_id_collection_id_key index (external_id leads) for the
-- collection: Panini 59,210 rows / 10,578 buffers (35 ms warm; the 8 s overrun is the cold read under IO pressure).
--
-- WHAT. A partial index on exactly the parallel rows, keyed by collection: the probe becomes an Index Scan of
-- 3 buffers / 0.13 ms (measured after the CONCURRENTLY build via execute_sql; this file is a no-op there and replays
-- it). It holds only Top Shot's `::` editions, so its write cost is negligible.
--
-- REVERT (one statement): DROP INDEX CONCURRENTLY IF EXISTS public.idx_editions_parallel_by_collection;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_editions_parallel_by_collection ON public.editions (collection_id) WHERE external_id LIKE '%::%';
