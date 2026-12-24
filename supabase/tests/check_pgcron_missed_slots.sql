-- DB invariant: public.check_pgcron_missed_slots() and the three functions under it — the Sentinel's
-- "pg_cron Missed Slot" arm. Claims:
--   1. a once-or-twice-a-day or weekly job whose latest due slot has no run row at or after it is named,
--      with its slot and its newest run; a FAILED run is a row and is not this check's finding;
--   2. a slot inside the 20-minute grace period, a slot older than the job's first sighting under its
--      current schedule, a run up to a minute early, and a late run are all NOT missed;
--   3. day-of-week 7 is Sunday; a day-of-month beside a day-of-week fires on either; a schedule the
--      reader cannot parse is counted and NAMED, never dropped, and never read as "does not match";
--   4. each sweep reads only the run rows added since the last one (plus 500 ids of overlap), and says
--      how many; a row filed under an id below the cursor is still found;
--   5. the first sweep, a gap longer than one sweep may read, and a run log that restarted below the
--      cursor restart every clock and say `reseeded`; nothing from an unread stretch is reported;
--   6. a schedule change, a job switched off and back on, and a new job each start a fresh clock;
--   7. the slots are worked out AFTER this sweep's own writes (no watched job is ever "unseen");
--   8. anon and authenticated can execute none of the four and reach neither state table.
--
-- The DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261224182523_audit_20261224_check_pgcron_missed_slots.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Run it:  psql -v ON_ERROR_STOP=1 -q "$DATABASE_URL" -f supabase/tests/_helpers.sql -f <this file>

BEGIN;

-- Vanilla postgres has no `anon` / `authenticated` / `service_role` roles, and the DDL below
-- revokes from and grants to them: they are created here when absent and rolled back with
-- everything else. (Found 2026-12-24: without this the file passed only on a database where
-- an earlier run had left the roles behind.)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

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

-- ── stand-ins for pg_cron's two tables (the extension is not installed here) ──
CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE cron.job (jobid bigint PRIMARY KEY, schedule text NOT NULL, command text NOT NULL DEFAULT 'select 1', jobname text, active boolean NOT NULL DEFAULT true);
CREATE TABLE cron.job_run_details (runid bigserial PRIMARY KEY, jobid bigint, status text, return_message text, start_time timestamptz, end_time timestamptz);

-- Sat 12-19, Sun 12-20, Mon 12-21, ... Thu 12-24 (2026), all UTC.
INSERT INTO cron.job (jobid, schedule, jobname, active) VALUES
  (1,  '27 20 * * *',   'daily-ran',            true),
  (2,  '10 9 * * *',    'daily-no-row',         true),
  (3,  '0 6 * * 1',     'weekly-no-row',        true),
  (4,  '5 * * * *',     'hourly',               true),
  (5,  '20 seconds',    'interval-form',        true),
  (6,  '10 9 * * *',    'switched-off',         false),
  (7,  '0 11 * * *',    'daily-inside-grace',   true),
  (8,  '15 3,15 * * *', 'twice-daily-ran-late', true),
  (9,  '30 7 * * *',    'daily-failed-row',     true),
  (10, '0 6 * * 7',     'weekly-sunday-as-7',   true),
  (11, '45 1 * * *',    'daily-rescheduled',    true),
  (12, '*/5 3 * * *',   'twelve-in-one-hour',   true),
  (13, '0 0 $ * *',     'last-day-of-month',    true),
  (14, '50 23 * * *',   'daily-early-stamp',    true),
  (16, '0 5 1 * 1',     'first-or-monday',      true),
  (17, '0 4 23 * *',    'monthly-on-the-23rd',  true);

-- Run rows go in through this, in start_time order, as pg_cron writes them.
CREATE FUNCTION pg_temp.runs(VARIADIC p text[]) RETURNS void LANGUAGE sql AS $$
  INSERT INTO cron.job_run_details (jobid, status, start_time)
  SELECT split_part(x, '|', 1)::bigint, coalesce(nullif(split_part(x, '|', 3), ''), 'succeeded'), split_part(x, '|', 2)::timestamptz
    FROM unnest(p) AS x ORDER BY split_part(x, '|', 2)::timestamptz;
$$;
-- A sweep at a stated instant (the production wrapper passes clock_timestamp()).
CREATE FUNCTION pg_temp.sweep(p_now timestamptz, p_max_catchup integer DEFAULT 100000) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.pgcron_missed_slots_step(p_now, interval '8 days', interval '20 minutes', 2, p_max_catchup);
$$;
CREATE FUNCTION pg_temp.missed_names(j jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(m->>'jobname', ',' ORDER BY m->>'jobname'), '') FROM jsonb_array_elements(j->'missed') m;
$$;

