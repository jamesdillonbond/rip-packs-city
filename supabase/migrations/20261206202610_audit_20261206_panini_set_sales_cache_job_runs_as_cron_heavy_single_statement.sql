-- audit_20261206_panini_set_sales_cache_job_runs_as_cron_heavy_single_statement
-- 2026-12-06 ~12:26 PM PT (Cowork cloud, Panini audit pass). Corrects 20261206201643 before its first run
-- (next tick 3:15 PM PT). That migration re-scheduled job 979 with a
-- `SET statement_timeout = '300s'; SELECT …` command, the two-statement shape that can FREEZE THE WHOLE
-- pg_cron SCHEDULER for the length of the run (docs/reference/database.md, measured 11-29 / 11-30; banned by
-- __tests__/migration-cron-command-is-one-statement.test.ts, which reddened CI on the push).
-- WHAT. Same job name and schedule ('15 */3 * * *' UTC). The budget now comes from the ROLE (cron_heavy
-- carries statement_timeout=600s) and the command is ONE statement. Both functions are SECURITY DEFINER
-- (owner postgres), so cron_heavy needs only EXECUTE on them.
-- No function is created or replaced here; anon / authenticated EXECUTE stays false on both (asserted below).
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-set-sales-cache'); RESET ROLE;
--         then the hourly cron.schedule call from 20261206185917 (as postgres).

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-set-sales-cache' AND username = 'postgres') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-panini-set-sales-cache job (20261206201643): re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-panini-set-sales-cache');

GRANT EXECUTE ON FUNCTION public.refresh_panini_set_sales_cache() TO cron_heavy;
GRANT EXECUTE ON FUNCTION public.panini_name_products_from_asset_path() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-panini-set-sales-cache', '15 */3 * * *',
  $$SELECT public.refresh_panini_set_sales_cache(), public.panini_name_products_from_asset_path()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-set-sales-cache'
        AND username = 'cron_heavy' AND schedule = '15 */3 * * *' AND active
        AND command = 'SELECT public.refresh_panini_set_sales_cache(), public.panini_name_products_from_asset_path()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-set-sales-cache') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_set_sales_cache()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_set_sales_cache()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.panini_name_products_from_asset_path()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.panini_name_products_from_asset_path()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on a set-sales cache function';
  END IF;
END
$mig$;
