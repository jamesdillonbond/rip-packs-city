-- audit_20261130_chain_arrival_flip_candidates_partial_index
--
-- 2026-11-30 (PT, ~8:04 AM; Claude Code cloud, autonomous pass). IO, measured (48-min pg_stat_statements diff, scratch
-- audit_20261130_pgss_snap): run_chain_arrival_flip_lane() (pg_cron 681, `rpc-chain-arrival-flips`, gated every minute
-- on pending reads) was the #1 recurring disk reader — 24 calls, 209,162 disk blocks, ~8.7k per call. Its enqueue step
-- (2) seq-scanned the whole of chain_arrival_probes (8,568 pages, ~270k rows) to find ~2,500 rows matching
-- `status = 'done' AND from_address IS NULL AND last_error LIKE 'no TopShot.Withdraw%'` — and the table falls out of
-- cache between ticks, so that scan is the per-call disk read.
--
-- WHAT. A partial index on exactly that predicate, (wallet, nft_id) INCLUDE (hi) — the columns the step reads.
-- Measured after: Index Only Scan, 97 buffers for the probes side (was 8,568 seq-scan pages); whole candidate read
-- 7,131 buffers / 17 ms (was 15,604 / 66 ms warm), the remainder being the anti-join's lookups into the small,
-- cached chain_arrival_flip_reads. Built first with CREATE INDEX CONCURRENTLY via execute_sql; this statement is a
-- no-op there and replays it on a fresh database.
--
-- REVERT (one statement): DROP INDEX CONCURRENTLY IF EXISTS public.idx_chain_arrival_probes_flip_cand;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_chain_arrival_probes_flip_cand
  ON public.chain_arrival_probes (wallet, nft_id) INCLUDE (hi)
  WHERE status = 'done' AND from_address IS NULL AND last_error LIKE 'no TopShot.Withdraw%';
