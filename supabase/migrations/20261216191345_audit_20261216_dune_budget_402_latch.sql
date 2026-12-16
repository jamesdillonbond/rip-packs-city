-- audit_20261216_dune_budget_402_latch
-- APPLIED 2026-12-16 11:13 AM PT (attended, Trevor authorized). Live prosrc md5 after: bb86646e02ec3198662ef4b067f2dc36.
-- POST-CHECK: census lane reads dune_refused_402_cycle=55, credits_est_left=0, can_start=false.
--
-- B-1 (deep audit 2026-12-15 / Trevor-authorized 2026-12-16): the Analyst credit
-- cycle ran dry and Dune answered HTTP 402 from 12-14 10:44 PM PT, yet
-- dune_budget_status() still reported credits left — its estimate is
-- executions x credits_per_execution, and stored-result reads (the stage lanes)
-- never moved it. 55 refusals were logged before the lanes were paused by hand.
--
-- Change: any dune_api_usage row with http_status = 402 since cycle start now
-- spends the credit meter (credits_est_left -> 0, datapoints_allowed_now -> 0,
-- can_start false) until the cycle resets. Two new payload keys:
-- dune_refused_402_cycle, last_402_at. lib/dune/budget.ts names the reason.
--
-- PREMISE: live prosrc md5 027ca2a83c782117a9e29ca9e3872665 (asserted below).
-- REVERT: re-apply the dune_budget_status body from
--   20260822234500_audit_20260822_dune_two_meter_budget_and_allocation.sql
--   (prosrc md5 027ca2a83c782117a9e29ca9e3872665), keeping
--   SET search_path = public, pg_temp.
-- anon-exec: intentional — snapshot of an existing function; CREATE OR REPLACE keeps its ACL (service_role + postgres only, anon/authenticated asserted false below) (dune_budget_status)

