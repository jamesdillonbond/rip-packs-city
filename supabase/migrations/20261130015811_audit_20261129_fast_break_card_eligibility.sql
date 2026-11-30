-- audit_20261129_fast_break_card_eligibility
-- Top Shot marks every Fast Break player card with data-eligibility (live 2026-11-29 5:58 PM PT,
-- Pro, "Only Moments with the Top Shot Debut badge can be fielded."): ELIGIBLE 20 (= the page's
-- "20 ready to field"), GAME_STARTED 271, PLAYER_OUT 7, NOT_OWNED 2. RPC read only "plays left",
-- which ALL 215 owned cards carry, so on a Pro night with a rule it planned with Moments the
-- collector cannot field. The reader now sends each card's value; this stores it, and
-- /api/fast-break/tonight fields only ELIGIBLE (or GAME_STARTED, whose game is excluded anyway).
-- Revert: drop function public.fast_break_ingest_card_eligibility(jsonb);
--         alter table public.fast_break_topshot_cards drop column eligibility;
set local lock_timeout = '3s';

alter table public.fast_break_topshot_cards add column if not exists eligibility text;

create or replace function public.fast_break_ingest_card_eligibility(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_contest text := regexp_replace(coalesce(p->>'contest_id', ''),
                      '^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$', '\1');
  v_run uuid;
  v_n int := 0;
begin
  if v_user is null or jsonb_typeof(p->'days') is distinct from 'array' then
    raise exception 'fast_break_ingest_card_eligibility: user and a days array are required';
  end if;
  select id into v_run from public.fast_break_runs where contest_id = v_contest;
  if v_run is null then
    raise exception 'fast_break_ingest_card_eligibility: no run for %', v_contest;
  end if;
  update public.fast_break_topshot_cards c
     set eligibility = nullif(x->>1, '')
    from jsonb_array_elements(p->'days') d,
         jsonb_array_elements(d->'cards') x
   where c.user_id = v_user and c.run_id = v_run
     and c.game_date = (d->>'date')::date
     and c.player_name = x->>0
     and c.eligibility is distinct from nullif(x->>1, '');
  get diagnostics v_n = row_count;
  return jsonb_build_object('run_id', v_run, 'cards_updated', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_card_eligibility(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_card_eligibility(jsonb) to service_role;
-- anon-exec: revoked (fast_break_ingest_card_eligibility) — new function; writes a collector's card eligibility, called only by the sync route (service_role).
