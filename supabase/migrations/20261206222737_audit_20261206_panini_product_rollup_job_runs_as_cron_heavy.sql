-- audit_20261206_panini_product_rollup_job_runs_as_cron_heavy
-- 2026-12-06 ~2:27 PM PT (Cowork cloud, Panini audit pass).
-- Job 789 `panini-product-rollup` (minute 6, hourly) ran as postgres, whose pg_cron statements are cut at about
-- 120 s. Its 738 recorded runs since 11-05: p50 38 s, 8 over 90 s, the longest 122 s, 0 failed. Today's last three
-- took 82, 53 and 79 s. One slow hour past the limit would leave every Panini product page on an hour-old rollup
-- with nothing reporting it but cron.job_run_details.
-- WHAT. Same job name, schedule and one-statement command; the owner becomes cron_heavy (statement_timeout=600s
-- from the role). refresh_panini_product_rollup() is SECURITY DEFINER (owner postgres), so cron_heavy needs only
-- EXECUTE. No function is created or replaced; anon / authenticated EXECUTE stays false (asserted below).
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('panini-product-rollup'); RESET ROLE;
--         SELECT cron.schedule('panini-product-rollup', '6 * * * *', 'SELECT public.refresh_panini_product_rollup()');

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-product-rollup' AND username = 'postgres'
        AND schedule = '6 * * * *' AND command = 'SELECT public.refresh_panini_product_rollup()') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned panini-product-rollup job at minute 6: re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('panini-product-rollup');

GRANT EXECUTE ON FUNCTION public.refresh_panini_product_rollup() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('panini-product-rollup', '6 * * * *', $$SELECT public.refresh_panini_product_rollup()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-product-rollup'
        AND username = 'cron_heavy' AND schedule = '6 * * * *' AND active
        AND command = 'SELECT public.refresh_panini_product_rollup()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'panini-product-rollup') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_product_rollup()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_product_rollup()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_panini_product_rollup';
  END IF;
END
$mig$;
