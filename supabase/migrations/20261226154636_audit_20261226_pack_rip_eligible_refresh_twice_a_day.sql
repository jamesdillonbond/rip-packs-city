-- audit_20261226_pack_rip_eligible_refresh_twice_a_day
--
-- APPLIED 2026-12-26 7:46 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226154636. The "Written" and "When applied" lines below are as queued.
-- Written 2026-12-26 ~3:05 AM PT (Claude Code cloud, evening-audit thread). Tried on a local Postgres with a
-- stand-in cron schema (six cases, listed at the end); not tried on production: it is a schedule change and a
-- data write his "Apply it" of 12-25 11:10 AM did not cover.
-- When applied: name the migration audit_20261226_pack_rip_eligible_refresh_twice_a_day and copy this file to
-- supabase/migrations/<recorded version>_<that name>.sql.
--
-- WHY. pg_cron job 850 `rpc-pack-rip-backfill-eligible-refresh` (`14 */2 * * *`, postgres) rebuilds the two
-- retry lists backfill_pack_rip_metadata reads. Measured 12-26, 1:40 to 3:00 AM PT:
--   * What it costs. pg_stat_statements: 544 calls, 42.0 s average, 115.5 s max, 688,211 blocks a call, 95,823
--     of them read from disk. EXPLAIN (ANALYZE, BUFFERS) of the two halves, run by hand ~2:45 AM PT:
--       All Day half: 290,825 blocks (112,678 from disk) to return 375 rips. A sequential read of pack_rips
--         (103,303 blocks, 807 MB), an index read of 1.19 M unresolved pulls and one of 1.49 M pulls.
--       Other-collections half: about 340,000 blocks run serially (about 100,000 from disk) to return 2,239
--         rips. A second sequential read of pack_rips and an index read of 1.38 M acquisition links.
--     So each run reads the 807 MB pack_rips table twice to keep a list of about 2,600 rips current.
--   * It is itself killed. cron.job_run_details, 16 days: 192 runs, 12 stopped at the 120 s statement limit
--     (5 of them in UTC hour 0, 3 in hour 22, 2 in hour 20, 1 each in hours 4 and 16). A killed run rolls back
--     and writes no pipeline_runs row, so the lane's own table reads all-ok: 34 rows, 0 failed, against 36 cron
--     runs, 2 killed, in the same 72 h. The figures from pipeline_runs below count only runs that finished.
--   * Who pays. Nine frequent jobs used as clocks (median 1 to 12 s each, 11,586 runs in 72 h; "slow" = over
--     four times that job's own median). Started in minute 14 of an EVEN UTC hour, when job 850 starts beside
--     them: 22 of 72 slow (30.6 %), 2.77 times their usual duration on average. Started in minute 14 of an ODD
--     UTC hour, same neighbours, no job 850: 2 of 72 slow (2.8 %), 0.94 times. Minutes 13, 15 and 44 show no
--     even/odd difference. Job 850 is the only job on `14 */2`.
--   * What visitors see. The failed-read log lines added 12-26 2:08 AM PT: 11 reads past their 8 s bound
--     within 25 s at 2:14 AM PT, on MFL market and player pages. Vercel's error groups read at 2:40 AM PT
--     carry first or last stamps at minute 14 of three even UTC hours (4:14 PM and 10:14 AM PT 12-25, 2:14 AM
--     PT 12-26).
--   * It is not the storage stalls of 12-18 to 12-22 (inbox 2026-12-19T0305Z): checkpoint sync times were 0.05
--     to 0.2 s around each of tonight's spells.
--   * Moving it would not help. Other jobs' busy seconds in the 90 s after minute 14 of an odd hour are 121;
--     the calmest of ten minutes sampled read 103 to 108. Minute 14 is not crowded; the job slows whatever
--     starts beside it.
--   * What the two-hour cadence buys: nothing measurable. Over the last 50 h (24 runs) the All Day list held
--     375 to 392 rips and the others list 2,150 to 2,708; a typical run added 5 to 50 rips and removed 0 to 4,
--     and two runs removed 364 and 505. The reader
--     (/api/cron/backfill-pack-rip-metadata, hourly at :53) re-checks every queued rip against the same
--     predicates before it takes one, so a rip that stopped qualifying is never taken however old the list is.
--     The only effect of a refresh is that a rip that STARTED qualifying enters the list, and the reader then
--     takes 75 + 150 an hour, about 30 h for one pass over the others list. Its last five hourly runs wrote
--     0, 0, 0, 0 and 3 newly priced values (extra.value_newly_written). Twelve hours' wait to enter a 30-hour
--     line of retries that almost never succeed costs nothing a collector can see.
--
-- WHAT.
--   1. Job 850 runs twice a day, `34 5,17 * * *` (9:34 PM and 9:34 AM PST). Same jobid, command, role.
--      Hours 5 and 17 UTC are the two quietest cron hours that sit twelve hours apart (other jobs' busy seconds
--      a day in that hour, four-day average: 6,040 and 5,863; the busiest hour is 11,196) and both are ODD.
--      Minute 34 had the fewest other-job seconds in the 90 s after it in those two hours (45 s on average,
--      69 s at worst, eight samples; minute 14 read 92 and 194). Jobs that start beside it: pack-supply
--      counter checks at :34 (about 18 s), fresh-rip pricing and the Top Shot listings sync at :36 (about 20 s
--      each). They will run slower on those two ticks than they do now.
--   2. The lane's watch row follows the new cadence: max_silent_minutes 363 -> 1500 (warn after two missed
--      runs plus an hour), max_minutes_without_success 726 -> 2940 (four runs plus an hour; pipeline_runs
--      keeps about 73 h, so this stays readable). severity stays info. One killed run leaves about 1,442
--      minutes between rows, under the 1,500; two in a row warn.
--   Nothing else needs to change, each read 12-26: check_pipeline_cadence_collapse scores only lanes whose
--   baseline is 24 runs a day or more (p_min_baseline default 24; this lane's is 12); check_pgcron_missed_slots
--   covers jobs that fire once or twice a day, so it STARTS watching this one, and it holds no slot from before
--   a re-schedule against a job; check_zero_yield_lanes keys on rows_found per run. The function bodies and
--   their pin (supabase/tests/backfill_pack_rip_metadata.sql) are untouched.
--
-- WHAT IT DOES NOT FIX. Each run still reads about 630,000 blocks; there are two a day and not twelve. The
-- read itself could be cut several-fold (my estimate: about six) with one covering partial index on pack_rips
-- (id, pack_nft_id, collection_id, metadata_updated_at for unvalued stamped rips, about 130 MB): not built,
-- not measured, and an index build on an 807 MB table that is written all day. Worth doing only if the two
-- remaining runs still show up.
--
-- HOW TO TELL IT WORKED (read these two days after applying):
--   * the clock jobs' slow share in minute 14 of even UTC hours falls from 30.6 % to about 3 %;
--   * the same share in minute 34 of hours 5 and 17 UTC rises (expected: the two runs that remain);
--   * pipeline_runs for pack-rip-backfill-eligible-refresh shows two ok runs a day and no alert names it;
--     read cron.job_run_details for job 850 beside it, because a killed run is absent from pipeline_runs.
-- If minute 14 of even hours stays slow with job 850 gone from it, this finding is wrong: revert.
--
-- REVERT:
--   SELECT cron.alter_job((SELECT jobid FROM cron.job WHERE jobname = 'rpc-pack-rip-backfill-eligible-refresh'),
--                         schedule := '14 */2 * * *');
--   UPDATE public.pipeline_cadence_watchlist SET max_silent_minutes = 363, max_minutes_without_success = 726
--    WHERE pipeline = 'pack-rip-backfill-eligible-refresh';
--
-- anon-exec: n/a (no function is created or replaced)

DO $mig$
DECLARE v_n int; v_id bigint;
BEGIN
  SELECT count(*), max(jobid) INTO v_n, v_id FROM cron.job
   WHERE jobname = 'rpc-pack-rip-backfill-eligible-refresh' AND username = 'postgres'
     AND schedule = '14 */2 * * *'
     AND command = 'SELECT public.refresh_pack_rip_backfill_eligible()' AND active;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'rpc-pack-rip-backfill-eligible-refresh: expected the active two-hourly :14 postgres job, found % match(es)', v_n;
  END IF;

  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist
       WHERE pipeline = 'pack-rip-backfill-eligible-refresh' AND is_active
         AND max_silent_minutes = 363 AND max_minutes_without_success = 726) <> 1 THEN
    RAISE EXCEPTION 'pack-rip-backfill-eligible-refresh: watch row is not the 363 / 726 row read on 12-26; re-read it and re-base';
  END IF;

  PERFORM cron.alter_job(v_id, schedule := '34 5,17 * * *');

  UPDATE public.pipeline_cadence_watchlist
     SET max_silent_minutes = 1500,
         max_minutes_without_success = 2940,
         notes = notes || ' | 2026-12-26: the refresh moved from every 2 h to twice a day (34 5,17 UTC), so the thresholds are two missed runs plus an hour (1500) and four plus an hour (2940). Was 363 / 726.'
   WHERE pipeline = 'pack-rip-backfill-eligible-refresh';

  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-pack-rip-backfill-eligible-refresh') <> 1
     OR (SELECT count(*) FROM cron.job
          WHERE jobname = 'rpc-pack-rip-backfill-eligible-refresh' AND jobid = v_id AND username = 'postgres'
            AND active AND schedule = '34 5,17 * * *'
            AND command = 'SELECT public.refresh_pack_rip_backfill_eligible()') <> 1 THEN
    RAISE EXCEPTION 'rpc-pack-rip-backfill-eligible-refresh: not re-timed in place (same jobid, command, postgres, active)';
  END IF;
  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist
       WHERE pipeline = 'pack-rip-backfill-eligible-refresh' AND is_active AND severity = 'info'
         AND max_silent_minutes = 1500 AND max_minutes_without_success = 2940) <> 1 THEN
    RAISE EXCEPTION 'pack-rip-backfill-eligible-refresh: watch row not updated as written';
  END IF;
END $mig$;

-- Tried locally 12-26 3:01 AM PT (Postgres 16, a stand-in cron.job and cron.alter_job, the watch table with
-- its live columns; production runs pg_cron 1.6.4, whose alter_job takes `schedule`, as 20261130214907 used):
--   1. the live shape                         -> applies; same jobid and command, new schedule, 1500 / 2940,
--                                                severity info; the other job and the other watch row unchanged
--   2. applied a second time                  -> refused ("expected the active two-hourly :14 postgres job")
--   3. the job already on another schedule    -> refused, nothing changed
--   4. the job inactive                       -> refused, nothing changed
--   5. the watch row on other thresholds      -> refused, job schedule unchanged (one transaction)
--   6. REVERT after case 1                    -> back to `14 */2 * * *`, 363 / 726