-- History from before the first sweep: 50 runs of the hourly job.
INSERT INTO cron.job_run_details (jobid, status, start_time)
SELECT 4, 'succeeded', '2026-12-19 11:05:00+00'::timestamptz - make_interval(hours => g) FROM generate_series(49, 0, -1) g;

-- ── sweep 0, Sat 12-19 12:00: the first one. It records, it does not judge. ───
CREATE TEMP TABLE _s0 AS SELECT pg_temp.sweep('2026-12-19 12:00:00+00') AS j;
SELECT _assert_eq((SELECT j->>'reseeded' FROM _s0), 'true', 'the first sweep says it started from nothing');
SELECT _assert_eq((SELECT j->>'active_jobs' FROM _s0), '15', 'fifteen active jobs are read (the switched-off one is not)');
SELECT _assert_eq((SELECT j->>'unreadable' FROM _s0), '2', 'two schedules are not read: the interval form and `$`');
SELECT _assert_eq((SELECT j->'unreadable_names' FROM _s0)::text, '["interval-form", "last-day-of-month"]', 'and both are NAMED, not dropped');
-- watched = fires at most twice on a day it fires: 1,2,3,7,8,9,10,11,14,16,17. Not the hourly one, not twelve-in-one-hour.
SELECT _assert_eq((SELECT j->>'watched_jobs' FROM _s0), '11', 'eleven once-or-twice-a-day jobs are watched');
SELECT _assert_eq((SELECT j->>'unseen' FROM _s0), '0', 'every watched job was recorded BEFORE the slots were worked out (the read sees this sweep''s own writes)');
SELECT _assert_eq((SELECT j->>'due' FROM _s0), '0', 'no slot from before the first sighting is due');
SELECT _assert_eq((SELECT j->>'missed_count' FROM _s0), '0', 'so the first sweep reports nothing missed');
SELECT _assert_eq((SELECT count(*)::text FROM public.pgcron_schedule_seen), '15', 'every active job has a row');
SELECT _assert_eq((SELECT last_runid::text FROM public.pgcron_run_log_cursor), '50', 'and the cursor sits at the end of the log');

-- ── sweep 1, Mon 12-21 12:00 ─────────────────────────────────────────────────
SELECT pg_temp.runs(
  '8|2026-12-19 15:15:00+00', '1|2026-12-19 20:27:00+00', '14|2026-12-19 23:49:59.7+00',
  '11|2026-12-20 01:45:00+00', '8|2026-12-20 03:15:00+00', '10|2026-12-20 06:00:01+00', '9|2026-12-20 07:30:00+00',
  '2|2026-12-20 09:10:00+00', '7|2026-12-20 11:00:00+00', '8|2026-12-20 15:15:00+00', '1|2026-12-20 20:27:00+00',
  '14|2026-12-20 23:50:00+00', '11|2026-12-21 01:45:00+00', '8|2026-12-21 03:15:00+00', '16|2026-12-21 05:00:00+00',
  '9|2026-12-21 07:30:00+00', '2|2026-12-21 09:10:00+00', '7|2026-12-21 11:00:00+00', '4|2026-12-21 11:05:00+00');
CREATE TEMP TABLE _s1 AS SELECT pg_temp.sweep('2026-12-21 12:00:00+00') AS j;
SELECT _assert_eq((SELECT j->>'runs_read' FROM _s1), '19', 'the sweep read the 19 rows added since the last one, and only those');
SELECT _assert_eq((SELECT j->>'minutes_since_last_read' FROM _s1), '2880.0', 'and says how long ago the last one was');
SELECT _assert_eq((SELECT j->>'reseeded' FROM _s1), 'false', 'it did not start over');
SELECT _assert_eq((SELECT pg_temp.missed_names(j) FROM _s1), 'weekly-no-row', 'Monday 06:00 came and went with no run row: the weekly job is named');
SELECT _assert_eq((SELECT (m->>'slot')::timestamptz::text FROM _s1, jsonb_array_elements(j->'missed') m), '2026-12-21 06:00:00+00', 'with its slot');
-- Three schedule shapes are only proven read if their slot is the right one.
SELECT _assert_eq(
  (SELECT string_agg((d->>'jobname') || '@' || to_char((d->>'slot')::timestamptz AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), ' ' ORDER BY d->>'jobname')
     FROM jsonb_array_elements(public.pgcron_latest_due_slots('2026-12-24 12:00:00+00', interval '8 days', interval '20 minutes', 2)->'due_slots') d
    WHERE d->>'jobname' IN ('weekly-sunday-as-7', 'first-or-monday', 'monthly-on-the-23rd')),
  'first-or-monday@12-21 05:00 monthly-on-the-23rd@12-23 04:00 weekly-sunday-as-7@12-20 06:00',
  'day-of-week 7 is Sunday; a day-of-month beside a day-of-week fires on EITHER; a bare day-of-month fires on that day');

