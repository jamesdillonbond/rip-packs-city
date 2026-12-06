-- audit_20261206_three_panini_refresh_jobs_run_as_cron_heavy
-- 2026-12-06 ~2:29 PM PT (Cowork cloud, Panini audit pass). Three hourly-class Panini refresh jobs ran as postgres,
-- whose pg_cron statements are cut at 120 s (database.md, 11-29: "move the job to cron_heavy"). 14-day read of
-- cron.job_run_details:
--   714 rpc-panini-sale-feed-status-refresh  208 runs, 5 killed at 120 s (latest 12-06 10:53 AM PT), 22 over 90 s.
--       Its cost is a fixed full aggregate that grows with panini_card_serials; the 11-16 slot move and the 11-28
--       cut to every 3 hours lowered the kill count, not the per-run cost.
--   719 rpc-panini-sales-analytics-refresh   672 runs, 3 killed (latest 12-05 5:02 PM PT), longest 135 s.
--   795 panini-offer-spread                  336 runs, 0 killed, 12 over 90 s, longest 117 s.
-- WHAT. Each keeps its name, schedule and one-statement command; the owner becomes cron_heavy (600 s from the
-- role). All three functions are SECURITY DEFINER (owner postgres), so cron_heavy needs only EXECUTE. No function
-- is created or replaced; anon / authenticated EXECUTE stays false on all three (asserted below).
-- Left as they are: 921 panini-rookie-board and the SET-prefixed 775 / 353 call SECURITY INVOKER functions, which
-- cron_heavy (no table rights) cannot run.
-- Revert, per job: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('<name>'); RESET ROLE;
--                  SELECT cron.schedule('<name>', '<schedule>', '<command>');   -- as postgres

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sale-feed-status-refresh' AND username = 'postgres'
        AND schedule = '53 */3 * * *' AND command = 'SELECT public.refresh_panini_sale_feed_status();') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-panini-sale-feed-status-refresh job as recorded: re-read cron.job';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sales-analytics-refresh' AND username = 'postgres'
        AND schedule = '2,32 * * * *' AND command = 'SELECT public.refresh_panini_sales_analytics();') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-panini-sales-analytics-refresh job as recorded: re-read cron.job';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-offer-spread' AND username = 'postgres'
        AND schedule = '38 * * * *' AND command = 'SELECT public.refresh_panini_offer_spread()') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned panini-offer-spread job as recorded: re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-panini-sale-feed-status-refresh');
SELECT cron.unschedule('rpc-panini-sales-analytics-refresh');
SELECT cron.unschedule('panini-offer-spread');

GRANT EXECUTE ON FUNCTION public.refresh_panini_sale_feed_status() TO cron_heavy;
GRANT EXECUTE ON FUNCTION public.refresh_panini_sales_analytics() TO cron_heavy;
GRANT EXECUTE ON FUNCTION public.refresh_panini_offer_spread() TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-panini-sale-feed-status-refresh', '53 */3 * * *', $$SELECT public.refresh_panini_sale_feed_status();$$);
SELECT cron.schedule('rpc-panini-sales-analytics-refresh', '2,32 * * * *', $$SELECT public.refresh_panini_sales_analytics();$$);
SELECT cron.schedule('panini-offer-spread', '38 * * * *', $$SELECT public.refresh_panini_offer_spread()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sale-feed-status-refresh' AND username = 'cron_heavy' AND schedule = '53 */3 * * *'
        AND active AND command = 'SELECT public.refresh_panini_sale_feed_status();') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sale-feed-status-refresh') <> 1 THEN
    RAISE EXCEPTION 'post-condition: rpc-panini-sale-feed-status-refresh did not land exactly once as cron_heavy';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_sale_feed_status()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_sale_feed_status()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_panini_sale_feed_status';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sales-analytics-refresh' AND username = 'cron_heavy' AND schedule = '2,32 * * * *'
        AND active AND command = 'SELECT public.refresh_panini_sales_analytics();') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-sales-analytics-refresh') <> 1 THEN
    RAISE EXCEPTION 'post-condition: rpc-panini-sales-analytics-refresh did not land exactly once as cron_heavy';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_sales_analytics()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_sales_analytics()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_panini_sales_analytics';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-offer-spread' AND username = 'cron_heavy' AND schedule = '38 * * * *'
        AND active AND command = 'SELECT public.refresh_panini_offer_spread()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'panini-offer-spread') <> 1 THEN
    RAISE EXCEPTION 'post-condition: panini-offer-spread did not land exactly once as cron_heavy';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_offer_spread()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_panini_offer_spread()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_panini_offer_spread';
  END IF;
END
$mig$;
