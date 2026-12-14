-- audit_20261213_fast_break_historic_results_keep_known_on_missed_read
-- A re-read that MISSES a value must not erase one already known. The sync re-reads the newest three
-- FINAL Historic nights twice a day, and the upsert replaced every column: on 2026-12-13 3:59 PM PT
-- Dec 12's Stats totals rendered after the reader's fixed wait, so winner_points / best_possible went
-- in NULL — and the same path would have nulled Dec 7 / Dec 10 (already 258 / 270.5, 246 / 277.5)
-- on any slow read. Same shape for legends / top_performers: an empty array is a missed read
-- (2026-12-07: Dec 6 filed legends [] once), never "no legends".
-- Now: a NULL scalar or an EMPTY array keeps the stored value; a read that HAS a value still wins
-- (Top Shot can correct a night). rank / points get the same rule.
-- Revert: re-apply the function body from 20261129044548_audit_20261128_fast_break_historic_results.sql.
create or replace function public.fast_break_ingest_historic_results(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_n int := 0;
begin
  if v_user is null or jsonb_typeof(p->'results') is distinct from 'array' then
    raise exception 'fast_break_ingest_historic_results: user and a results array are required';
  end if;
  insert into public.fast_break_historic_results as h
    (user_id, contest_id, game_date, rank, points, winner_points, best_possible, legends, top_performers, captured_at)
  select v_user, x->>'contest_id', (x->>'date')::date,
         nullif(x->>'rank', '')::int, nullif(x->>'points', '')::numeric,
         nullif(x->>'winner_points', '')::numeric, nullif(x->>'best_possible', '')::numeric,
         coalesce(x->'legends', '[]'::jsonb), coalesce(x->'top_performers', '[]'::jsonb), now()
    from jsonb_array_elements(p->'results') x
   where x->>'contest_id' ~ '^run-fb-historic-' and x->>'date' is not null
  on conflict (user_id, contest_id) do update
     set game_date = excluded.game_date,
         rank = coalesce(excluded.rank, h.rank),
         points = coalesce(excluded.points, h.points),
         winner_points = coalesce(excluded.winner_points, h.winner_points),
         best_possible = coalesce(excluded.best_possible, h.best_possible),
         legends = case when jsonb_array_length(excluded.legends) > 0 then excluded.legends else h.legends end,
         top_performers = case when jsonb_array_length(excluded.top_performers) > 0 then excluded.top_performers else h.top_performers end,
         captured_at = excluded.captured_at;
  get diagnostics v_n = row_count;
  return jsonb_build_object('nights', v_n);
end
$function$;
revoke execute on function public.fast_break_ingest_historic_results(jsonb) from public, anon, authenticated;
grant execute on function public.fast_break_ingest_historic_results(jsonb) to service_role;
