-- 2026-12-24: schedule the two writers behind /insights/allday-playoff-race, in minutes few other jobs use.
--   rpc-nfl-season-feed      1,5 past even hours UTC: the first tick asks ESPN, the second reads the answers.
--   rpc-allday-playoff-race  11 past odd hours UTC: each team's All Day sales and cheapest ask (about 5 s).
-- Revert: SELECT cron.unschedule('rpc-nfl-season-feed'); SELECT cron.unschedule('rpc-allday-playoff-race');
--         DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline IN ('nfl-season-feed', 'allday-playoff-race');
SELECT cron.schedule('rpc-nfl-season-feed', '1,5 */2 * * *',
  $c$SELECT public.log_pipeline_run('nfl-season-feed', now(), (x.r->>'read')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.sync_nfl_season_feed() AS r) x;$c$);
SELECT cron.schedule('rpc-allday-playoff-race', '11 1-23/2 * * *',
  $c$SELECT public.log_pipeline_run('allday-playoff-race', now(), (x.r->>'written')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->'run'->>'error', 'nfl_all_day', NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_allday_playoff_race() AS r) x;$c$);
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT v.p, v.s, 'info', v.n, true, v.w
  FROM (VALUES
    ('nfl-season-feed', 300, 'pg_cron rpc-nfl-season-feed (1,5 past even hours UTC) since 2026-12-24. NFL records, seeds and playoff results from ESPN (sync_nfl_season_feed) for /insights/allday-playoff-race: the first tick asks, the second reads. written=0 on the asking tick, and all day from Feb 21 to Aug 31, is normal.', 780),
    ('allday-playoff-race', 300, 'pg_cron rpc-allday-playoff-race (11 past odd hours UTC) since 2026-12-24. Each NFL team''s All Day sales and cheapest ask (refresh_allday_playoff_race). Also records a finished season once, 16 days after the Super Bowl.', 780)
  ) v(p, s, n, w)
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = v.p);
