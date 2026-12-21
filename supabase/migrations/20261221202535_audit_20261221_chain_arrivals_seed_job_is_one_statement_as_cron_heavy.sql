-- audit_20261221_chain_arrivals_seed_job_is_one_statement_as_cron_heavy — 2026-12-21 ~12:30 PM PT (Claude Code
-- cloud, autonomous pass; Trevor "Keep going").
--
-- WHY: pg_cron job 638 `rpc-chain-arrivals-seed` (`13 11 * * *` UTC = 3:13 AM PT, as postgres) runs
--   `SET statement_timeout = '300s'; SELECT public.seed_saved_wallet_chain_arrivals();`
-- — the two-statement shape that runs a pg_cron command inside a TRANSACTION BLOCK (docs/reference/database.md,
-- R108; harmless for a plain SELECT — 35 live jobs share the shape and are left alone — but
-- __tests__/migration-cron-command-is-one-statement.test.ts bars it in new migrations). The move here is for the 600 s
-- role budget. It was killed at 300 s on 4 of its 7 runs this week. 20261220164741
-- (covering reads) cut the work: the one run since, 3:13 AM PT 12-21, took 90 s. That is ONE post-fix sample, so the
-- 600 s role budget is kept as headroom, not as the fix.
--
-- WHAT: re-schedule the job, same name and schedule, as the one statement
-- `SELECT public.seed_saved_wallet_chain_arrivals()` owned by cron_heavy (statement_timeout=600s at the role level,
-- which is the session value) — the 20261215061415 precedent. The function is SECURITY DEFINER, so cron_heavy needs
-- only EXECUTE. Body unchanged (pinned via supabase/tests/run_chain_arrival_lane.sql); the function's own
-- statement_timeout=300s setting is left as it is.
-- anon-exec: not granted — GRANT EXECUTE goes to cron_heavy only; anon/authenticated ACL unchanged (asserted below).
--
-- REVERT: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-chain-arrivals-seed'); RESET ROLE;
--         SELECT cron.schedule('rpc-chain-arrivals-seed', '13 11 * * *',
--           $$SET statement_timeout = '300s'; SELECT public.seed_saved_wallet_chain_arrivals();$$);
--         REVOKE EXECUTE ON FUNCTION public.seed_saved_wallet_chain_arrivals() FROM cron_heavy;

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-chain-arrivals-seed' AND username = 'postgres'
        AND schedule = '13 11 * * *') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-chain-arrivals-seed job at 13 11 * * *: re-read cron.job';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.seed_saved_wallet_chain_arrivals()'::regprocedure) THEN
    RAISE EXCEPTION 'seed_saved_wallet_chain_arrivals is no longer SECURITY DEFINER: cron_heavy would need table grants';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-chain-arrivals-seed');

GRANT EXECUTE ON FUNCTION public.seed_saved_wallet_chain_arrivals() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-chain-arrivals-seed', '13 11 * * *',
  $$SELECT public.seed_saved_wallet_chain_arrivals()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-chain-arrivals-seed'
        AND username = 'cron_heavy' AND schedule = '13 11 * * *' AND active
        AND command = 'SELECT public.seed_saved_wallet_chain_arrivals()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-chain-arrivals-seed') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.seed_saved_wallet_chain_arrivals()', 'execute')
     OR has_function_privilege('authenticated', 'public.seed_saved_wallet_chain_arrivals()', 'execute') THEN
    RAISE EXCEPTION 'post-condition: anon/authenticated can execute seed_saved_wallet_chain_arrivals';
  END IF;
END
$mig$;