DO $pre$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.dune_budget_status(text)'::regprocedure)
     <> '027ca2a83c782117a9e29ca9e3872665' THEN
    RAISE EXCEPTION 'premise: dune_budget_status changed since read';
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.dune_budget_status(p_pipeline text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$

declare
  st                public.dune_budget_state%rowtype;
  al                public.dune_budget_allocation%rowtype;
  v_today           date;
  v_anchor_this     date;
  v_cycle_start_d   date;
  v_cycle_end_d     date;
  v_cycle_start     timestamptz;
  v_day_start       timestamptz;
  v_dp_cycle        bigint;
  v_rows_cycle      bigint;
  v_exec_cycle      bigint;
  v_dp_today        bigint;
  v_rows_today      bigint;
  v_dp_pipeline     bigint;
  v_credits_est     bigint;
  v_credits_left    bigint;
  v_global_left     bigint;
  v_others_reserved bigint;
  v_available       bigint;
  v_pipeline_left   bigint;
  v_day_left        bigint;
  v_allowed         bigint;
  v_days_left       integer;
  v_refused_402     bigint;
  v_last_402        timestamptz;
begin
  select * into st from public.dune_budget_state where id = 1;

  if not found then
    return jsonb_build_object(
      'configured', false, 'paused', false,
      'rows_allowed_now', 0, 'datapoints_allowed_now', 0, 'can_start', false,
      'reason', 'no dune_budget_state row'
    );
  end if;

  v_today := (now() at time zone 'utc')::date;
  v_anchor_this := (date_trunc('month', v_today::timestamp))::date + (st.cycle_anchor_day - 1);
  if v_today >= v_anchor_this then
    v_cycle_start_d := v_anchor_this;
  else
    v_cycle_start_d := (date_trunc('month', v_today::timestamp) - interval '1 month')::date
                       + (st.cycle_anchor_day - 1);
  end if;
  v_cycle_end_d := (v_cycle_start_d + interval '1 month')::date;
  v_cycle_start := (v_cycle_start_d::timestamp) at time zone 'utc';
  v_day_start   := (v_today::timestamp) at time zone 'utc';
  v_days_left   := greatest(1, v_cycle_end_d - v_today);

  select coalesce(sum(datapoints_est), 0), coalesce(sum(rows_returned), 0),
         count(*) filter (where endpoint = 'execute')
    into v_dp_cycle, v_rows_cycle, v_exec_cycle
    from public.dune_api_usage
   where occurred_at >= v_cycle_start;

  select coalesce(sum(datapoints_est), 0), coalesce(sum(rows_returned), 0)
    into v_dp_today, v_rows_today
    from public.dune_api_usage
   where occurred_at >= v_day_start;

  v_credits_est  := v_exec_cycle * st.credits_per_execution;
  v_credits_left := case when st.cycle_credit_cap is null then null
                         else greatest(0, st.cycle_credit_cap - v_credits_est) end;

  -- 402 LATCH (audit 2026-12-16, B-1): the estimate above counts executions only, so
  -- stored-result reads never moved it and Dune ran dry (402 from 12-14 10:44 PM PT)
  -- with credits_est_left still > 0. Dune's own refusal is the authoritative meter:
  -- any 402 since cycle start spends the credit meter until the cycle resets.
  select count(*), max(occurred_at) into v_refused_402, v_last_402
    from public.dune_api_usage
   where occurred_at >= v_cycle_start and http_status = 402;
  if v_refused_402 > 0 then
    v_credits_left := 0;
  end if;

  if p_pipeline is null then
    v_dp_pipeline := null;
    al := null;
  else
    select * into al from public.dune_budget_allocation where pipeline = p_pipeline;
    select coalesce(sum(datapoints_est), 0) into v_dp_pipeline
      from public.dune_api_usage
     where occurred_at >= v_cycle_start and pipeline = p_pipeline;
  end if;

  v_global_left := case when st.cycle_datapoint_cap is null then null
                        else greatest(0, st.cycle_datapoint_cap - v_dp_cycle) end;

  select coalesce(sum(greatest(0, a.reserved_datapoints - coalesce(u.spent, 0))), 0)
    into v_others_reserved
    from public.dune_budget_allocation a
    left join (
      select pipeline, sum(datapoints_est) as spent
        from public.dune_api_usage
       where occurred_at >= v_cycle_start
       group by pipeline
    ) u on u.pipeline = a.pipeline
   where a.enabled and (p_pipeline is null or a.pipeline <> p_pipeline);

  v_available := case when v_global_left is null then null
                      else greatest(0, v_global_left - v_others_reserved) end;

  v_pipeline_left := case
    when al.pipeline is null then v_available
    when al.cap_datapoints is null then v_available
    else least(coalesce(v_available, al.cap_datapoints),
               greatest(0, al.cap_datapoints - coalesce(v_dp_pipeline, 0)))
  end;

  v_day_left := case when st.day_datapoint_cap is null then null
                     else greatest(0, st.day_datapoint_cap - v_dp_today) end;

  v_allowed := coalesce(least(
    coalesce(v_pipeline_left, 9223372036854775807),
    coalesce(v_day_left,      9223372036854775807)
  ), 0);

  if st.paused
     or (al.pipeline is not null and not al.enabled)
     or (v_credits_left is not null and v_credits_left <= 0)
     or v_refused_402 > 0 then
    v_allowed := 0;
  end if;

  return jsonb_build_object(
    'configured', true,
    'paused', st.paused,
    'pipeline', p_pipeline,
    'cycle_start', v_cycle_start,
    'cycle_end', (v_cycle_end_d::timestamp) at time zone 'utc',
    'days_left_in_cycle', v_days_left,
    'cycle_datapoint_cap', st.cycle_datapoint_cap,
    'datapoints_cycle', v_dp_cycle,
    'datapoints_today', v_dp_today,
    'rows_cycle', v_rows_cycle,
    'rows_today', v_rows_today,
    'global_datapoints_left', v_global_left,
    'reserved_for_other_lanes', v_others_reserved,
    'cycle_credit_cap', st.cycle_credit_cap,
    'executions_cycle', v_exec_cycle,
    'credits_est_cycle', v_credits_est,
    'credits_est_left', v_credits_left,
    'dune_refused_402_cycle', v_refused_402,
    'last_402_at', v_last_402,
    'pipeline_reserved', al.reserved_datapoints,
    'pipeline_cap', al.cap_datapoints,
    'pipeline_datapoints_cycle', v_dp_pipeline,
    'pipeline_enabled', coalesce(al.enabled, true),
    'min_start_datapoints', coalesce(al.min_start_datapoints, 0),
    'datapoints_allowed_now', v_allowed,
    'day_row_cap', st.day_row_cap,
    'rows_allowed_now', greatest(0, st.day_row_cap - v_rows_today),
    'can_start', v_allowed >= coalesce(al.min_start_datapoints, 0) and v_allowed > 0
  );
end;
$function$;

DO $post$
DECLARE r jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.dune_budget_status(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.dune_budget_status(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: dune_budget_status became client-callable';
  END IF;
  r := public.dune_budget_status('gacha-onchain-cohorts-dune');
  IF NOT (r ? 'dune_refused_402_cycle') THEN
    RAISE EXCEPTION 'post: latch key missing';
  END IF;
END $post$;