-- ── sweep 2, Wed 12-23 12:00 ─────────────────────────────────────────────────
SELECT pg_temp.runs(
  '8|2026-12-21 15:15:00+00', '1|2026-12-21 20:27:00+00', '14|2026-12-21 23:50:00+00', '11|2026-12-22 01:45:00+00',
  '8|2026-12-22 03:15:00+00', '9|2026-12-22 07:30:00+00', '2|2026-12-22 09:10:00+00', '7|2026-12-22 11:00:00+00',
  '8|2026-12-22 15:15:00+00', '1|2026-12-22 20:27:00+00', '14|2026-12-22 23:50:00+00', '11|2026-12-23 01:45:00+00',
  '8|2026-12-23 03:15:00+00', '17|2026-12-23 04:00:00+00', '9|2026-12-23 07:30:00+00', '2|2026-12-23 09:10:00+00',
  '7|2026-12-23 11:00:00+00');
CREATE TEMP TABLE _s2 AS SELECT pg_temp.sweep('2026-12-23 12:00:00+00') AS j;
SELECT _assert_eq((SELECT pg_temp.missed_names(j) FROM _s2), 'weekly-no-row', 'two days on, the weekly job is still the only one, and still named');

-- ── sweep 3, Thu 12-24 11:10 ─────────────────────────────────────────────────
-- Since sweep 2: the 20:27 job ran (stamped 0.4 s late), the 23:50 job ran stamped
-- 0.3 s EARLY, the twice-daily job ran its 03:15 slot at 05:40, the 07:30 job
-- FAILED, the 09:10 job has no row today, and the 01:45 job was moved to 02:45
-- after it ran.
SELECT pg_temp.runs(
  '8|2026-12-23 15:15:00+00', '1|2026-12-23 20:27:00.4+00', '14|2026-12-23 23:49:59.7+00', '11|2026-12-24 01:45:00+00',
  '8|2026-12-24 05:40:00+00', '9|2026-12-24 07:30:00+00|failed', '4|2026-12-24 11:05:00+00');
UPDATE cron.job SET schedule = '45 2 * * *' WHERE jobid = 11;
CREATE TEMP TABLE _s3 AS SELECT pg_temp.sweep('2026-12-24 11:10:00+00') AS j;
SELECT _assert_eq((SELECT pg_temp.missed_names(j) FROM _s3), 'daily-no-row,weekly-no-row',
  'at 11:10 the 09:10 job is named; the 11:00 job is not, its slot is ten minutes old and inside the grace period');
SELECT _assert((SELECT seen_since = '2026-12-24 11:10:00+00'::timestamptz AND schedule = '45 2 * * *' FROM public.pgcron_schedule_seen WHERE jobid = 11),
  'a schedule change restarts that job''s clock');
SELECT _assert((SELECT seen_since = '2026-12-19 12:00:00+00'::timestamptz FROM public.pgcron_schedule_seen WHERE jobid = 1), 'an unchanged job keeps its first sighting');

-- ── sweep 4, Thu 12-24 12:00 ─────────────────────────────────────────────────
CREATE TEMP TABLE _s4 AS SELECT pg_temp.sweep('2026-12-24 12:00:00+00') AS j;
SELECT _assert_eq((SELECT j->>'due' FROM _s4), '10', 'ten watched jobs have a due slot; the re-scheduled one has none yet (02:45 today was before its new clock)');
SELECT _assert_eq((SELECT j->>'missed_count' FROM _s4), '3', 'three slots have no run row');
SELECT _assert_eq((SELECT pg_temp.missed_names(j) FROM _s4), 'daily-inside-grace,daily-no-row,weekly-no-row',
  'a daily job with no row today, a weekly job with no row this week, and the 11:00 job now that its slot is an hour old');
