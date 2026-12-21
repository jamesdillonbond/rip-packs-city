-- audit_20261221_candy_ghost_purge_job_runs_as_cron_heavy — 2026-12-21 ~12:25 PM PT (Claude Code cloud, autonomous
-- pass; Trevor "Keep going").
--
-- WHY: pg_cron job 201 `rpc-candy-wmc-ghost-purge` (`10 9 * * *` UTC = 1:10 AM PT, as postgres) was killed at exactly
-- 120 s again on 12-21 (also 12-14, 12-15; 11–104 s on the other nine of the last twelve nights). 20261215174115
-- raised the FUNCTION's statement_timeout 120 s → 300 s on the premise that the 120 s was the function's own setting.
-- The 12-21 kill at 120 s refutes that: a function-level `SET statement_timeout` is inert under pg_cron (the running
-- top-level statement's timer is already armed with the session value — CLAUDE.md, Database). Measured 12-21:
-- `postgres` has no statement_timeout in rolconfig nor in pg_db_role_setting, so the 120 s is the server default the
-- pg_cron session starts with. `cron_heavy` carries `statement_timeout=600s` at the ROLE level, which IS the session
-- value, so the job gets 600 s there (the 12-15 measure of the scan alone was 57.7 s cold, 302k heap fetches — Candy
-- rows churn ~510k/day, so the "index-only" pass is heap-bound and its time swings).
-- While it fails, superseded Candy ghost rows (a card shown in a wallet that no longer holds it) accumulate a day.
--
-- WHAT: re-schedule the job, same name/schedule/command, owned by cron_heavy (precedent: 20261215061415). The function
-- is SECURITY DEFINER, so cron_heavy needs only EXECUTE; no table grant. Body unchanged (prosrc pinned in
-- db-invariants-drift-guard). The inert 300 s function setting is left as it is (harmless; keeps PostgREST callers'
-- budget as 20261215174115 set it).
-- anon-exec: not granted — GRANT EXECUTE goes to cron_heavy only; anon/authenticated ACL unchanged.
--
-- REVERT: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-candy-wmc-ghost-purge'); RESET ROLE;
--         SELECT cron.schedule('rpc-candy-wmc-ghost-purge', '10 9 * * *', 'SELECT public.purge_candy_wmc_ghost_rows();');
--         REVOKE EXECUTE ON FUNCTION public.purge_candy_wmc_ghost_rows() FROM cron_heavy;

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-candy-wmc-ghost-purge' AND username = 'postgres'
        AND schedule = '10 9 * * *' AND command = 'SELECT public.purge_candy_wmc_ghost_rows();') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-candy-wmc-ghost-purge job at 10 9 * * *: re-read cron.job';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.purge_candy_wmc_ghost_rows()'::regprocedure) THEN
    RAISE EXCEPTION 'purge_candy_wmc_ghost_rows is no longer SECURITY DEFINER: cron_heavy would need table grants';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-candy-wmc-ghost-purge');

GRANT EXECUTE ON FUNCTION public.purge_candy_wmc_ghost_rows() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-candy-wmc-ghost-purge', '10 9 * * *',
  $$SELECT public.purge_candy_wmc_ghost_rows()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-candy-wmc-ghost-purge'
        AND username = 'cron_heavy' AND schedule = '10 9 * * *' AND active
        AND command = 'SELECT public.purge_candy_wmc_ghost_rows()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-candy-wmc-ghost-purge') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.purge_candy_wmc_ghost_rows()', 'execute')
     OR has_function_privilege('authenticated', 'public.purge_candy_wmc_ghost_rows()', 'execute') THEN
    RAISE EXCEPTION 'post-condition: anon/authenticated can execute purge_candy_wmc_ghost_rows';
  END IF;
END
$mig$;
