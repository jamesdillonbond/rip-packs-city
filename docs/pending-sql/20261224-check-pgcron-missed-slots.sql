-- ⛔ NOT APPLIED. Queued 2026-12-24 1:15 AM PT by the evening full-audit pass (Claude Code cloud).
--
-- `apply_migration` held this for the operator's confirmation at 1:06 AM PT and nobody was there to answer, so it
-- never reached Postgres (read 1:11 AM: none of the four functions or two tables exist, and no migration of this
-- name is recorded). An unattended session cannot answer that prompt. Nothing below is live, and the Sentinel has
-- no arm for it yet: the arm is in the patch beside this file and was left out of the tree, because wired without
-- the function it would report a query error every hour.
--
-- It touches no existing object: two new tables, four new functions, their revokes and grants.
--
-- TO SHIP IT (an attended session, about 30 minutes):
--   1. `apply_migration`, name `audit_20261224_check_pgcron_missed_slots`, with the text below from the line that BEGINS
--      "-- 2026-12-24 — Sentinel:" down, unchanged. Not during a build, and not in the minute around :04 (the
--      Sentinel's own sweep). Do NOT call check_pgcron_missed_slots() by hand afterwards: the Sentinel's first
--      sweep should be the first sweep (it reports `reseeded: true` and judges nothing before that moment).
--   2. Read back: the four functions exist, `has_function_privilege('anon', …, 'EXECUTE')` is false for each and
--      true for service_role on check_pgcron_missed_slots(); `check_secdef_anon_execute_violations()` returns `[]`.
--   3. Move this file (from that same line down) to `supabase/migrations/<recorded version>_audit_20261224_check_pgcron_missed_slots.sql`
--      and check `md5(statements[1])` from supabase_migrations.schema_migrations against the file without its
--      trailing newline.
--   4. Move `20261224-check-pgcron-missed-slots.pin.sql` to `supabase/tests/check_pgcron_missed_slots.sql`, change
--      its "VERBATIM from" line to the migration's real path, and register four entries in `PINS` in
--      `__tests__/db-invariants-drift-guard.test.ts` (fn: cron_field_matches, pgcron_latest_due_slots,
--      pgcron_missed_slots_step, check_pgcron_missed_slots; same test file and migration for all four).
--   5. `git apply docs/pending-sql/20261224-check-pgcron-missed-slots.sentinel-arm.patch` (the route arm, the
--      summariser `lib/sentinel/cron-missed-slot.ts`, and `__tests__/sentinel-cron-missed-slot-arm.test.ts`, 23
--      tests). Run `npm run preflight`, write the ledger entry, push the ledger first and the code as the tip.
--   6. After the deploy, read the next :04 sweep in `pipeline_runs` (pipeline `sentinel`): `checks_run` goes
--      35 -> 36 and "pg_cron Missed Slot" reads ok, "Watching started this sweep". A daily job is first judged
--      after its next slot. Then read `sentinel_probe_cost()` for check_pgcron_missed_slots: local cost was about
--      160 ms a sweep with 400 jobs; if production reads past a few thousand buffers a call, look at the
--      overlap re-read (500 runids) first.
--
-- WHAT WAS PROVEN WITHOUT PRODUCTION
--   The pin beside this file passes on a scratch Postgres 16 and fails on each of eighteen planted defects (no
--   one-minute tolerance, no grace, no first-seen floor, Sunday-as-7 dropped, day-of-month AND day-of-week always,
--   slow threshold off, a schedule change keeping its clock, a switched-off job kept, a cursor that never
--   advances, no overlap re-read, a long gap not re-seeded, a log reset not noticed, a re-seed keeping the clocks,
--   only succeeded rows counted, inactive jobs read, unreadable names dropped, anon able to execute, a backwards
--   range read as a match), plus one more: slots worked out before the jobs are recorded.
--   The summariser's 23 tests fail on each of nine planted defects.
--
-- WHAT WAS READ IN PRODUCTION (read-only, 12:40-1:06 AM PT 12-24)
--   411 pg_cron jobs, 397 active (315 scheduled by postgres, 96 by cron_heavy; postgres has BYPASSRLS and reads
--   both); cron.timezone GMT; one schedule the reader cannot parse (`rpc-golazos-chain-opens-lane`, `20 seconds`);
--   121 jobs fire at most twice on a day they fire. A replay of an earlier, stateless version against history
--   named 1 job now (`maint-vacuum-sales-2027-partition`, job 1071, which has no run row at all yet: its first slot
--   is 2:57 AM PT 12-24) and 8 jobs for 12-16/17, every one created or re-scheduled after that slot. No real
--   missed slot was found in 30 days. That is why this version records when it first saw each schedule.

-- 2026-12-24 — Sentinel: name a slow scheduled job whose slot passed with NO run row.
--
-- WHAT WAS UNCOVERED
--   `pg_cron Job Failing Every Run` reads cron.job_run_details for jobs whose latest
--   run FAILED. A slot that pg_cron never dispatched writes no row at all, so that
--   arm has nothing to read; the job's own pipeline_runs row is not written either,
--   and Pipeline Silence only watches pipelines that log. A daily job that simply
--   did not fire was visible to nothing.
--
-- WHAT THIS ADDS
--   check_pgcron_missed_slots(), called once per Sentinel sweep (hourly). For every
--   ACTIVE job that fires at most twice on a day it fires (once or twice a day,
--   weekly), it works out the latest slot that has come due (20 minutes of grace)
--   and names the job when its newest run row is older than that slot.
--
--   It keeps two small tables:
--     pgcron_schedule_seen   per job: when it was first seen under its current
--                            schedule, and the start of its newest run row. A slot
--                            older than the first sighting is never held against a
--                            job, so a new or re-scheduled job is not reported for
--                            slots it never had. (A replay of today's schedules
--                            against history on 2026-12-24 named 8 jobs for
--                            12-16/17; every one had been created or re-scheduled
--                            after that slot.)
--     pgcron_run_log_cursor  the highest runid read so far.
--
-- WHY IT READS THE RUN LOG BY CURSOR
--   cron.job_run_details has one index, on runid (1,197,381 rows, 47,433 pages on
--   2026-12-24). Measured there: a filter on start_time walks the table; the last 7
--   days by runid still touched 36,205 buffers for 610 wanted rows, because the
--   rows are updated in place and scattered. An hour of new rows is about 1,800,
--   read through the primary key. The first version of this check re-read 8 days
--   every sweep and took 3.6 s cold in a read-only replay; it was not shipped.
--
-- WHAT IT DOES NOT READ, AND SAYS SO
--   A schedule it cannot parse (the `N seconds` form, `$`, names) is counted and
--   NAMED in the payload, never dropped. The first sweep, a gap of more than
--   100,000 unread runs, and a run log that restarted below the cursor all restart
--   every clock and report `reseeded: true`: nothing from a stretch that was not
--   read is reported as missed.
--
-- PROOF
--   supabase/tests/check_pgcron_missed_slots.sql (a timeline of sweeps over
--   stand-in cron tables). Eighteen planted defects each fail it. Local cost with
--   400 jobs and 300,000 run rows: about 160 ms a sweep.
--
-- ACCESS
--   Four new functions, each revoked FROM PUBLIC, anon, authenticated in one
--   statement and granted to service_role. Two new tables with RLS on and no grants
--   to anon or authenticated.
--
-- REVERT
--   DROP FUNCTION public.check_pgcron_missed_slots();
--   DROP FUNCTION public.pgcron_missed_slots_step(timestamp with time zone, interval, interval, integer, integer);
--   DROP FUNCTION public.pgcron_latest_due_slots(timestamp with time zone, interval, interval, integer);
--   DROP FUNCTION public.cron_field_matches(text, integer, integer, integer);
--   DROP TABLE public.pgcron_run_log_cursor;
--   DROP TABLE public.pgcron_schedule_seen;
--   (the Sentinel arm then reports a query error, a warning, until its code is reverted too)

CREATE TABLE IF NOT EXISTS public.pgcron_schedule_seen (
  jobid       bigint PRIMARY KEY,
  schedule    text NOT NULL,
  seen_since  timestamptz NOT NULL,
  last_run_at timestamptz
);
ALTER TABLE public.pgcron_schedule_seen ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pgcron_schedule_seen FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.pgcron_schedule_seen IS
  'One row per ACTIVE pg_cron job, kept by check_pgcron_missed_slots(): when the job was first seen under its current schedule (a slot older than that is never held against it) and the start of its newest run row. Written only by that function.';

CREATE TABLE IF NOT EXISTS public.pgcron_run_log_cursor (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_runid bigint NOT NULL,
  read_at    timestamptz NOT NULL
);
ALTER TABLE public.pgcron_run_log_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pgcron_run_log_cursor FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.pgcron_run_log_cursor IS
  'One row: the highest cron.job_run_details.runid check_pgcron_missed_slots() has read, and when. Each call reads only the rows after it.';

CREATE OR REPLACE FUNCTION public.cron_field_matches(p_field text, p_value integer, p_lo integer, p_hi integer)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_item text;
  v_m    text[];
  v_from integer;
  v_to   integer;
  v_step integer;
  v_hit  boolean := false;
BEGIN
  -- One field of a five-field cron expression against one value. NULL = "this
  -- field was not read" (a name, `$`, a step on a bare number, a value out of
  -- range), which the caller must report rather than treat as "does not match".
  IF p_field IS NULL OR p_field = '' OR p_value IS NULL THEN RETURN NULL; END IF;
  FOREACH v_item IN ARRAY string_to_array(p_field, ',') LOOP
    v_m := regexp_match(v_item, '^(\*|\d{1,2})(?:-(\d{1,2}))?(?:/(\d{1,2}))?$');
    IF v_m IS NULL THEN RETURN NULL; END IF;
    IF v_m[1] = '*' THEN
      IF v_m[2] IS NOT NULL THEN RETURN NULL; END IF;
      v_from := p_lo; v_to := p_hi;
    ELSE
      IF v_m[2] IS NULL AND v_m[3] IS NOT NULL THEN RETURN NULL; END IF;
      v_from := v_m[1]::integer;
      v_to := coalesce(v_m[2]::integer, v_from);
    END IF;
    v_step := coalesce(v_m[3]::integer, 1);
    IF v_step < 1 OR v_from < p_lo OR v_to > p_hi OR v_from > v_to THEN RETURN NULL; END IF;
    IF p_value BETWEEN v_from AND v_to AND (p_value - v_from) % v_step = 0 THEN v_hit := true; END IF;
  END LOOP;
  RETURN v_hit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.pgcron_latest_due_slots(p_now timestamp with time zone, p_window interval, p_grace interval, p_max_per_day integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_tz   text := coalesce(nullif(current_setting('cron.timezone', true), ''), 'GMT');
  v_from timestamptz := p_now - p_window;
  v_out  jsonb;
BEGIN
  -- For every ACTIVE pg_cron job that fires at most p_max_per_day times on a day it
  -- fires at all (once or twice a day, weekly): its LATEST slot that has come due
  -- (older than the grace period, inside the window, and not older than the job's
  -- first sighting under its current schedule). Reads cron.job and
  -- pgcron_schedule_seen only; the run log is the caller's business.
  WITH j AS (
    SELECT c.jobid, c.jobname, c.schedule, s.seen_since,
           regexp_split_to_array(btrim(c.schedule), '\s+') AS f
      FROM cron.job c
      LEFT JOIN public.pgcron_schedule_seen s ON s.jobid = c.jobid AND s.schedule = c.schedule
     WHERE c.active
  ),
  shaped AS (
    SELECT j.*,
           coalesce(array_length(j.f, 1) = 5
                    AND public.cron_field_matches(j.f[1], 0, 0, 59) IS NOT NULL
                    AND public.cron_field_matches(j.f[2], 0, 0, 23) IS NOT NULL
                    AND public.cron_field_matches(j.f[3], 1, 1, 31) IS NOT NULL
                    AND public.cron_field_matches(j.f[4], 1, 1, 12) IS NOT NULL
                    AND public.cron_field_matches(j.f[5], 0, 0, 7) IS NOT NULL, false) AS readable
      FROM j
  ),
  hod AS (
    SELECT s.jobid, array_agg(hh ORDER BY hh) AS hours
      FROM shaped s CROSS JOIN generate_series(0, 23) AS hh
     WHERE s.readable AND public.cron_field_matches(s.f[2], hh, 0, 23)
     GROUP BY s.jobid
  ),
  moh AS (
    SELECT s.jobid, array_agg(mi ORDER BY mi) AS mins
      FROM shaped s JOIN hod h USING (jobid) CROSS JOIN generate_series(0, 59) AS mi
     WHERE cardinality(h.hours) <= p_max_per_day AND public.cron_field_matches(s.f[1], mi, 0, 59)
     GROUP BY s.jobid
  ),
  slow AS (
    SELECT s.jobid, s.jobname, s.schedule, s.seen_since, s.f, h.hours, m.mins
      FROM shaped s JOIN hod h USING (jobid) JOIN moh m USING (jobid)
     WHERE cardinality(h.hours) * cardinality(m.mins) <= p_max_per_day
  ),
  days AS (
    SELECT d::date AS ld
      FROM generate_series(date_trunc('day', v_from AT TIME ZONE v_tz),
                           date_trunc('day', p_now AT TIME ZONE v_tz), interval '1 day') AS d
  ),
  slots AS (
    SELECT w.jobid, ((d.ld + make_interval(hours => hh, mins => mi)) AT TIME ZONE v_tz) AS slot
      FROM slow w CROSS JOIN days d CROSS JOIN unnest(w.hours) AS hh CROSS JOIN unnest(w.mins) AS mi
     WHERE public.cron_field_matches(w.f[4], extract(month FROM d.ld)::integer, 1, 12)
       -- Vixie cron: day-of-month and day-of-week must BOTH match when either is
       -- `*`-led, and EITHER one when both are restricted. 7 is Sunday, as 0 is.
       AND CASE WHEN left(w.f[3], 1) = '*' OR left(w.f[5], 1) = '*'
                THEN public.cron_field_matches(w.f[3], extract(day FROM d.ld)::integer, 1, 31)
                     AND (public.cron_field_matches(w.f[5], extract(dow FROM d.ld)::integer, 0, 7)
                          OR (extract(dow FROM d.ld)::integer = 0 AND public.cron_field_matches(w.f[5], 7, 0, 7)))
                ELSE public.cron_field_matches(w.f[3], extract(day FROM d.ld)::integer, 1, 31)
                     OR public.cron_field_matches(w.f[5], extract(dow FROM d.ld)::integer, 0, 7)
                     OR (extract(dow FROM d.ld)::integer = 0 AND public.cron_field_matches(w.f[5], 7, 0, 7))
           END
  ),
  due AS (
    SELECT DISTINCT ON (q.jobid) q.jobid, w.jobname, w.schedule, q.slot
      FROM slots q JOIN slow w USING (jobid)
     WHERE q.slot > v_from AND q.slot <= p_now - p_grace AND q.slot >= w.seen_since
     ORDER BY q.jobid, q.slot DESC
  )
  SELECT jsonb_build_object(
           'as_of', p_now,
           'window_hours', round((extract(epoch FROM p_window) / 3600)::numeric, 1),
           'active_jobs', (SELECT count(*) FROM shaped),
           'unreadable', (SELECT count(*) FROM shaped WHERE NOT readable),
           'unreadable_names', (SELECT coalesce(jsonb_agg(t.jobname ORDER BY t.jobname), '[]'::jsonb)
                                  FROM (SELECT jobname FROM shaped WHERE NOT readable ORDER BY jobname LIMIT 10) t),
           'watched_jobs', (SELECT count(*) FROM slow),
           'unseen', (SELECT count(*) FROM slow WHERE seen_since IS NULL),
           'due', (SELECT count(*) FROM due),
           'due_slots', (SELECT coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) FROM due d))
    INTO v_out;
  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.pgcron_missed_slots_step(p_now timestamp with time zone, p_window interval, p_grace interval, p_max_per_day integer, p_max_catchup integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cur     bigint;
  v_read_at timestamptz;
  v_max     bigint;
  v_read    bigint := 0;
  v_reseed  boolean := false;
  v_due     jsonb;
  v_nmiss   bigint;
  v_missed  jsonb;
BEGIN
  -- One sweep. A scheduled job whose slot passed with NO run row is the case no
  -- other check sees: pg_cron wrote no failure, so "latest run failed" has nothing
  -- to read, and the job's own log row was never written either.

  -- 1. Every active job, first seen now unless already known under this schedule.
  --    A schedule change restarts the clock. A job switched off or dropped leaves
  --    the table, so switching it back on restarts the clock too.
  INSERT INTO public.pgcron_schedule_seen AS s (jobid, schedule, seen_since)
  SELECT c.jobid, c.schedule, p_now FROM cron.job c WHERE c.active
  ON CONFLICT (jobid) DO UPDATE
     SET schedule = EXCLUDED.schedule, seen_since = EXCLUDED.seen_since
   WHERE s.schedule IS DISTINCT FROM EXCLUDED.schedule;
  DELETE FROM public.pgcron_schedule_seen s
   WHERE NOT EXISTS (SELECT 1 FROM cron.job c WHERE c.jobid = s.jobid AND c.active);

  -- 2. The run log, from where the last sweep stopped. cron.job_run_details has ONE
  --    index, on runid; a read by start_time walks the whole table (47,433 pages on
  --    2026-12-24) and a week of it by runid still touches 36,000, because its rows
  --    are updated in place and scattered. The rows added since the last sweep are
  --    a couple of thousand, read through the primary key.
  SELECT c.last_runid, c.read_at INTO v_cur, v_read_at FROM public.pgcron_run_log_cursor c;
  SELECT max(r.runid) INTO v_max FROM cron.job_run_details r;
  v_max := coalesce(v_max, 0);
  IF v_cur IS NULL OR v_max - v_cur > p_max_catchup OR v_max < v_cur THEN
    -- No cursor yet, or the gap is too long to read in one sweep (the sweep did not
    -- run for days), or the log was reset. Start over: nothing before now is held
    -- against any job, and the payload says so.
    v_reseed := true;
    UPDATE public.pgcron_schedule_seen SET seen_since = p_now WHERE seen_since < p_now;
  ELSE
    SELECT count(*) INTO v_read FROM cron.job_run_details r WHERE r.runid > v_cur AND r.runid <= v_max;
    -- 500 runids of overlap: a row that committed late under a lower id is still read.
    UPDATE public.pgcron_schedule_seen s
       SET last_run_at = greatest(s.last_run_at, n.newest)
      FROM (SELECT r.jobid, max(coalesce(r.start_time, p_now)) AS newest
              FROM cron.job_run_details r
             WHERE r.runid > v_cur - 500 AND r.runid <= v_max
             GROUP BY r.jobid) n
     WHERE n.jobid = s.jobid AND (s.last_run_at IS NULL OR n.newest > s.last_run_at);
  END IF;
  INSERT INTO public.pgcron_run_log_cursor AS c (id, last_runid, read_at) VALUES (true, v_max, p_now)
  ON CONFLICT (id) DO UPDATE SET last_runid = EXCLUDED.last_runid, read_at = EXCLUDED.read_at;

  -- 3. Each watched job's latest due slot against its newest run. A run stamped up
  --    to a minute before the slot is that slot's run.
  v_due := public.pgcron_latest_due_slots(p_now, p_window, p_grace, p_max_per_day);
  WITH d AS (
    SELECT x.jobid, x.jobname, x.schedule, x.slot
      FROM jsonb_to_recordset(v_due->'due_slots') AS x(jobid bigint, jobname text, schedule text, slot timestamptz)
  ),
  missed AS (
    SELECT d.jobname, d.schedule, d.slot, s.last_run_at
      FROM d JOIN public.pgcron_schedule_seen s USING (jobid)
     WHERE s.last_run_at IS NULL OR s.last_run_at < d.slot - interval '1 minute'
  )
  SELECT (SELECT count(*) FROM missed),
         (SELECT coalesce(jsonb_agg(jsonb_build_object('jobname', t.jobname, 'schedule', t.schedule, 'slot', t.slot, 'last_run_at', t.last_run_at)
                                    ORDER BY t.slot DESC, t.jobname), '[]'::jsonb)
            FROM (SELECT * FROM missed ORDER BY slot DESC, jobname LIMIT 20) t)
    INTO v_nmiss, v_missed;

  RETURN (v_due - 'due_slots') || jsonb_build_object(
           'missed_count', v_nmiss,
           'missed', v_missed,
           'runs_read', v_read,
           'reseeded', v_reseed,
           'minutes_since_last_read', CASE WHEN v_read_at IS NULL THEN NULL
                                           ELSE round((extract(epoch FROM p_now - v_read_at) / 60)::numeric, 1) END);
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_pgcron_missed_slots()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  -- 8 days back so a weekly job's latest slot is always inside; 20 minutes of grace;
  -- jobs that fire at most twice on a day they fire; re-seed past 100,000 unread runs
  -- (about two days of this estate's log).
  SELECT public.pgcron_missed_slots_step(clock_timestamp(), interval '8 days', interval '20 minutes', 2, 100000);
$function$;

REVOKE EXECUTE ON FUNCTION public.cron_field_matches(text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pgcron_latest_due_slots(timestamp with time zone, interval, interval, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.pgcron_missed_slots_step(timestamp with time zone, interval, interval, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_pgcron_missed_slots() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cron_field_matches(text, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.pgcron_latest_due_slots(timestamp with time zone, interval, interval, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.pgcron_missed_slots_step(timestamp with time zone, interval, interval, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_pgcron_missed_slots() TO service_role;