-- Not missed, each for its own reason (all four are in the ten due):
--   daily-failed-row      a FAILED run is a row; that job belongs to the latest-run-failed class
--   twice-daily-ran-late  a run 2 h 25 min late is a run
--   daily-early-stamp     a run stamped 0.3 s before its minute is that minute's run
--   daily-rescheduled     its 02:45 slot today predates its new schedule's first sighting
SELECT _assert_eq((SELECT j->>'runs_read' FROM _s4), '0', 'nothing was added in the last 50 minutes, and the sweep says it read nothing');
SELECT _assert_eq((SELECT j->>'minutes_since_last_read' FROM _s4), '50.0', '50 minutes after the last one');
SELECT _assert_eq((SELECT (m->>'last_run_at')::timestamptz::text FROM _s4, jsonb_array_elements(j->'missed') m WHERE m->>'jobname' = 'daily-no-row'),
  '2026-12-23 09:10:00+00', 'the finding carries the job''s newest run, so yesterday''s run is visibly not today''s');
SELECT _assert((SELECT (m->'last_run_at') = 'null'::jsonb FROM _s4, jsonb_array_elements(j->'missed') m WHERE m->>'jobname' = 'weekly-no-row'),
  'and null when the job has never been seen to run');

-- A run row for the slot clears it.
SELECT pg_temp.runs('2|2026-12-24 12:00:30+00');
SELECT _assert_eq(pg_temp.missed_names(pg_temp.sweep('2026-12-24 12:01:00+00')), 'daily-inside-grace,weekly-no-row', 'a late run for the 09:10 slot clears it');

-- A row that lands under an OLDER runid than the cursor (committed late) is still
-- read: the sweep re-reads the last 500 ids. Free an id 20 below the cursor and file
-- the 11:00 job's run there.
DELETE FROM cron.job_run_details WHERE runid = (SELECT last_runid - 20 FROM public.pgcron_run_log_cursor);
INSERT INTO cron.job_run_details (runid, jobid, status, start_time)
SELECT last_runid - 20, 7, 'succeeded', '2026-12-24 11:00:00+00' FROM public.pgcron_run_log_cursor;
SELECT _assert_eq(pg_temp.missed_names(pg_temp.sweep('2026-12-24 12:02:00+00')), 'weekly-no-row', 'a run filed under an id below the cursor is found');

-- ── the state it keeps ───────────────────────────────────────────────────────
UPDATE cron.job SET active = false WHERE jobid = 3;
INSERT INTO cron.job (jobid, schedule, jobname) VALUES (15, '1 1 * * *', 'brand-new');
CREATE TEMP TABLE _s5 AS SELECT pg_temp.sweep('2026-12-24 12:03:00+00') AS j;
SELECT _assert((SELECT count(*) = 0 FROM public.pgcron_schedule_seen WHERE jobid = 3), 'a switched-off job leaves the table');
SELECT _assert_eq((SELECT j->>'missed_count' FROM _s5), '0', 'and stops being reported');
SELECT _assert_eq((SELECT j->>'unseen' FROM _s5), '0', 'a job that arrived this sweep is already recorded when the slots are worked out');
SELECT _assert_eq((SELECT j->>'watched_jobs' FROM _s5), '11', 'eleven watched again: the weekly job left, the new daily one arrived');
SELECT _assert((SELECT seen_since = '2026-12-24 12:03:00+00'::timestamptz AND last_run_at IS NULL FROM public.pgcron_schedule_seen WHERE jobid = 15),
  'a new job arrives with its clock at now');
-- Switched back on: its clock restarts, so the Monday it missed while off is not held against it.
UPDATE cron.job SET active = true WHERE jobid = 3;
SELECT _assert_eq(pg_temp.sweep('2026-12-24 12:04:00+00')->>'missed_count', '0', 'a job switched back on starts clean');

