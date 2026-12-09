-- 2026-12-08 ~6:20 PM PT (Claude Code, attended) — pg_cron job 330 `rpc-thp-leg-panini`:
-- `58 0,6,12,18 * * *` (4x/day) -> `42 3,15 * * *` (2x/day, 7:42 AM / 7:42 PM PT).
--
-- Why (inbox 2026-12-08 5:05 PM PT, daytime monitor: `ts-sold-floor-clear` hourly FULL tick killed at its 120 s
-- statement timeout on 12-07 and 12-08, both 5:00 PM PT):
--   * Job 825's full tick (:00) by the UTC hour it starts in, 4 days of pipeline_runs:
--       hours 1,7,13,19 (2 min after this job's :58 start)  n=13  median 39.3 s  mean 54.2 s  2 kills
--       hours 4,10,16,22 (after job 983 :53 alone)           n=12  median 24.5 s  mean 27.2 s  0 kills
--       all other hours                                       n=48  median 21.0 s  mean 29.2 s  0 kills
--     The kills were not lock waits (the only `still waiting` lines at 5:01-5:02 PM PT were PostgREST wmc deletes).
--   * This job is a full sequential scan of panini_card_serials (9.2 GB heap, 1.17M pages, 6.9M rows; the view
--     v_panini_serial_sale_field_supply reads `raw` jsonb for every row captured in 30 days = ~all of them),
--     85-180 s every run, to produce two numbers. From :58 it runs straight through the :00 cluster.
--   * Moved once already (11-25, `20261126013912`, :09 -> :58). The cron-ops rule: stop re-placing a heavy READ
--     onto another busy minute. So this also halves the read: 4 -> 2 scans/day (~18 GB/day of heap reads less).
--     v_rpc_trust_health reads a precompute older than 24 h as 999 (breach); 12 h spacing leaves a full missed run
--     of margin. Both arms are DAY-granular (dry_days is a streak counted in capture days; mapping_shortfall a max
--     over days), so a 12 h cadence loses no resolution that matters.
--   * Slot: UTC hours 3 and 15 are among the quietest (4,732 and 4,393 busy cron-s/day, 4-day sample; the 0/6/12/18
--     hours it leaves are 6,934-8,818). Minute 42 by other-job seconds overlapping a 4-min window: 216 s vs 389+ for
--     :58 in its old hours. Clear of the :40/:41 anchors, fmv-recalc's :48 cron-job.org hit (the 11-25 reason) and
--     the :00 full floor sweep.
--
-- The job is owned by `cron_heavy`; it is re-`schedule`d under the same name as cron_heavy (pg_cron upserts by
-- jobname + username; jobid 330 kept), exactly as 20261126013912 did. Command unchanged.
--
-- VERIFY: next ticks in cron.job_run_details at 03:42 / 15:42 UTC succeed; rpc_trust_health_precompute.computed_at
-- for both panini metrics advances each run. Job 825's full ticks at 5:00 PM PT stop showing the 39 s median.
--
-- Revert:
--   SET LOCAL ROLE cron_heavy;
--   SELECT cron.schedule('rpc-thp-leg-panini', '58 0,6,12,18 * * *',
--     $c$SELECT public.run_thp_leg_logged('public.rpc_thp_leg_panini()'::regprocedure, 'thp-leg-panini');$c$);
--   RESET ROLE;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-thp-leg-panini', '42 3,15 * * *',
  $c$SELECT public.run_thp_leg_logged('public.rpc_thp_leg_panini()'::regprocedure, 'thp-leg-panini');$c$);
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-thp-leg-panini') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one rpc-thp-leg-panini job';
  END IF;
  IF (SELECT jobid FROM cron.job WHERE jobname = 'rpc-thp-leg-panini') <> 330 THEN
    RAISE EXCEPTION 'rpc-thp-leg-panini is no longer jobid 330';
  END IF;
  IF (SELECT schedule FROM cron.job WHERE jobname = 'rpc-thp-leg-panini') <> '42 3,15 * * *' THEN
    RAISE EXCEPTION 'rpc-thp-leg-panini schedule did not change';
  END IF;
  IF (SELECT username FROM cron.job WHERE jobname = 'rpc-thp-leg-panini') <> 'cron_heavy' THEN
    RAISE EXCEPTION 'rpc-thp-leg-panini no longer runs as cron_heavy';
  END IF;
END $$;
