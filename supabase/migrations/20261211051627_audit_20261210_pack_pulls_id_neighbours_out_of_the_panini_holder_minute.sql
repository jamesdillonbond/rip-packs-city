-- 2026-12-10 (Cowork cloud, 9:16 PM PT; Trevor: "work autonomously ... Fix any issues you encounter").
--
-- Job 633 `rpc-pack-pulls-id-neighbours` (`29 */3 * * *`, postgres, cut at about 120 s) and job 775
-- `rpc-panini-holder-concentration` (`29 12 * * *`, postgres, 300 s, average 152 s over 4 days) start in the same
-- minute once a day: 12:29 UTC = 4:29 AM PT.
--
-- Read from cron.job_run_details, 12-04 10:29 PM to 12-10 7:29 PM PT (48 runs of job 633):
--   * the six 4:29 AM PT runs: 98 s, 101 s, KILLED (12-07), 104 s, 103 s, KILLED (12-10);
--   * 35 of the other 42 runs took 27 to 42 s. The seven that did not: 58 s and 65 s (1:29 PM PT 12-05 and
--     12-06), 61 / 91 / 106 s (the evening and night of 12-09), and two kills (1:29 AM PT 12-07, 4:29 PM PT 12-10).
-- So the morning slot is about three times slower than the lane's ordinary run, every day, and has been killed on
-- two of six mornings. A killed run costs a 3 h delay (the next tick redoes the work); nothing is lost.
--
-- Move job 633 to minute :04 of the same hours: `4 */3 * * *`.
--   * Over 4 days, no job longer than 20 s was running at :04 of hours 0,3,...,21 UTC on 3 or more occasions.
--     The same read finds `rpc-atlas-pack-ev` at :25, `rpc-pack-rip-backfill-eligible-refresh` at :14 and the two
--     :33 jobs at :35, which is why :04 and not those.
--   * :04 of hours 0 and 12 UTC is 41 minutes before the seed-wallet-refresh cohorts start (:45).
--   * :04 is not an insights-cache tick (:07, :22, :37, :52).
-- Schedule only: same job id, command and role. The Panini job is left where it is (the last of a spaced daily
-- Panini chain at 12:01 / 12:11 / 12:21 / 12:29 UTC). The pipeline's silence watch (543 min) is not affected: the
-- one-off gap on the change is under 3 h.
--
-- Falsifier: the 12:04 UTC (4:04 AM PT) run of job 633 should take what its ordinary runs take, 27 to 42 s.
-- If it still takes 90 s or more on 3 of the next 7 mornings, sharing a minute with job 775 was not the cause:
-- revert and read what else runs at 4 AM PT.
--
-- Read back after apply (20261211051627, 9:16:27 PM PT): job 633 `4 */3 * * *`, postgres, active, command
-- unchanged. First run at the new minute: 10:04 PM PT 12-10; first morning run: 4:04 AM PT 12-11.
--
-- Revert: SELECT cron.alter_job(633, schedule := '29 */3 * * *');

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job
       WHERE jobid = 633 AND jobname = 'rpc-pack-pulls-id-neighbours' AND username = 'postgres'
         AND schedule = '29 */3 * * *' AND active
         AND command = 'SELECT public.name_pack_pulls_by_id_neighbours();') <> 1 THEN
    RAISE EXCEPTION 'rpc-pack-pulls-id-neighbours: expected the active postgres job 633 at 29 */3, found none';
  END IF;

  PERFORM cron.alter_job(633, schedule := '4 */3 * * *');

  IF (SELECT count(*) FROM cron.job
       WHERE jobid = 633 AND jobname = 'rpc-pack-pulls-id-neighbours' AND username = 'postgres'
         AND schedule = '4 */3 * * *' AND active
         AND command = 'SELECT public.name_pack_pulls_by_id_neighbours();') <> 1 THEN
    RAISE EXCEPTION 'rpc-pack-pulls-id-neighbours: the schedule change did not land as written';
  END IF;
END
$mig$;
