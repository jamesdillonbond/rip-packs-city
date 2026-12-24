-- audit_20261223: arm_unwatched_pipelines() learns two kinds of lane it could not see.
--
-- WHY
-- The daily armer (20261003042001) gives an unwatched pipeline its first cadence-watchlist row
-- when it shows 12+ active days in 14. Measured 2026-12-23 ~11 PM PT, two kinds of lane cannot
-- pass that bar and so sat outside the Sentinel's silence and no-success arms:
--   * WEEKLY lanes. A weekly job never has 12 days in 14, and pipeline_runs (about 73 h) holds
--     at most one of its rows, so the gap profile is empty too. Five were unwatched: send-digest
--     and weekly-digest (the Monday email, since 11-09), league-drift-detection (since 08-02),
--     topshot-parallel-ratio-cells (since 09-30), weekly-topshot-realign (since 12-09).
--   * NEW lanes wait 12 days whatever their cadence. golazos-chain-opens had run every 20 s
--     since 12-21 (13,908 runs) with nothing watching it until about 01-02.
--
-- WHAT
-- 1. The 12-in-14 rule is unchanged. Beside it, a new lane is armed once it has run on EVERY
--    day since it was first seen, for 3+ days, at 24+ runs a day. Today is not counted (it may
--    not be rolled up, and it must not stand in for a missed day). Names containing "backfill"
--    or starting "verdict-" / "zz-" are left to the 12-day rule: a finite job that runs flat
--    out for a few days and ends would only false-fire. Thresholds are derived exactly as before.
-- 2. A second pass arms a lane that runs every 2 to 8 days: 3+ active days in the last 60, day
--    gaps that differ by 2 at most, and a run inside its own period. Silent bound = longest gap
--    + 1 day (8 days for a weekly job, the bound the hand-set weekly rows carry); no-success
--    bound = twice that, and only when every active day had an ok run. Same exclusions.
-- 3. The run's record keeps extra.armed and adds extra.armed_weekly.
-- Unchanged: `info` severity, is_active = true, ON CONFLICT DO NOTHING (an existing row, a
-- deliberately deactivated one included, is never touched), the note prefix the documented
-- revert deletes by, the schedule (pg_cron 675, 2:19 AM PT).
--
-- Dry run on production before the apply (read-only, same CTEs): 6 rows. Daily:
-- golazos-chain-opens (silent 60 min, no-success 120). Weekly: league-drift-detection,
-- send-digest, topshot-parallel-ratio-cells, weekly-digest, weekly-topshot-realign (each silent
-- 11,520 min, no-success 23,040). detect_stalled_pipelines() gives every new row a grace of its
-- own threshold, so nothing fires on insert. This migration does NOT call the function: the
-- scheduled 2:19 AM PT run makes the inserts.
--
-- Not reached by design (known-issues #79, accepted 2026-10-10): `-heartbeat` companions, and
-- lanes that log only when they have work (topshot-edition-tier-sync and its two siblings),
-- where a silence bound would false-fire.
--
-- anon-exec: unchanged (arm_unwatched_pipelines) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false, service_role=true.
--
-- Guard: refuses to run unless the live body is the 20261003042001 one.
-- Revert: re-apply the CREATE OR REPLACE FUNCTION from
--   supabase/migrations/20261003042001_audit_20261002_arm_unwatched_pipelines_daily.sql
-- (the function statement only, not its trailing SELECT or cron.schedule). The watchlist rows
-- this version arms are found by their notes: 'Auto-armed % by arm_unwatched_pipelines()
-- (new-lane rule%' and '... (weekly-lane rule%'. Removing or deactivating one is a human edit.

DO $g$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.arm_unwatched_pipelines()'::regprocedure)
     IS DISTINCT FROM '488b47a856dd005eb2359c33851b2a72' THEN
    RAISE EXCEPTION 'arm_unwatched_pipelines changed since 20261003042001; re-read the live body before replacing it';
  END IF;
END
$g$;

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
