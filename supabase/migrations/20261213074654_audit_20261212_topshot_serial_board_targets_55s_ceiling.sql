-- audit_20261212: topshot_serial_board_targets gets a 55 s statement_timeout.
--
-- Why: the residential listings feeder (scripts/ingest-topshot-active-listings.mjs, laptop Task
-- Scheduler every 3 h) reads its targets through GET /api/cron/topshot-active-listings-ingest
-- ?phase=targets -> supabaseAdmin.rpc('topshot_serial_board_targets'). Since 12-06, 24 of 56
-- sweeps died there with "canceling statement due to statement timeout" (service_role's 30 s)
-- and wrote no pipeline_runs row. The read costs ~17 s / 317k buffers on a QUIET database
-- (11:25 PM PT 12-12, 26k disk reads); under daytime/evening IO it crosses 30 s.
--
-- Lever: a function-level statement_timeout HIGHER than the role's applies through PostgREST
-- (A/B 08-27, docs/reference/database.md). 55 s sits inside the route's maxDuration of 60 s.
-- The body is untouched (its latest-FMV contract is pinned on topshot_serial_board_candidates;
-- an edition_fmv_current read was measured 2x cheaper but lags the snapshot by up to an hour,
-- 10 of 277 targets at 11:30 PM PT, so it was NOT taken).
--
-- Only caller: that route (repo grep + pg_proc/pg_rewrite/cron.job census, 12-12 11:35 PM PT).
-- ACL unchanged: ALTER FUNCTION ... SET does not touch EXECUTE grants.
--
-- Revert: ALTER FUNCTION public.topshot_serial_board_targets(numeric) RESET statement_timeout;

SET LOCAL lock_timeout = '3s';

ALTER FUNCTION public.topshot_serial_board_targets(numeric) SET statement_timeout = '55s';
