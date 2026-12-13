-- audit_20261213_sealed_tcgcsv_ingest_window_to_0157z
--
-- 2026-12-13 (Claude Code cloud; Trevor: "Keep going and do it all").
--
-- WHY. The first day's window (21:07–23:57 UTC, 18 ticks) ran out with Lorcana done and Magic at 394/459 groups,
-- because 12-13 is a Sunday (every group is walked, not only the last 730 days) and the schedule went live at 3:07 PM
-- PT. Pokémon EN/JP, One Piece and Riftbound would have waited until Monday. Widening the window to 01:57 UTC
-- (1:07–5:57 PM PST, 30 ticks) lets today's pass finish and gives every future Sunday walk the headroom the
-- 20261213225807 header warned it might need. A tick after every game is done is a no-op (one small read set).
--
-- anon-exec: n/a (no function created or replaced).
-- REVERT: SELECT cron.alter_job((SELECT jobid FROM cron.job WHERE jobname = 'rpc-sealed-tcgcsv-ingest'),
--                               schedule := '7,17,27,37,47,57 21,22,23 * * *');
DO $mig$
DECLARE v_jobid bigint;
BEGIN
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'rpc-sealed-tcgcsv-ingest';
  IF v_jobid IS NULL THEN RAISE EXCEPTION 'rpc-sealed-tcgcsv-ingest is not scheduled'; END IF;
  PERFORM cron.alter_job(v_jobid, schedule := '7,17,27,37,47,57 0,1,21,22,23 * * *');
END
$mig$;