-- ── when the sweep itself was away, or the log was reset ─────────────────────
-- More unread rows than one sweep may read: start over, and say so.
SELECT pg_temp.runs('4|2026-12-24 12:05:00+00', '4|2026-12-24 13:05:00+00', '4|2026-12-24 14:05:00+00', '4|2026-12-24 15:05:00+00');
CREATE TEMP TABLE _s6 AS SELECT pg_temp.sweep('2026-12-25 12:00:00+00', 3) AS j;
SELECT _assert_eq((SELECT j->>'reseeded' FROM _s6), 'true', 'a gap longer than one sweep may read restarts the clocks');
SELECT _assert_eq((SELECT j->>'due' FROM _s6), '0', 'so nothing from the unread stretch is due');
SELECT _assert_eq((SELECT j->>'missed_count' FROM _s6), '0', 'and nothing is reported from a stretch that was not read');
SELECT _assert((SELECT bool_and(seen_since = '2026-12-25 12:00:00+00'::timestamptz) FROM public.pgcron_schedule_seen), 'every clock restarted');
SELECT _assert((SELECT last_runid = (SELECT max(runid) FROM cron.job_run_details) FROM public.pgcron_run_log_cursor), 'and the cursor moved to the end');
-- The log emptied under the cursor.
TRUNCATE cron.job_run_details RESTART IDENTITY;
SELECT _assert_eq(pg_temp.sweep('2026-12-25 13:00:00+00')->>'reseeded', 'true', 'a log that restarted below the cursor restarts the clocks');
SELECT _assert_eq((SELECT last_runid::text FROM public.pgcron_run_log_cursor), '0', 'and the cursor follows it down');

-- ── the production wrapper answers with the same payload ─────────────────────
SELECT _assert((SELECT public.check_pgcron_missed_slots() ?& ARRAY['active_jobs', 'watched_jobs', 'due', 'missed_count', 'missed', 'runs_read', 'reseeded', 'unreadable_names']),
  'check_pgcron_missed_slots() returns the full payload');

-- ── nobody but the service role can call any of the four ─────────────────────
SELECT _assert(NOT has_function_privilege('anon', 'public.check_pgcron_missed_slots()', 'EXECUTE')
           AND NOT has_function_privilege('authenticated', 'public.check_pgcron_missed_slots()', 'EXECUTE')
           AND NOT has_function_privilege('anon', 'public.pgcron_missed_slots_step(timestamptz, interval, interval, integer, integer)', 'EXECUTE')
           AND NOT has_function_privilege('authenticated', 'public.pgcron_missed_slots_step(timestamptz, interval, interval, integer, integer)', 'EXECUTE')
           AND NOT has_function_privilege('anon', 'public.pgcron_latest_due_slots(timestamptz, interval, interval, integer)', 'EXECUTE')
           AND NOT has_function_privilege('authenticated', 'public.pgcron_latest_due_slots(timestamptz, interval, interval, integer)', 'EXECUTE')
           AND NOT has_function_privilege('anon', 'public.cron_field_matches(text, integer, integer, integer)', 'EXECUTE')
           AND NOT has_function_privilege('authenticated', 'public.cron_field_matches(text, integer, integer, integer)', 'EXECUTE'),
  'anon and authenticated cannot execute the check, the sweep, the slot reader or the field reader');
SELECT _assert(has_function_privilege('service_role', 'public.check_pgcron_missed_slots()', 'EXECUTE'), 'service_role can execute the check');
SELECT _assert(NOT has_table_privilege('anon', 'public.pgcron_schedule_seen', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.pgcron_schedule_seen', 'INSERT')
           AND NOT has_table_privilege('anon', 'public.pgcron_run_log_cursor', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.pgcron_run_log_cursor', 'UPDATE'),
  'anon and authenticated have no access to either state table');

-- ── the field reader ─────────────────────────────────────────────────────────
SELECT _assert_eq(
  (SELECT string_agg(coalesce(public.cron_field_matches(f, v, lo, hi)::text, 'null'), ',' ORDER BY n)
     FROM (VALUES (1,'*',5,0,59),(2,'27',27,0,59),(3,'27',28,0,59),(4,'3,33',33,0,59),(5,'*/6',12,0,23),(6,'*/6',13,0,23),
                  (7,'1-22/3',22,0,23),(8,'1-22/3',23,0,23),(9,'10-13',13,0,23),(10,'10-13',14,0,23),(11,'2-23/3',2,0,23),
                  (12,'seconds',1,0,23),(13,'5/15',5,0,59),(14,'$',31,1,31),(15,'mon',1,0,7),(16,'7',7,0,7),(17,'8',1,0,7),
                  (18,'*-3',1,0,7),(19,'60',1,0,59),(20,'',1,0,59),(21,'9-3',5,0,23)) t(n,f,v,lo,hi)),
  'true,true,false,true,true,false,true,false,true,false,true,null,null,null,null,true,null,null,null,null,null',
  'stars, lists, ranges and steps are read; a name, `$`, a step on a bare number, an out-of-range value, an empty field and a backwards range are NOT READ (null), never "no match"');

ROLLBACK;
