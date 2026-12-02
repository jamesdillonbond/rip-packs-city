-- audit_20261202_gha_watchdog_reads_a_repo_wide_heartbeat
--
-- 2026-12-02 ~1:00 AM PT (Claude Code cloud, autonomous session).
--
-- WHY. The watchdog's probe population was TWO workflows (pipeline-sentinel hourly, dead-lane-backstop 4x/hour),
-- and GitHub no longer delivers either anywhere near its cron. Measured from the Actions API 2026-12-02:
-- dead-lane-backstop scheduled runs/day decayed 7 (mid-Oct) -> 3 (late Nov) -> 1 (12-01), i.e. ~1-3 % of its 96
-- slots; pipeline-sentinel ~2.5/day. Their UNION gaps reached 10.7 h in the last 72 h, so the 11-30 9 h window
-- read `stalled` (ok=false, MEDIUM running_but_not_succeeding) from 11:08 PM PT 12-01 while GitHub delivered
-- 20+ scheduled runs of OTHER workflows in the same window. Widening the window again cannot fix that: per
-- workflow delivery keeps falling, so any fixed window over two workflows becomes a permanently-red instrument.
-- ⭐ The defect is the POPULATION, not the threshold: "is GitHub's scheduler delivering to this repo" is a
-- property of the REPO, so the probe must sample many workflows.
--
-- WHAT. (1) A third lane, `gha-schedule-heartbeat`, written by an event-tagged heartbeat step added to the twelve
-- most-delivered scheduled workflows (same body as the sentinel's, guarded by
-- __tests__/gha-schedule-watchdog-covers-every-tagged-heartbeat.test.ts). (2) The verdict window and the deploy
-- grace move 9 h -> 7 h.
--
-- THE 7 h IS COMPUTED. Union of scheduled-run start times for these 14 workflows (Actions API, 922 runs,
-- 2026-11-10 -> 2026-12-02): largest gaps 18.06 h (11-17 ~1 AM PT) and 9.58 h (12-01 4:19 AM PT) -- both
-- repo-wide stalls in which NO scheduled workflow ran (the full 31-workflow union shows the same 9.58 h hole) --
-- then 6.04, 5.95, 5.25, 4.81 h. 7 h flags both real stalls and nothing else in 22 days; 6 h would have
-- false-alarmed once (6.04 h). Re-derive if GitHub's rate moves again.
--
-- The deploy grace keys on the FIRST tagged heartbeat of any lane, which the two old lanes already supply, so the
-- new lane gets no grace of its own: until the edited workflows start firing (GitHub's next delivery), the
-- population is the old one under a 7 h window. That can only keep a `stalled` that is already showing.
--
-- `scheduled_ticks_*` in extra keep their meaning (now over three lanes). Cost: still an equality IN list on
-- pipeline_runs_pipeline_started_idx.
--
-- Base asserted by md5 of the live prosrc (de6c714b3d0982304edde19c15e961e0, = the 11-30 migration's stated result).
-- anon-exec: unchanged (rpc_gha_schedule_watchdog) -- CREATE OR REPLACE of an existing pg_cron-only fn; ACL
-- preserved, asserted below.
--
-- REVERT: re-apply the body of 20261130134717 (its post-apply md5 de6c714b...) — i.e. this body with the IN list
-- back to two names and both '7 hours' back to '9 hours' (and the 11-30 comment restored); then drop the
-- heartbeat steps from the workflows (or leave them: an unread lane is harmless, but the guard will red).
DO $mig$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'rpc_gha_schedule_watchdog';
  IF v_src IS NULL THEN RAISE EXCEPTION 'rpc_gha_schedule_watchdog() not found'; END IF;
  IF md5(v_src) <> 'de6c714b3d0982304edde19c15e961e0' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this migration was written against', md5(v_src);
  END IF;
END
$mig$;

CREATE OR REPLACE FUNCTION public.rpc_gha_schedule_watchdog()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_breaches      jsonb;
  v_breach_count  int;
  v_breach_sample jsonb;
  v_ticks_6h      int;
  v_ticks_3h      int;
  v_ticks_24h     int;
  v_last_sched    timestamptz;
  v_tagged_any    int;
  v_first_tagged  timestamptz;
  v_last_any      timestamptz;
  v_self_first    timestamptz;
  v_broken        boolean;
  v_stalled       boolean;
  v_verdict       text;
  v_silent_min    numeric;
  v_error         text;
  v_extra         jsonb;
BEGIN
  -- Context, not the verdict. A jsonb-array check returns an ARRAY: read its
  -- LENGTH, never a row count.
  v_breaches     := public.detect_stalled_pipelines();
  v_breach_count := jsonb_array_length(v_breaches);

  SELECT COALESCE(jsonb_agg(nm ORDER BY nm), '[]'::jsonb)
    INTO v_breach_sample
    FROM (
      SELECT e->>'pipeline' AS nm
        FROM jsonb_array_elements(v_breaches) e
       ORDER BY 1
       LIMIT 12                       -- bounded: a broad stall must not write an
    ) s;                              -- unbounded blob into pipeline_runs.extra

  SELECT count(*) FILTER (WHERE h.ev = 'schedule' AND h.started_at > now() - interval '6 hours'),
         count(*) FILTER (WHERE h.ev = 'schedule' AND h.started_at > now() - interval '3 hours'),
         count(*) FILTER (WHERE h.ev = 'schedule' AND h.started_at > now() - interval '24 hours'),
         max(h.started_at) FILTER (WHERE h.ev = 'schedule'),
         count(*) FILTER (WHERE h.ev IS NOT NULL),
         min(h.started_at) FILTER (WHERE h.ev IS NOT NULL),
         max(h.started_at)
    INTO v_ticks_6h, v_ticks_3h, v_ticks_24h, v_last_sched, v_tagged_any, v_first_tagged, v_last_any
    FROM (
      -- ⚠ EQUALITY, NOT `LIKE '%-heartbeat'`, AND THE DIFFERENCE IS 329x. A
      -- leading wildcard cannot use `pipeline_runs_pipeline_started_idx`
      -- (pipeline, started_at DESC), so the LIKE form SEQ-SCANS the whole table:
      -- measured 3,618 buffers / 147 ms against 11 buffers / 2.8 ms for this.
      -- Narrowing the time window does NOT help — the seq scan reads every page
      -- either way. On a Small instance whose saturation is IO-bound, a watchdog
      -- must not cost 28 MB of reads twice an hour.
      --
      -- ⚠ A CURATED LIST ROTS, so it is guarded rather than trusted:
      -- `__tests__/gha-schedule-watchdog-covers-every-tagged-heartbeat.test.ts`
      -- walks `.github/workflows/**` for every heartbeat writer that tags
      -- `extra.event` and fails if one is missing from this list. Add a new
      -- tagged heartbeat and that test tells you to come back here.
      --
      -- ⭐ 2026-12-02: `gha-schedule-heartbeat` is ONE lane written by twelve
      -- scheduled workflows, so the probe samples the REPO, not two workflows
      -- GitHub now delivers ~2x/day each.
      SELECT pr.started_at, pr.extra->>'event' AS ev
        FROM public.pipeline_runs pr
       WHERE pr.pipeline IN ('sentinel-heartbeat', 'dead-lane-backstop-heartbeat', 'gha-schedule-heartbeat')
         AND pr.started_at > now() - interval '72 hours'
    ) h;

  -- ⚠ ORDER MATTERS, AND THE FIRST VERSION HAD IT WRONG (corrected 2026-09-10 PT,
  -- caught by reading a live tick). A `schedule`-tagged heartbeat inside the
  -- window PROVES delivery, so it must be tested BEFORE the deploy grace — the
  -- original order made a healthy scheduler read `unknown_probe_younger_than_
  -- window` for the probe's first six hours, and it did exactly that at 22:08 PT
  -- seven minutes after a real scheduled tick landed. The grace exists only to
  -- stop a YOUNG probe asserting a STALL; it was never meant to suppress good
  -- news. ⭐ An `unknown` that is actually KNOWN is a misreport too — honesty
  -- runs in both directions, not just away from false alarms.
  IF v_last_sched > now() - interval '7 hours' THEN   -- 2026-12-02: 7 h over the repo-wide lane (22-day union: real stalls 18.1 h + 9.6 h, next gap 6.04 h)
    v_stalled := false;
    v_verdict := 'delivering';
  ELSIF v_tagged_any = 0 THEN
    v_stalled := NULL;
    v_verdict := 'unknown_no_tagged_heartbeats';
  ELSIF v_first_tagged > now() - interval '7 hours' THEN
    -- Deploy grace: a probe younger than its own window cannot establish a
    -- stall, and a guard that punishes its own first hours is worse than none.
    v_stalled := NULL;
    v_verdict := 'unknown_probe_younger_than_window';
  ELSE
    v_stalled := true;
    v_verdict := 'stalled';
  END IF;

  -- The watchdog's own age, read BEFORE this tick inserts its row, so the first
  -- tick can never accuse itself.
  SELECT min(pr.started_at) INTO v_self_first
    FROM public.pipeline_runs pr
   WHERE pr.pipeline = 'gha-schedule-watchdog'
     AND pr.started_at > now() - interval '72 hours';

  v_broken := v_stalled IS NULL
              AND v_self_first IS NOT NULL
              AND v_self_first < now() - interval '12 hours';

  v_silent_min := CASE WHEN v_last_sched IS NULL THEN NULL
                       ELSE round((extract(epoch FROM (now() - v_last_sched)) / 60)::numeric, 0) END;

  v_error := CASE
    WHEN v_stalled THEN
      format('github actions has delivered no schedule-tagged tick in %s (last %s); %s cadence lane(s) breaching',
             COALESCE(v_silent_min::text || ' min', 'the 72h retention window'),
             COALESCE(v_last_sched::text, 'never'),
             v_breach_count)
    WHEN v_broken THEN
      format('this watchdog cannot tell (%s) and has been unable to since %s - an unknown this old is a BROKEN PROBE, not health: no heartbeat writer is tagging extra.event, or none has run at all',
             v_verdict, v_self_first)
  END;

  v_extra := jsonb_build_object(
    'source',                       'pg_cron',
    'verdict',                      v_verdict,
    'gha_schedule_stalled',         v_stalled,
    'instrument_broken',            v_broken,
    'watchdog_first_row_at',        v_self_first,
    'last_scheduled_tick_at',       v_last_sched,
    'minutes_since_scheduled_tick', v_silent_min,
    'scheduled_ticks_6h',           v_ticks_6h,
    'scheduled_ticks_3h',           v_ticks_3h,
    'scheduled_ticks_24h',          v_ticks_24h,
    'tagged_heartbeats_72h',        v_tagged_any,
    'first_tagged_heartbeat_at',    v_first_tagged,
    'last_heartbeat_any_at',        v_last_any,
    'cadence_breach_count',         v_breach_count,
    'cadence_breach_sample',        v_breach_sample,
    'window_note',                  'scheduled_ticks_* count only heartbeat rows whose extra.event = schedule; pipeline_runs retains ~73h'
  );

  PERFORM public.log_pipeline_run(
    p_pipeline        := 'gha-schedule-watchdog',
    p_started_at      := now(),
    p_rows_found      := NULL::int,
    p_rows_written    := NULL::int,
    p_rows_skipped    := NULL::int,
    -- `ok = false` for BOTH findings: a stall, and an unknown too old to be a
    -- deploy artifact. Anything else would let the worst case read as health.
    p_ok              := NOT (COALESCE(v_stalled, false) OR COALESCE(v_broken, false)),
    p_error           := v_error,
    p_collection_slug := NULL::text,
    p_cursor_before   := NULL::text,
    p_cursor_after    := NULL::text,
    p_extra           := v_extra
  );

  RETURN v_extra;
END
$function$;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.rpc_gha_schedule_watchdog()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rpc_gha_schedule_watchdog()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on rpc_gha_schedule_watchdog';
  END IF;
END
$mig$;
