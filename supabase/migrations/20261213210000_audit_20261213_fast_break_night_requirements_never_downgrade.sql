-- audit_20261213_fast_break_night_requirements_never_downgrade
-- A FINISHED Pro night no longer renders the LINEUP REQUIREMENTS panel on Top Shot (seen live
-- 2026-12-13 11:50 AM PT: Dec 11's view has Your Lineup / Standings / Prizes / Stats and no panel),
-- so the sync reader reads requirement_count 0 there. fast_break_ingest_night_requirements wrote
-- that 0 over the stored rule: Pro Dec 12 went from 7 + "Only Origins, Run It Back: Origins, ..."
-- to 0 / NULL on the 11:43 AM PT sync, and every earlier night of the Nov 30 run read 0 / NULL.
-- A read of "no panel" is an ABSENCE, not a verdict that the night had no rule.
--
-- Now: a count of 0 never replaces a stored count > 0, and a NULL rule text never replaces stored
-- text when the count is unchanged. A different non-zero count (a re-read rule) still replaces
-- both. Accepted cost: a rule Top Shot genuinely withdrew from an open night would stay stored.
-- Revert: re-apply the function body from 20261129030848_audit_20261128_fast_break_night_requirements.sql.
set local lock_timeout = '3s';

create or replace function public.fast_break_ingest_night_requirements(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_contest text := regexp_replace(coalesce(p->>'contest_id', ''),
                      '^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$', '\1');
  v_run uuid;
  v_n int := 0;
begin
  if jsonb_typeof(p->'nights') is distinct from 'array' then
    raise exception 'fast_break_ingest_night_requirements: a nights array is required';
  end if;
  select id into v_run from public.fast_break_runs where contest_id = v_contest;
  if v_run is null then
    raise exception 'fast_break_ingest_night_requirements: no run for %', v_contest;
  end if;
  update public.fast_break_nights n
     set requirement = v.req, requirement_count = v.cnt
    from jsonb_array_elements(p->'nights') x
    cross join lateral (select (x->>'requirement_count')::smallint as in_cnt, nullif(x->>'requirement', '') as in_req) i
    join public.fast_break_nights cur on true
    cross join lateral (
      select case when i.in_cnt = 0 and coalesce(cur.requirement_count, 0) > 0 then cur.requirement_count else i.in_cnt end as cnt,
             case when i.in_cnt = 0 and coalesce(cur.requirement_count, 0) > 0 then cur.requirement
                  when i.in_req is null and i.in_cnt = cur.requirement_count then cur.requirement
                  else i.in_req end as req
    ) v
   where n.run_id = v_run
     and n.game_date = (x->>'date')::date
     and cur.run_id = n.run_id and cur.game_date = n.game_date
     and x ? 'requirement_count' and jsonb_typeof(x->'requirement_count') = 'number'
     and (n.requirement, n.requirement_count) is distinct from (v.req, v.cnt);
  get diagnostics v_n = row_count;
  return jsonb_build_object('run_id', v_run, 'nights_updated', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_night_requirements(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_night_requirements(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_night_requirements) — re-created; writes run-level night rules, called only by the sync route (service_role).
