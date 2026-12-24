-- DB invariant: public.arm_unwatched_pipelines() — the daily job that gives an unwatched pipeline
-- its first cadence-watchlist row (pg_cron `rpc-arm-unwatched-pipelines`, 2:19 AM PT).
--
-- WHAT IS PINNED. Until 2026-12-23 the function had one way in: 12+ active days in 14. Two kinds
-- of lane could not pass it, and both sat outside the Sentinel's silence and no-success arms:
--   * a WEEKLY lane (five live ones that night: the Monday digest pair, league-drift-detection,
--     topshot-parallel-ratio-cells, weekly-topshot-realign) never shows 12 days in 14;
--   * a NEW lane waited 12 days, including golazos-chain-opens, which ran every 20 seconds.
-- The cases below hold both new ways in AND the ways they must stay shut: a two-day-old lane,
-- a lane that missed a day, a slow new lane, a finite backfill, an uneven sparse lane, a weekly
-- lane that already stopped, and a row a human deactivated.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261224071049_audit_20261223_arm_unwatched_pipelines_weekly_and_new_lanes.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.pipeline_cadence_watchlist (
  pipeline                    text primary key,
  max_silent_minutes          integer,
  max_minutes_without_success integer,
  severity                    text,
  is_active                   boolean,
  notes                       text,
  created_at                  timestamptz not null default now()
);

CREATE TABLE public.pipeline_runs (
  id         bigserial primary key,
  pipeline   text,
  started_at timestamptz,
  ok         boolean,
  rows_written integer,
  extra      jsonb
);

CREATE TABLE public.pipeline_runs_daily (
  pipeline text,
  day      date,
  runs     integer,
  ok_count integer,
  PRIMARY KEY (pipeline, day)
);

-- Stub with the production signature: the function under test only needs its row to land.
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found integer DEFAULT 0, p_rows_written integer DEFAULT 0, p_rows_skipped integer DEFAULT 0, p_ok boolean DEFAULT true, p_error text DEFAULT NULL, p_collection_slug text DEFAULT NULL, p_cursor_before text DEFAULT NULL, p_cursor_after text DEFAULT NULL, p_extra jsonb DEFAULT NULL)
RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO public.pipeline_runs (pipeline, started_at, ok, rows_written, extra)
  VALUES (p_pipeline, p_started_at, p_ok, p_rows_written, p_extra) RETURNING id;
$$;

