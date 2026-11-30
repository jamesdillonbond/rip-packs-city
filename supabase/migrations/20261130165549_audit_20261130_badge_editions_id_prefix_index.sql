-- audit_20261130_badge_editions_id_prefix_index
--
-- 2026-11-30 (PT, ~8:56 AM; Claude Code cloud, autonomous pass). From pg_stat_statements' LIKE-query ranking:
-- `badge_editions WHERE id LIKE $1 LIMIT 1` — 26,193 calls since 08-11 at ~4,000 blocks each — is the existence probe
-- in the edge function backfill-player-names (supabase/functions/backfill-player-names/index.ts:92,
-- `.like('id', `${setId}+${playId}+%`)`, up to 1,000 probes a run; 3 runs in the 24 h to 9 AM PT). Under the
-- database's collation a plain btree cannot serve a prefix LIKE, so every probe seq-scanned the table: measured
-- 1,728 buffers / 34 ms (20,894 rows).
--
-- WHAT. A text_pattern_ops index on id: the probe becomes an Index Only Scan with a range condition, 2 buffers /
-- 0.12 ms (measured after the CONCURRENTLY build via execute_sql; this file is a no-op there and replays it).
--
-- REVERT (one statement): DROP INDEX CONCURRENTLY IF EXISTS public.idx_badge_editions_id_prefix;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_badge_editions_id_prefix ON public.badge_editions (id text_pattern_ops);
