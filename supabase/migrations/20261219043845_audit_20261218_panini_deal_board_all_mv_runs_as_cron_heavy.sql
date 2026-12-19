-- 2026-12-18 · 8:38 PM PT — job `panini-deal-board-all-mv` (20261219031651) moves to cron_heavy,
-- and its pipeline goes on the cadence watchlist.
--
-- Why: its first six production runs were 20 / 27 / 97 / 112 / 52 / 54 s against the postgres
-- role's 120 s cap — the SAME work each run (pgss: ~132k blocks/call, ~37k read from disk,
-- ~8.7k temp), so the spread is IO, and the 112 s run sat 8 s under a kill. A kill is caught
-- (query_canceled → ok=false) and the reader falls back to the live view after 35 min, so this
-- is a margin fix, not an outage fix. cron_heavy carries statement_timeout=600s; the function is
-- SECURITY DEFINER, so it still refreshes as the view's owner.
-- Watch: nothing alarmed on a silent copy — the fallback would hide it. 45 min = 3 missed slots.
--
-- Revert:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('panini-deal-board-all-mv'); RESET ROLE;
--   SELECT cron.schedule('panini-deal-board-all-mv', '2,18,32,48 * * * *', 'SELECT public.refresh_panini_deal_board_all_mv()');
--   REVOKE EXECUTE ON FUNCTION public.refresh_panini_deal_board_all_mv() FROM cron_heavy;
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-deal-board-all-mv';

GRANT EXECUTE ON FUNCTION public.refresh_panini_deal_board_all_mv() TO cron_heavy;

SELECT cron.unschedule('panini-deal-board-all-mv')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'panini-deal-board-all-mv' AND username = 'postgres');

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('panini-deal-board-all-mv', '2,18,32,48 * * * *', 'SELECT public.refresh_panini_deal_board_all_mv()');
RESET ROLE;

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, is_active, notes)
SELECT 'panini-deal-board-all-mv', 45, 45, 'medium', true,
       'pg_cron panini-deal-board-all-mv (cron_heavy, :02/:18/:32/:48) -> refresh_panini_deal_board_all_mv() (2026-12-18). Feeds the /insights Panini all-products deals read; a dead copy falls back to the live view after 35 min, so this arm is the only signal it died.'
WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-deal-board-all-mv');

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-deal-board-all-mv') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'panini-deal-board-all-mv' AND username = 'cron_heavy' AND active
           AND schedule = '2,18,32,48 * * * *' AND command = 'SELECT public.refresh_panini_deal_board_all_mv()') <> 1 THEN
    RAISE EXCEPTION 'post-condition: exactly one panini-deal-board-all-mv job, as cron_heavy, same schedule and command';
  END IF;
  IF NOT has_function_privilege('cron_heavy', 'public.refresh_panini_deal_board_all_mv()', 'execute') THEN
    RAISE EXCEPTION 'post-condition: cron_heavy cannot execute refresh_panini_deal_board_all_mv()';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_panini_deal_board_all_mv()', 'execute') THEN
    RAISE EXCEPTION 'post-condition: anon must not execute refresh_panini_deal_board_all_mv()';
  END IF;
  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-deal-board-all-mv' AND is_active) <> 1 THEN
    RAISE EXCEPTION 'post-condition: cadence watch row missing';
  END IF;
END $$;
