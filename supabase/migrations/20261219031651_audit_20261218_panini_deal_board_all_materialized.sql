-- audit_20261218_panini_deal_board_all_materialized (Claude Code cloud, attended, 2026-12-18 7:17 PM PT)
--
-- WHY. The Panini all-products deal board (`panini_deal_board_all`, the Sniper tab and the
-- panini-squeeze page's Deals (all products)) is read live by the 15-minute
-- `refresh-insights-cache` warm under service_role's 30 s statement_timeout. The view costs
-- ~100k buffers, 12 s warm and 20-24 s cold. It timed out 10 times in the 23 h to 7:13 PM PT
-- 12-18 (Vercel runtime logs, "[panini-more-boards] panini_deal_board_all: canceling statement
-- due to statement timeout"), 8 of them 9:20-11:50 AM PT. The warm route's maxDuration is 60 s,
-- so a longer timeout on the read does not fit. The same view refreshes inside
-- mv_panini_public_deals every hour from pg_cron in ~20 s (job 796, 8 of 8 ok on 12-18).
--
-- WHAT. A materialized copy of the view, plus the time it was refreshed, refreshed by pg_cron
-- (postgres-owned: 120 s default, no 30 s cap) at :02/:18/:32/:48, 4-5 minutes before each warm
-- (:07/:22/:37/:52). The reader (lib/insights/panini-more-boards.ts) reads the copy and falls
-- back to the live view when the copy errors, is empty, or is older than 35 minutes, so a dead
-- refresh can never present old asks as current. The view itself is unchanged.
--
-- REVERT:
--   SELECT cron.unschedule('panini-deal-board-all-mv');
--   DROP FUNCTION IF EXISTS public.refresh_panini_deal_board_all_mv();
--   DROP MATERIALIZED VIEW IF EXISTS public.mv_panini_deal_board_all;
--   (the reader falls back to the live view on the read error by itself; revert its commit too)

CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_panini_deal_board_all AS
SELECT d.*, now() AS refreshed_at
  FROM public.panini_deal_board_all d
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS mv_panini_deal_board_all_pk ON public.mv_panini_deal_board_all (sku);
REVOKE ALL ON public.mv_panini_deal_board_all FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_panini_deal_board_all TO service_role;

COMMENT ON MATERIALIZED VIEW public.mv_panini_deal_board_all IS
  'Materialized copy of panini_deal_board_all (audit_20261218) with refreshed_at. Refreshed at :02/:18/:32/:48 by refresh_panini_deal_board_all_mv(). Read by lib/insights/panini-more-boards.ts, which falls back to the live view when this is older than 35 minutes, empty or unreadable.';

CREATE OR REPLACE FUNCTION public.refresh_panini_deal_board_all_mv()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_rows    integer := 0;
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_panini_deal_board_all;
  SELECT count(*) INTO v_rows FROM public.mv_panini_deal_board_all;
  PERFORM public.log_pipeline_run('panini-deal-board-all-mv', v_started, v_rows, v_rows, 0, true, NULL,
    'panini_blockchain', NULL, NULL, jsonb_build_object('source', 'audit_20261218'));
  RETURN v_rows;
EXCEPTION WHEN query_canceled OR OTHERS THEN
  PERFORM public.log_pipeline_run('panini-deal-board-all-mv', v_started, 0, 0, 0, false, SQLERRM,
    'panini_blockchain', NULL, NULL, jsonb_build_object('source', 'audit_20261218', 'sqlstate', SQLSTATE));
  RETURN -1;
END;
$function$;

REVOKE ALL ON FUNCTION public.refresh_panini_deal_board_all_mv() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_deal_board_all_mv() TO service_role;

-- first fill (non-concurrent: CONCURRENTLY needs a populated view)
REFRESH MATERIALIZED VIEW public.mv_panini_deal_board_all;

SELECT cron.schedule('panini-deal-board-all-mv', '2,18,32,48 * * * *',
                     'SELECT public.refresh_panini_deal_board_all_mv()');

DO $$
DECLARE n int; s int;
BEGIN
  SELECT count(*), count(DISTINCT sku) INTO n, s FROM public.mv_panini_deal_board_all;
  IF n = 0 OR n <> s THEN RAISE EXCEPTION 'mv_panini_deal_board_all: % rows, % distinct sku', n, s; END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-deal-board-all-mv') <> 1 THEN
    RAISE EXCEPTION 'panini-deal-board-all-mv: expected exactly one cron job';
  END IF;
END $$;
