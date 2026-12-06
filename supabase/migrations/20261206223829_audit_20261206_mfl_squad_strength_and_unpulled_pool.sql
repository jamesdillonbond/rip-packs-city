-- audit_20261206_mfl_squad_strength_and_unpulled_pool
--
-- Two facts the 12-06 catalog (every Player's rating) and holder ids (which Players a wallet
-- holds) make countable for the first time:
--
--  1. How STRONG a squad is, not just how big: its best Player, the average rating of its best 11,
--     and how many it holds rated 85+. Stored on mfl_wallet_holdings by mfl_refresh_squad_stats(),
--     which the squad census calls after its writes (~300k joins, once a day).
--  2. What is still waiting to be pulled: the Players in MFL's distribution account
--     (0xff8d2bbed8164db0, the sender of every Pack delivery RPC has recorded), by rating band.
--     One row in mfl_unpulled_pool, written by the same refresh.
--     ⚠ RPC does not know which Pack type draws which Player, so this is "what the account holds",
--       never "what your Pack can contain".
--
-- A Player whose rating RPC has not read is left out of every average and band and counted in
-- `unread` — never treated as a 0.
--
-- anon-exec: revoked (mfl_refresh_squad_stats) — service_role only; a writer.
-- anon-exec: revoked (get_mfl_squad_board) — service_role only; it reads mfl_wallet_holdings, which has no anon policy.
-- anon-exec: revoked (get_mfl_unpulled_pool) — service_role only; it reads mfl_unpulled_pool, which has no anon policy.
-- Revert: re-apply get_mfl_squad_board from 20261206202909; drop function public.get_mfl_unpulled_pool();
--         drop function public.mfl_refresh_squad_stats(); drop table public.mfl_unpulled_pool;
--         alter table public.mfl_wallet_holdings drop column best_overall, drop column top11_avg, drop column rated_85_plus, drop column rated_players, drop column stats_at;

set local lock_timeout = '3s';

alter table public.mfl_wallet_holdings
  add column if not exists best_overall integer,
  add column if not exists top11_avg numeric(5,2),
  add column if not exists rated_85_plus integer,
  add column if not exists rated_players integer,
  add column if not exists stats_at timestamptz;

create table if not exists public.mfl_unpulled_pool (
  id boolean primary key default true check (id),
  summary jsonb not null,
  computed_at timestamptz not null
);
alter table public.mfl_unpulled_pool enable row level security;
revoke all on public.mfl_unpulled_pool from anon, authenticated;

create or replace function public.mfl_refresh_squad_stats()
returns jsonb
language plpgsql
security invoker
set search_path = public
-- Measured on prod 12-06: 10.2 s cold, 4.5 s warm (~400k joins). service_role's own limit is 30 s;
-- a function-level timeout applies through PostgREST only when HIGHER, which this is.
set statement_timeout = '90s'
as $$
declare
  v_now timestamptz := now();
  v_squads integer;
  v_pool jsonb;
begin
  with p as (
    select w.address, f.overall,
           row_number() over (partition by w.address order by f.overall desc, f.nft_id) as rn
    from mfl_wallet_holdings w
    cross join lateral unnest(w.player_ids) as pid
    join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = pid
    where w.players > 0 and w.address <> '0xff8d2bbed8164db0' and f.overall is not null
  ), agg as (
    select address, max(overall) as best, count(*) filter (where overall >= 85) as n85,
           round(avg(overall) filter (where rn <= 11), 2) as top11, count(*) as rated
    from p group by address
  ), up as (
    update mfl_wallet_holdings w
       set best_overall = a.best, top11_avg = case when a.rated >= 11 then a.top11 else null end,
           rated_85_plus = a.n85, rated_players = a.rated, stats_at = v_now
      from agg a
     where w.address = a.address
    returning 1
  )
  select count(*) into v_squads from up;

  -- A wallet that no longer holds a rated Player keeps no stale strength.
  update mfl_wallet_holdings
     set best_overall = null, top11_avg = null, rated_85_plus = null, rated_players = null, stats_at = v_now
   where stats_at is distinct from v_now and (best_overall is not null or rated_players is not null);

  with d as (
    select w.checked_at, pid
    from mfl_wallet_holdings w cross join lateral unnest(w.player_ids) as pid
    where w.address = '0xff8d2bbed8164db0'
  ), j as (
    select d.checked_at, d.pid, f.name, f.overall, f.positions
    from d left join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = d.pid
  )
  select jsonb_build_object(
    'checked_at', max(checked_at),
    'players', count(*),
    'unread', count(*) filter (where overall is null),
    'bands', jsonb_build_object(
      '90_plus', count(*) filter (where overall >= 90),
      '85_89', count(*) filter (where overall between 85 and 89),
      '80_84', count(*) filter (where overall between 80 and 84),
      '75_79', count(*) filter (where overall between 75 and 79),
      '70_74', count(*) filter (where overall between 70 and 74),
      '65_69', count(*) filter (where overall between 65 and 69),
      'under_65', count(*) filter (where overall < 65)),
    'best', (select coalesce(jsonb_agg(jsonb_build_object('nft_id', b.pid, 'name', b.name, 'overall', b.overall, 'positions', b.positions) order by b.overall desc, b.pid), '[]'::jsonb)
             from (select * from j where overall is not null order by overall desc, pid limit 10) b))
  into v_pool
  from j;

  if v_pool is not null and (v_pool->>'players')::integer > 0 then
    insert into mfl_unpulled_pool (id, summary, computed_at) values (true, v_pool, v_now)
    on conflict (id) do update set summary = excluded.summary, computed_at = excluded.computed_at;
  end if;

  return jsonb_build_object('squads_rated', v_squads, 'pool_players', coalesce((v_pool->>'players')::integer, 0), 'pool_unread', coalesce((v_pool->>'unread')::integer, 0));
