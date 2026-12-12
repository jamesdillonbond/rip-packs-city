-- 2026-12-12: schedule the Big Nights writer (20261212154254). Hourly at :14 (one statement; logs pipeline
-- 'topshot-nba-nights'). A warm run over 3 nights is ~7–12 s (backfill of 8 nights: 7.2 s, 749 rows).
-- Revert: SELECT cron.unschedule('rpc-topshot-nba-nights');
SELECT cron.schedule('rpc-topshot-nba-nights', '14 * * * *',
  $c$SELECT public.log_pipeline_run('topshot-nba-nights', now(), (x.r->>'written')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, NULL, 'nba_top_shot', NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_topshot_nba_nights(3) AS r) x;$c$);
