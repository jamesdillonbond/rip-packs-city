-- 2026-11-30 · panini_editions(last_seen_at): the sentinel's Panini arm read min/max/24h-count of last_seen_at
-- with three sequential scans (13.4k buffers of the arm's 41.1k). Built CONCURRENTLY out of band 11-30
-- ~5:30 PM PT (indisvalid=true); arm 41.1k -> 28.0k buffers. IF NOT EXISTS makes this a stamped no-op replay.
-- REVERT: DROP INDEX CONCURRENTLY public.idx_panini_editions_last_seen_at;
SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS idx_panini_editions_last_seen_at ON public.panini_editions (last_seen_at);