end
$$;

create or replace function public.get_mfl_unpulled_pool()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select p.summary || jsonb_build_object('computed_at', p.computed_at) from mfl_unpulled_pool p where p.id
$$;

comment on function public.get_mfl_unpulled_pool() is
  'Players in MFL''s distribution account (not pulled yet) by rating band, as of the last squad census. NULL = not computed yet. What the account holds — not what any one Pack can contain.';

create or replace function public.get_mfl_squad_board(p_limit integer default 25)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with h as (
    select w.address, w.players, w.clubs, w.packs, w.checked_at, w.best_overall, w.top11_avg, w.rated_85_plus, w.rated_players, w.stats_at,
           (w.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d')
            or exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address)) as system,
           (w.address in ('0x6fec8986261ecf49')) as unranked
    from mfl_wallet_holdings w
    where w.players + w.clubs + w.packs > 0
  ), c as (
    select * from h where not system and not unranked
  )
  select jsonb_build_object(
    'holders', (select count(*) from c),
    'player_holders', (select count(*) from c where players > 0),
    'players', (select coalesce(sum(players), 0) from c),
    'clubs', (select coalesce(sum(clubs), 0) from c),
    'packs', (select coalesce(sum(packs), 0) from c),
    'system_players', (select coalesce(sum(players), 0) from h where system),
    'system_packs', (select coalesce(sum(packs), 0) from h where system),
    'unranked_players', (select coalesce(sum(players), 0) from h where unranked and not system),
    'unranked_accounts', (select count(*) from h where unranked and not system),
    'oldest_check', (select min(checked_at) from c),
    'newest_check', (select max(checked_at) from c),
    'stats_at', (select max(stats_at) from c),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'address', t.address, 'players', t.players, 'clubs', t.clubs, 'packs', t.packs,
              'best_overall', t.best_overall, 'top11_avg', t.top11_avg, 'rated_85_plus', t.rated_85_plus,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = t.address limit 1))
              order by t.players desc, t.clubs desc, t.address), '[]'::jsonb)
            from (select * from c where players > 0 order by players desc, clubs desc, address limit greatest(least(p_limit, 100), 1)) t),
    'strongest', (select coalesce(jsonb_agg(jsonb_build_object(
              'address', t.address, 'players', t.players, 'best_overall', t.best_overall, 'top11_avg', t.top11_avg, 'rated_85_plus', t.rated_85_plus,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = t.address limit 1))
              order by t.top11_avg desc, t.best_overall desc, t.address), '[]'::jsonb)
            from (select * from c where top11_avg is not null order by top11_avg desc, best_overall desc, address limit greatest(least(p_limit, 100), 1)) t)
  )
$$;

revoke execute on function public.mfl_refresh_squad_stats() from public, anon, authenticated;
grant execute on function public.mfl_refresh_squad_stats() to service_role;
revoke execute on function public.get_mfl_unpulled_pool() from public, anon, authenticated;
grant execute on function public.get_mfl_unpulled_pool() to service_role;
revoke execute on function public.get_mfl_squad_board(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_squad_board(integer) to service_role;