-- >>> BEGIN verbatim arm_unwatched_pipelines (byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.arm_unwatched_pipelines()
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_armed   integer := 0;
  v_names   text[];
  v_weekly  integer := 0;
  v_weekly_names text[];
BEGIN
  -- ── DAILY LANES ────────────────────────────────────────────────────────────
  -- The 2026-09-04 rule (12+ active days in 14, ran yesterday or today), plus one way in for a
  -- NEW lane that already runs hourly or faster: every day since it was first seen, for 3+ days.
  WITH recent AS (
    SELECT pipeline, sum(runs) AS runs, sum(ok_count) AS ok_runs, count(DISTINCT day) AS days, max(day) AS last_day,
           count(DISTINCT day) FILTER (WHERE day < current_date) AS past_days
    FROM public.pipeline_runs_daily
    WHERE day >= current_date - 14
    GROUP BY 1
  ),
  born AS (
    SELECT pipeline, min(day) AS first_day
    FROM public.pipeline_runs_daily
    WHERE pipeline IN (SELECT pipeline FROM recent)
    GROUP BY 1
  ),
  unwatched AS (
    SELECT r.*, b.first_day, (r.days < 12) AS is_new
    FROM recent r
    JOIN born b ON b.pipeline = r.pipeline
    LEFT JOIN public.pipeline_cadence_watchlist w ON w.pipeline = r.pipeline
    WHERE w.pipeline IS NULL
      AND r.last_day >= current_date - 1
      AND r.pipeline NOT LIKE '%-heartbeat'
      AND r.pipeline NOT IN ('promote_unmapped_sales','refresh_wmc_fmv_changed','refresh_wmc_fmv_drift_active',
                             'pipeline-runs-daily-rollup','pipeline-gap-hourly-rollup','sync-nba-projections')
      -- (arm-unwatched-pipelines is NOT excluded: after 12 days it arms itself, so a run that
      --  throws, and therefore logs no row, ages into its own silence arm.)
      AND (
        r.days >= 12
        OR (    b.first_day <= current_date - 3
            -- every day from the first one through yesterday (today is left out: it may not be rolled
            -- up yet, and counting it would let it stand in for a missed day)
            AND r.past_days >= current_date - b.first_day
            AND r.runs >= 24 * r.days
            -- a finite job that runs flat out for a few days and then ends would only false-fire
            AND r.pipeline NOT LIKE '%backfill%'
            AND r.pipeline NOT LIKE 'verdict-%'
            AND r.pipeline NOT LIKE 'zz-%')
      )
  ),
  gaps AS (
    SELECT pipeline,
           extract(epoch FROM (started_at - lag(started_at) OVER (PARTITION BY pipeline ORDER BY started_at))) / 60 AS gap_min
    FROM public.pipeline_runs
    WHERE pipeline IN (SELECT pipeline FROM unwatched)
  ),
  prof AS (
    SELECT pipeline, ceil(max(gap_min))::int AS max_gap FROM gaps WHERE gap_min IS NOT NULL GROUP BY 1
  ),
  okgaps AS (
    SELECT pipeline, ceil(max(g))::int AS max_ok_gap
    FROM (
      SELECT pipeline, extract(epoch FROM (started_at - lag(started_at) OVER (PARTITION BY pipeline ORDER BY started_at))) / 60 AS g
      FROM public.pipeline_runs
      WHERE ok AND pipeline IN (SELECT pipeline FROM unwatched)
    ) x
    WHERE g IS NOT NULL
    GROUP BY 1
  ),
  ins AS (
    INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, is_active, notes)
    SELECT u.pipeline,
           greatest(60, 3 * p.max_gap),
           CASE WHEN o.max_ok_gap IS NULL THEN NULL
                ELSE greatest(2 * greatest(60, 3 * p.max_gap), 3 * o.max_ok_gap) END,
           'info',
           true,
           CASE WHEN u.is_new
             THEN format('Auto-armed %s by arm_unwatched_pipelines() (new-lane rule, 2026-12-23: hourly or faster on every day since first seen %s): %s runs / %s ok, max gap %s min, max ok-gap %s. info until a human read promotes it; no-success NULL where there was no ok run.',
                         current_date, u.first_day, u.runs, u.ok_runs, p.max_gap, coalesce(o.max_ok_gap::text, 'none'))
             ELSE format('Auto-armed %s by arm_unwatched_pipelines() (the 2026-09-04 rule, daily since 2026-10-02): %s runs / %s ok in 14 d, max gap %s min, max ok-gap %s. info until a human read promotes it; no-success NULL where there was no ok run.',
                         current_date, u.runs, u.ok_runs, p.max_gap, coalesce(o.max_ok_gap::text, 'none'))
           END
    FROM unwatched u
    JOIN prof p ON p.pipeline = u.pipeline
    LEFT JOIN okgaps o ON o.pipeline = u.pipeline
    ON CONFLICT (pipeline) DO NOTHING
    RETURNING pipeline
  )
  SELECT count(*)::int, array_agg(pipeline ORDER BY pipeline) INTO v_armed, v_names FROM ins;

  -- ── WEEKLY LANES ───────────────────────────────────────────────────────────
  -- A lane that runs every 2 to 8 days can never show 12 active days in 14, and pipeline_runs
  -- (about 73 h) holds at most one of its rows, so the rule above cannot see it. Read its day
  -- gaps from the daily rollup instead: 3+ active days in 60, an even gap (spread of 2 days at
  -- most), and a run inside its own period. Silent bound = longest gap + 1 day, the bound the
  -- hand-set weekly rows carry (wmc-reindex-verify, 8 days).
  WITH hist AS (
    SELECT pipeline, day, ok_count
    FROM public.pipeline_runs_daily
    WHERE day >= current_date - 60
      AND pipeline NOT LIKE '%-heartbeat'
  ),
  day_gaps AS (
    SELECT pipeline, day - lag(day) OVER (PARTITION BY pipeline ORDER BY day) AS gap_days FROM hist
  ),
  wprof AS (
    SELECT pipeline, min(gap_days) AS min_gap, max(gap_days) AS max_gap
    FROM day_gaps WHERE gap_days IS NOT NULL GROUP BY 1
  ),
  wagg AS (
    SELECT pipeline, count(*) AS days, count(*) FILTER (WHERE ok_count > 0) AS ok_days, max(day) AS last_day
    FROM hist GROUP BY 1
  ),
  wins AS (
    INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, is_active, notes)
    SELECT a.pipeline,
           (p.max_gap + 1) * 1440,
           CASE WHEN a.ok_days = a.days THEN 2 * (p.max_gap + 1) * 1440 END,
           'info',
           true,
           format('Auto-armed %s by arm_unwatched_pipelines() (weekly-lane rule, 2026-12-23): %s active days / %s with an ok run in 60 d, day gaps %s to %s. Silent bound = longest gap + 1 day; no-success NULL unless every active day had an ok run. info until a human read promotes it.',
                  current_date, a.days, a.ok_days, p.min_gap, p.max_gap)
    FROM wagg a
    JOIN wprof p ON p.pipeline = a.pipeline
    LEFT JOIN public.pipeline_cadence_watchlist w ON w.pipeline = a.pipeline
    WHERE w.pipeline IS NULL
      AND a.days >= 3
      AND p.min_gap >= 2
      AND p.max_gap <= 8
      AND p.max_gap - p.min_gap <= 2
      AND a.last_day >= current_date - (p.max_gap + 1)
      AND a.pipeline NOT IN ('promote_unmapped_sales','refresh_wmc_fmv_changed','refresh_wmc_fmv_drift_active',
                             'pipeline-runs-daily-rollup','pipeline-gap-hourly-rollup','sync-nba-projections')
      AND a.pipeline NOT LIKE '%backfill%'
      AND a.pipeline NOT LIKE 'verdict-%'
      AND a.pipeline NOT LIKE 'zz-%'
    ON CONFLICT (pipeline) DO NOTHING
    RETURNING pipeline
  )
  SELECT count(*)::int, array_agg(pipeline ORDER BY pipeline) INTO v_weekly, v_weekly_names FROM wins;

  PERFORM public.log_pipeline_run(
    'arm-unwatched-pipelines', v_started, v_armed + v_weekly, v_armed + v_weekly, 0, true, NULL, NULL, NULL, NULL,
    jsonb_build_object('armed', coalesce(to_jsonb(v_names), '[]'::jsonb),
                       'armed_weekly', coalesce(to_jsonb(v_weekly_names), '[]'::jsonb))
  );
  RETURN v_armed + v_weekly;
