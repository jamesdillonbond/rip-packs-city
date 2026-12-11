-- 2026-12-10 (Cowork cloud, 6:05 PM PT; Trevor: "Keep going").
--
-- Inbox 2026-12-08T0310Z (Claude Code): job 818 `rpc-topshot-map-atlas-reconcile` scans every Top Shot Atlas event
-- daily at 4:47 AM PT. It took 176 s on 12-06 and hit its 300 s wall on 12-07, and 58 s when run on a quiet
-- evening. The filing's revised suggestion: "move the slot out of the spell … read cron.job_run_details for the
-- spell's edges first."
--
-- The edges are now known (measured 12-10, docs/reference/cron-and-schedulers.md, last section): the
-- seed-wallet-refresh passes dispatch their four cohorts at :45, :59, :13 and :27 of UTC hours 0 and 12-13. This job
-- started at 12:47 UTC, two minutes after the first cohort of the morning pass. Runs since: 95, 96, 104 s.
--
-- Move it to 14:48 UTC (6:48 AM PT). Hours 5 to 9 AM PT are the quietest of the day (pg_cron total 19-21k s an
-- hour over 4 days, 0 to 1 failed runs); minute 48 of 14 UTC has no job over 20 s starting in it (4 days).
-- Schedule only: same job id, same command, same role. The watch allows 1,560 minutes of silence; the one-off
-- gap on 12-11 is 26 h 1 min from start to start and the sentinel reads it at 6:04 AM PT (25.3 h) and 7:04 AM PT
-- (after the run), so it does not trip. The full-scan design point in the filing still stands and is not changed.
--
-- Read back after apply (20261211020530, 6:05 PM PT): job 818 schedule '48 14 * * *', active, postgres, command
-- unchanged; the watchlist note reads 6:48 AM PT.
--
-- Revert: SELECT cron.alter_job(818, schedule := '47 12 * * *');
--         UPDATE public.pipeline_cadence_watchlist SET notes = 'Daily 4:47 AM PT: repoints Top Shot moment attribution to Atlas-unanimous editions (#226). Logs every run.' WHERE pipeline = 'topshot-map-atlas-reconcile';

DO $$
DECLARE v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM cron.job
   WHERE jobid = 818 AND jobname = 'rpc-topshot-map-atlas-reconcile' AND username = 'postgres'
     AND schedule = '47 12 * * *' AND active
     AND command = 'SET statement_timeout = ''300s''; SELECT public.reconcile_topshot_map_with_atlas(500)';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'rpc-topshot-map-atlas-reconcile: expected the active daily 12:47 UTC postgres job 818, found % match(es)', v_n;
  END IF;

  PERFORM cron.alter_job(818, schedule := '48 14 * * *');

  IF (SELECT count(*) FROM cron.job WHERE jobid = 818 AND schedule = '48 14 * * *' AND active
        AND jobname = 'rpc-topshot-map-atlas-reconcile' AND username = 'postgres'
        AND command = 'SET statement_timeout = ''300s''; SELECT public.reconcile_topshot_map_with_atlas(500)') <> 1 THEN
    RAISE EXCEPTION 'rpc-topshot-map-atlas-reconcile: the schedule change did not land as written';
  END IF;
END $$;

UPDATE public.pipeline_cadence_watchlist
   SET notes = 'Daily 6:48 AM PT (14:48 UTC; moved 2026-12-10 from 4:47 AM PT, which sat two minutes after the first cohort of the morning seed-wallet-refresh pass): repoints Top Shot moment attribution to Atlas-unanimous editions (#226). Logs every run.'
 WHERE pipeline = 'topshot-map-atlas-reconcile';
