-- audit_20261207_editions_collection_id_id_index
--
-- 2026-12-07 (PT, ~5:10 PM; Claude Code local, attended). The sitemap's editions walk (lib/sitemap-data.ts) paged
-- ORDER BY collection_id, id with LIMIT/OFFSET and no index on that pair, so every page re-read and re-sorted the
-- whole filtered set: ~34k buffers / ~117 ms a page, 1,669 pages = 66.9 M buffers between 9:38 AM and 4:50 PM PT
-- (pg_stat_statements diff), the costliest statement on the estate in that window. The same commit moves the walk to
-- a keyset (`id > last`, one collection at a time); this index answers it. Built CONCURRENTLY via execute_sql first
-- (indisvalid true, 5.2 MB); this file is a no-op there and replays it. Measured on the build: a 1,000-row Panini
-- keyset page = 1,009 buffers / 6 ms.
--
-- REVERT (one statement): DROP INDEX CONCURRENTLY IF EXISTS public.idx_editions_collection_id_id;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_editions_collection_id_id ON public.editions (collection_id, id);