END;
$fn$;
-- <<< END verbatim arm_unwatched_pipelines <<<

-- ── fixtures ────────────────────────────────────────────────────────────────
-- dense(name, first offset, last offset, runs per day, skip offset): one rollup row per day.
CREATE FUNCTION pg_temp.dense(p text, p_from int, p_to int, p_runs int, p_skip int DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.pipeline_runs_daily (pipeline, day, runs, ok_count)
  SELECT p, current_date - o, p_runs, p_runs FROM generate_series(p_to, p_from) o WHERE o IS DISTINCT FROM p_skip;
$$;
-- hourly(name): three days of hourly rows in pipeline_runs, which is where the gap profile comes from.
CREATE FUNCTION pg_temp.hourly(p text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.pipeline_runs (pipeline, started_at, ok)
  SELECT p, now() - make_interval(hours => h), true FROM generate_series(0, 71) h;
$$;
-- sparse(name, day offsets, offsets whose runs all failed)
CREATE FUNCTION pg_temp.sparse(p text, p_offsets int[], p_failed int[] DEFAULT '{}') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.pipeline_runs_daily (pipeline, day, runs, ok_count)
  SELECT p, current_date - o, 1, CASE WHEN o = ANY (p_failed) THEN 0 ELSE 1 END FROM unnest(p_offsets) o;
$$;

-- 1. the 2026-09-04 rule, unchanged: 13 active days in 14
SELECT pg_temp.dense('old-rule-lane', 13, 1, 24);            SELECT pg_temp.hourly('old-rule-lane');
-- 2. new lane, hourly, every day since it was first seen three days ago
SELECT pg_temp.dense('new-fast-lane', 3, 0, 24);             SELECT pg_temp.hourly('new-fast-lane');
-- 2b. the same, with today not rolled up yet
SELECT pg_temp.dense('new-fast-lane-no-today', 3, 1, 24);    SELECT pg_temp.hourly('new-fast-lane-no-today');
-- 3. two days old: too young
SELECT pg_temp.dense('two-day-lane', 2, 0, 24);              SELECT pg_temp.hourly('two-day-lane');
-- 4. five days old, missed a day
SELECT pg_temp.dense('gappy-new-lane', 5, 0, 24, 3);         SELECT pg_temp.hourly('gappy-new-lane');
-- 5. new, every day, but 5 runs a day
SELECT pg_temp.dense('slow-new-lane', 4, 0, 5);              SELECT pg_temp.hourly('slow-new-lane');
-- 6. a finite job by its name
SELECT pg_temp.dense('big-backfill-pass', 4, 0, 500);        SELECT pg_temp.hourly('big-backfill-pass');
SELECT pg_temp.dense('verdict-20261223-x', 4, 0, 500);       SELECT pg_temp.hourly('verdict-20261223-x');
-- 7. weekly, every run ok
SELECT pg_temp.sparse('weekly-lane', '{1,8,15,22}');
-- 8. weekly, one day with no ok run
SELECT pg_temp.sparse('weekly-one-bad-day', '{2,9,16}', '{9}');
-- 9. sparse but uneven (gaps 1 and 13 days)
SELECT pg_temp.sparse('uneven-lane', '{1,2,15}');
-- 9b. gaps inside the range (2 and 8 days) but not a cadence
SELECT pg_temp.sparse('uneven-wide-lane', '{1,3,11}');
-- 10. weekly, but it stopped: last run 20 days ago
SELECT pg_temp.sparse('stopped-weekly', '{20,27,34,41}');
-- 11. weekly with two active days only: one gap is not a cadence
SELECT pg_temp.sparse('two-run-weekly', '{1,8}');
-- 12. weekly, already on the watchlist and deactivated by a person
SELECT pg_temp.sparse('retired-weekly', '{1,8,15}');
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, is_active, notes)
VALUES ('retired-weekly', 99, 'warn', false, 'retired by hand');
-- 13. a weekly heartbeat companion, a weekly backfill and a name on the fixed exclusion list
SELECT pg_temp.sparse('weekly-lane-heartbeat', '{1,8,15,22}');
SELECT pg_temp.sparse('weekly-backfill-sweep', '{1,8,15,22}');
SELECT pg_temp.sparse('sync-nba-projections', '{1,8,15,22}');
-- 14. every third day (gaps of 3): the same rule, a shorter bound
SELECT pg_temp.sparse('three-day-lane', '{0,3,6,9}');
-- 15. a nine-day cadence is outside the rule
SELECT pg_temp.sparse('nine-day-lane', '{1,10,19}');

SELECT _assert_eq(public.arm_unwatched_pipelines()::text, '6', 'first run arms six lanes: three daily, three weekly');

SELECT _assert_eq(
  (SELECT string_agg(pipeline, ',' ORDER BY pipeline) FROM public.pipeline_cadence_watchlist WHERE pipeline <> 'retired-weekly'),
  'new-fast-lane,new-fast-lane-no-today,old-rule-lane,three-day-lane,weekly-lane,weekly-one-bad-day',
  'exactly these six are armed; the too-young, gappy, slow, finite, uneven, stopped, two-run, heartbeat, excluded and nine-day lanes are not');

-- thresholds
SELECT _assert_eq((SELECT max_silent_minutes::text FROM public.pipeline_cadence_watchlist WHERE pipeline = 'new-fast-lane'), '180',
  'an hourly new lane gets the same 3 x max-gap silent bound the old rule gives');
SELECT _assert_eq((SELECT max_minutes_without_success::text FROM public.pipeline_cadence_watchlist WHERE pipeline = 'new-fast-lane'), '360',
  'and the same no-success bound');
SELECT _assert_eq((SELECT max_silent_minutes::text FROM public.pipeline_cadence_watchlist WHERE pipeline = 'weekly-lane'), '11520',
  'a weekly lane is silent after its longest gap + 1 day (8 days)');
SELECT _assert_eq((SELECT max_minutes_without_success::text FROM public.pipeline_cadence_watchlist WHERE pipeline = 'weekly-lane'), '23040',
  'a weekly lane whose every active day had an ok run gets a no-success bound of twice that');
SELECT _assert((SELECT max_minutes_without_success IS NULL FROM public.pipeline_cadence_watchlist WHERE pipeline = 'weekly-one-bad-day'),
  'a weekly lane with a day of no ok run gets NO no-success bound');
SELECT _assert_eq((SELECT max_silent_minutes::text FROM public.pipeline_cadence_watchlist WHERE pipeline = 'three-day-lane'), '5760',
  'an every-third-day lane is silent after 4 days');

-- severity, notes, and the untouched human row
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_cadence_watchlist WHERE pipeline <> 'retired-weekly' AND (severity <> 'info' OR NOT is_active)), '0',
  'every auto-armed row is info and active');
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_cadence_watchlist WHERE pipeline <> 'retired-weekly' AND notes NOT LIKE 'Auto-armed % by arm_unwatched_pipelines()%'), '0',
  'every auto-armed row carries the prefix the documented revert deletes by');
