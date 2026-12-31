-- rpc-panini-profile-holdings-stored (migration 20261231040535) took two collectors a run, hourly. The first run by hand,
-- for the largest profile alone (31,514 cards, little of it in memory), took 66.5 s and 527,075 blocks (2026-12-30 8:06 PM PT).
-- Two in one statement could reach the 120 s statement timeout, and a killed run undoes both. So: ONE a run, twice an
-- hour (minutes 2 and 46, both among the quietest of the last 24 h). Same number of refreshes; a new walk's cards still
-- show within two hours when all four profiles are due at once.
-- No function changes. No DDL.
-- Revert: SELECT cron.schedule('rpc-panini-profile-holdings-stored', '2 * * * *', <the command in 20261231040535>);
SELECT cron.schedule('rpc-panini-profile-holdings-stored', '2,46 * * * *',
  $c$SELECT public.log_pipeline_run('panini-profile-holdings-stored', now(), (x.r->>'due')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_panini_profile_holdings_stored(1) AS r) x$c$);

UPDATE public.pipeline_cadence_watchlist
   SET notes = replace(notes, '(minute 2, hourly)', '(minutes 2 and 46, one profile a run)')
 WHERE pipeline = 'panini-profile-holdings-stored';
