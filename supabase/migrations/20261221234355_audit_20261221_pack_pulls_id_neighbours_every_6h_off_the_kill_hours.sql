-- audit_20261221_pack_pulls_id_neighbours_every_6h_off_the_kill_hours — 2026-12-21 ~3:45 PM PT (Claude Code cloud,
-- autonomous pass; Trevor "Keep going" / "Don't stop").
--
-- WHY: pg_cron job 633 `rpc-pack-pulls-id-neighbours` (`4 */3 * * *`, postgres, cut at 120 s) was killed on 10 of
-- 56 runs in 7 days. Over 14 days, by start hour (UTC): 0 → 5 kills / 14 runs, 6 → 3, 12 → 2, 3 → 1, 18 → 1,
-- and 9 / 15 / 21 → 0. The 0 and 6 UTC kills are the 4 PM and 10 PM PT IO windows (inbox 2026-12-21T0735Z).
-- The work does not need a 3-hour cadence. Over the ~73 h pipeline_runs keeps (19 logged runs) it named 58 pulls
-- and cleared 76 stale inferences, clearing on only 2 runs. Every run re-derives every inferred name (6,027 now)
-- through `topshot_id_neighbours`, a non-inlined function: measured 12-21 on a 500-row sample, 14.4k buffers there
-- (~29 per row, 12.4 s of read time cold) — roughly 175k buffers a run at today's 6,027 rows.
--
-- WHAT: schedule only. `4 3-21/6 * * *` = 03:04 / 09:04 / 15:04 / 21:04 UTC (7:04 PM / 1:04 AM / 7:04 AM / 1:04 PM
-- PT) — the four hours of the old grid with 1 kill in 56 runs between them. Same job id, command and role; :04 is
-- the minute 20261211051627 checked clear. Halves the lane's IO and takes it out of the 0 / 6 / 12 UTC hours. A new
-- name waits up to 6 h instead of 3 h. pipeline_cadence_watchlist for `pack-pulls-id-neighbours` allows 543 min
-- silent / 1086 min without success, above the new 360 min gap, so no alarm changes.
-- anon-exec: not applicable — no function created or re-granted.
--
-- REVERT: SELECT cron.alter_job(633, schedule := '4 */3 * * *');

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job
       WHERE jobid = 633 AND jobname = 'rpc-pack-pulls-id-neighbours' AND username = 'postgres'
         AND schedule = '4 */3 * * *' AND active
         AND command = 'SELECT public.name_pack_pulls_by_id_neighbours();') <> 1 THEN
    RAISE EXCEPTION 'rpc-pack-pulls-id-neighbours: expected the active postgres job 633 at 4 */3, found none';
  END IF;

  PERFORM cron.alter_job(633, schedule := '4 3-21/6 * * *');

  IF (SELECT count(*) FROM cron.job
       WHERE jobid = 633 AND jobname = 'rpc-pack-pulls-id-neighbours' AND username = 'postgres'
         AND schedule = '4 3-21/6 * * *' AND active
         AND command = 'SELECT public.name_pack_pulls_by_id_neighbours();') <> 1 THEN
    RAISE EXCEPTION 'rpc-pack-pulls-id-neighbours: the schedule change did not land as written';
  END IF;
END
$mig$;