SELECT _assert((SELECT notes LIKE '%the 2026-09-04 rule%' FROM public.pipeline_cadence_watchlist WHERE pipeline = 'old-rule-lane'), 'the old rule names itself');
SELECT _assert((SELECT notes LIKE '%new-lane rule%' FROM public.pipeline_cadence_watchlist WHERE pipeline = 'new-fast-lane'), 'the new-lane rule names itself');
SELECT _assert((SELECT notes LIKE '%weekly-lane rule%' FROM public.pipeline_cadence_watchlist WHERE pipeline = 'weekly-lane'), 'the weekly rule names itself');
SELECT _assert_eq((SELECT concat_ws('|', max_silent_minutes, severity, is_active, notes) FROM public.pipeline_cadence_watchlist WHERE pipeline = 'retired-weekly'),
  '99|warn|f|retired by hand', 'a row a person deactivated is never touched');

-- the run's own record
SELECT _assert_eq((SELECT (extra->'armed')::text FROM public.pipeline_runs WHERE pipeline = 'arm-unwatched-pipelines'),
  '["new-fast-lane", "new-fast-lane-no-today", "old-rule-lane"]', 'the run names the daily lanes it armed');
SELECT _assert_eq((SELECT (extra->'armed_weekly')::text FROM public.pipeline_runs WHERE pipeline = 'arm-unwatched-pipelines'),
  '["three-day-lane", "weekly-lane", "weekly-one-bad-day"]', 'and the weekly lanes, under their own key');
SELECT _assert_eq((SELECT rows_written::text FROM public.pipeline_runs WHERE pipeline = 'arm-unwatched-pipelines'), '6', 'rows written = rows armed');

-- a second run finds nothing left to arm and says so with empty lists, not nulls
SELECT _assert_eq(public.arm_unwatched_pipelines()::text, '0', 'a second run arms nothing');
SELECT _assert_eq((SELECT (extra->'armed')::text || (extra->'armed_weekly')::text FROM public.pipeline_runs WHERE pipeline = 'arm-unwatched-pipelines' ORDER BY id DESC LIMIT 1),
  '[][]', 'and records two empty lists');

ROLLBACK;
