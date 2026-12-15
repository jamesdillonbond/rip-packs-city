-- audit_20261215_candy_ghost_purge_timeout_300s
--
-- 2026-12-15 (PT, ~9:45 AM; Claude Code cloud, autonomous pass; Trevor: "Keep going").
--
-- WHY: pg_cron job 201 `rpc-candy-wmc-ghost-purge` (`10 9 * * *` UTC = 1:10 AM PT, as postgres) was killed at exactly
-- 120 s on 12-14 and 12-15 in the duplicate-moment scan (`SELECT array_agg(d.moment_id) …`); 12-08..12-13 ran 18–85 s.
-- The 120 s is the function's OWN `statement_timeout=120s` (the postgres role sets none), so moving the job to
-- cron_heavy would not change it.
-- Measured 12-15 ~9:40 AM PT (EXPLAIN ANALYZE BUFFERS, the scan alone): 57.7 s, 1.11M buffers, 302,004 heap fetches
-- (index-only scan on idx_wmc_coll_ek_serial_cover over 1.38M Candy rows; 53 s of it disk reads), and **140** moments
-- with a second Candy row (7 when the 11-19 rewrite said "~10 s"). Cold at 1:10 AM it overruns 120 s; while it fails,
-- superseded ghost rows accumulate (each shows a moment in a wallet that no longer holds it).
--
-- WHAT: raise the function's statement_timeout 120 s → 300 s. The guard stays (not stripped); the body is unchanged
-- (prosrc md5 4fe888623e6f5720d862bd04adb3f6bf — pinned in db-invariants-drift-guard), ACL unchanged.
-- anon-exec: not granted — ALTER FUNCTION … SET changes no ACL; asserted below (purge_candy_wmc_ghost_rows)
--
-- REVERT: ALTER FUNCTION public.purge_candy_wmc_ghost_rows() SET statement_timeout = '120s';

DO $mig$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.purge_candy_wmc_ghost_rows()'::regprocedure)
     <> '4fe888623e6f5720d862bd04adb3f6bf' THEN
    RAISE EXCEPTION 'base drifted: purge_candy_wmc_ghost_rows body is not the one this was measured against';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.purge_candy_wmc_ghost_rows()'::regprocedure
                   AND 'statement_timeout=120s' = ANY (proconfig)) THEN
    RAISE EXCEPTION 'expected statement_timeout=120s on purge_candy_wmc_ghost_rows';
  END IF;
END
$mig$;

ALTER FUNCTION public.purge_candy_wmc_ghost_rows() SET statement_timeout = '300s';

DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.purge_candy_wmc_ghost_rows()'::regprocedure
                   AND 'statement_timeout=300s' = ANY (proconfig)) THEN
    RAISE EXCEPTION 'post-condition: statement_timeout did not land';
  END IF;
  IF has_function_privilege('anon', 'public.purge_candy_wmc_ghost_rows()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.purge_candy_wmc_ghost_rows()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on purge_candy_wmc_ghost_rows';
  END IF;
END
$mig$;
