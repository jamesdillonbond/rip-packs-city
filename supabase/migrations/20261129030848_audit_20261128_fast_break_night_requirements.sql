-- audit_20261128_fast_break_night_requirements
-- Pro nights can carry a LINEUP REQUIREMENTS rule (Top Shot, behind a "Details" button), e.g.
-- 11-28: "Only Moments with the Rookie Year badge can be fielded." It decides which of a
-- collector's Moments count that night, so RPC shows it beside the Pro lineup. The sync reader now
-- reads it per night; fast_break_ingest_night_requirements() stores it on fast_break_nights.
-- requirement_count: how many rules the page listed (0 = the page showed none); requirement: the
-- rule text, NULL when not read (count > 0 with NULL text = listed but unreadable).
-- Only nights the reader actually opened are written; others are left as they were.
-- Revert: drop function public.fast_break_ingest_night_requirements(jsonb);
--         alter table public.fast_break_nights drop column requirement, drop column requirement_count;
set local lock_timeout = '3s';

alter table public.fast_break_nights
  add column if not exists requirement text,
  add column if not exists requirement_count smallint check (requirement_count between 0 and 20);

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
     set requirement = nullif(x->>'requirement', ''),
         requirement_count = (x->>'requirement_count')::smallint
    from jsonb_array_elements(p->'nights') x
   where n.run_id = v_run
     and n.game_date = (x->>'date')::date
     and x ? 'requirement_count' and jsonb_typeof(x->'requirement_count') = 'number'
     and (n.requirement, n.requirement_count) is distinct from (nullif(x->>'requirement', ''), (x->>'requirement_count')::smallint);
  get diagnostics v_n = row_count;
  return jsonb_build_object('run_id', v_run, 'nights_updated', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_night_requirements(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_night_requirements(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_night_requirements) — new function; writes run-level night rules, called only by the sync route (service_role).
