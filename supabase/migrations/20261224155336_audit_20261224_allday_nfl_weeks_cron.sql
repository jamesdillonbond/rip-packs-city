-- 2026-12-24: schedule the All Day Big Weeks writer. Hourly at :33 (one statement; logs pipeline 'allday-nfl-weeks').
-- Out of season it still keeps the player market row fresh and writes 0 weeks, which is ok=true.
-- Revert: SELECT cron.unschedule('rpc-allday-nfl-weeks'); DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'allday-nfl-weeks';
SELECT cron.schedule('rpc-allday-nfl-weeks', '33 * * * *',
  $c$SELECT public.log_pipeline_run('allday-nfl-weeks', now(), (x.r->>'written')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, NULL, 'nfl_all_day', NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_allday_nfl_weeks(9) AS r) x;$c$);
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'allday-nfl-weeks', 240, 'info',
       'pg_cron rpc-allday-nfl-weeks (33 * * * * UTC) since 2026-12-24. NFL box-score lines beside All Day asks and sales (refresh_allday_nfl_weeks) for /insights/allday-big-weeks. Silence = stale asks on that board only. written=0 is normal out of season.',
       true, 720
WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist WHERE pipeline = 'allday-nfl-weeks');
