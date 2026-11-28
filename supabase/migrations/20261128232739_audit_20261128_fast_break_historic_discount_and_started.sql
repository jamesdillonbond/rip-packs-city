-- audit_20261128_fast_break_historic_discount_and_started
-- Fast Break Historic, read off Top Shot's live page 2026-11-28 ~3:40 PM PT:
--   * every card says "NN Roster Points, down from MM with a X% Collector discount" — keep the
--     undiscounted RP (base_rp) and the rate (discount_pct; Common/Fandom 5, Rare 10, Legendary 15,
--     Ultimate 20, best tier owned), so RPC can say which Moment upgrade would cut a legend's cost;
--   * games are simulated and lock one by one — a card whose game has started reads "Game started"
--     and can no longer be picked or swapped out (started).
-- fast_break_ingest_historic() now reads tuple slots 8–10 when the reader sends them (an older
-- reader sends 8 slots; the new columns stay null).
-- Revert: re-apply 20261128213553's fast_break_ingest_historic body; then
--   alter table public.fast_break_historic_pool drop column base_rp, drop column discount_pct, drop column started;
set local lock_timeout = '3s';

alter table public.fast_break_historic_pool
  add column if not exists base_rp smallint check (base_rp between 1 and 500),
  add column if not exists discount_pct smallint check (discount_pct between 0 and 50),
  add column if not exists started boolean;

-- anon-exec: unchanged (fast_break_ingest_historic) — CREATE OR REPLACE of an existing fn; ACL preserved (service_role only, revoked from public/anon/authenticated in 20261128213553).
create or replace function public.fast_break_ingest_historic(p jsonb)
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user uuid := (p->>'user_id')::uuid;
  v_date date := (p->>'today')::date;
  v_contest text := p->>'contest_id';
  v_n int := 0;
begin
  if v_user is null or v_date is null or coalesce(v_contest, '') !~ '^run-fb-historic-' then
    raise exception 'fast_break_ingest_historic: user, date and a run-fb-historic contest id are required';
  end if;
  if jsonb_typeof(p->'pool') is distinct from 'array' or jsonb_array_length(p->'pool') < 5 then
    raise exception 'fast_break_ingest_historic: pool must list at least 5 legends';
  end if;
  -- Replace the night's pool: a legend no longer offered must not linger.
  delete from public.fast_break_historic_pool where user_id = v_user and game_date = v_date;
  insert into public.fast_break_historic_pool
    (user_id, game_date, contest_id, player_name, rp, pts, reb, ast, stl, blk, in_lineup,
     base_rp, discount_pct, started, captured_at)
  select v_user, v_date, v_contest, x->>0, (x->>1)::smallint, (x->>2)::numeric, (x->>3)::numeric,
         (x->>4)::numeric, nullif(x->>5, '')::numeric, nullif(x->>6, '')::numeric, (x->>7) = '1',
         nullif(x->>8, '')::smallint, nullif(x->>9, '')::smallint,
         case x->>10 when '1' then true when '0' then false else null end,
         now()
    from jsonb_array_elements(p->'pool') x
   where coalesce(x->>0, '') <> ''
  on conflict (user_id, game_date, player_name) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('date', v_date, 'contest_id', v_contest, 'legends', v_n);
end
$function$;
