-- 2026-12-31 · three 15-minute jobs leave the minutes the site's insights refresh runs in
--
-- WHY. The Vercel cron /api/cron/refresh-insights-cache (vercel.json `7,22,37,52 * * * *`) builds about 25 boards,
-- and three pg_cron jobs started in the same minute for no reason of their own. Edge logs, 12:00 to 7:00 PM PT
-- 12-31, nine visitor-facing reads (edition, pack, team, Panini serial, MFL item): 0.45 % took over 3 s at :07,
-- 0.53 % at :22, 0.36 % at :52 and 0.37 % at :38, against 0.00 to 0.04 % in the quiet minutes.
-- cron-and-schedulers.md already says to stay off these four minutes.
--
--   596 rpc-allday-ghost-listings-refresh    avg 22 s, max 53 s  -> 5,20,35,50
--   527 rpc-pack-market-sales-cache-refresh  avg 19 s, max 48 s  -> 10,25,40,55
--    77 rpc-roll-pack-ask-hourly-low         avg  8 s, max 22 s  -> 13,28,43,58   (cron_heavy)
-- Minutes picked where visitor reads over 3 s were 0.00 to 0.11 %. Still every 15 minutes; same ids, commands and
-- roles. None of the three reads the clock's minute: 596 and 527 pick what is unprocessed, 77 keeps an hourly low
-- and now takes its last sample of the hour at :58, not :52. Job 878 (avg 1.4 s) stays.
-- The refresh itself is spread in the same session's code commit (lib/cron/run-in-lanes.ts).
--
-- Job 77 belongs to cron_heavy, so its owner re-schedules it by name (cron-and-schedulers.md, 12-10).
--
-- REVERT: SELECT cron.alter_job(596, schedule := '7,22,37,52 * * * *');
--         SELECT cron.alter_job(527, schedule := '7,22,37,52 * * * *');
--         SET LOCAL ROLE cron_heavy; SELECT cron.schedule('rpc-roll-pack-ask-hourly-low', '7,22,37,52 * * * *', 'SELECT public.roll_pack_ask_hourly_low()'); RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE active AND schedule = '7,22,37,52 * * * *' AND (
        (jobid = 596 AND jobname = 'rpc-allday-ghost-listings-refresh' AND username = 'postgres')
     OR (jobid = 527 AND jobname = 'rpc-pack-market-sales-cache-refresh' AND username = 'postgres')
     OR (jobid = 77 AND jobname = 'rpc-roll-pack-ask-hourly-low' AND username = 'cron_heavy'
         AND command = 'SELECT public.roll_pack_ask_hourly_low()'))) <> 3 THEN
    RAISE EXCEPTION 'off-the-insights-tick: jobs 596 / 527 / 77 are not as expected';
  END IF;
END
$mig$;

SELECT cron.alter_job(596, schedule := '5,20,35,50 * * * *');
SELECT cron.alter_job(527, schedule := '10,25,40,55 * * * *');

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-roll-pack-ask-hourly-low', '13,28,43,58 * * * *', $$SELECT public.roll_pack_ask_hourly_low()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE active AND (
        (jobid = 596 AND schedule = '5,20,35,50 * * * *')
     OR (jobid = 527 AND schedule = '10,25,40,55 * * * *')
     OR (jobid = 77 AND schedule = '13,28,43,58 * * * *' AND username = 'cron_heavy'
         AND command = 'SELECT public.roll_pack_ask_hourly_low()'))) <> 3
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-roll-pack-ask-hourly-low') <> 1 THEN
    RAISE EXCEPTION 'off-the-insights-tick: the schedule changes did not land as written';
  END IF;
END
$mig$;
