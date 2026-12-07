-- audit_20261206_mfl_player_facets
--
-- get_mfl_player_catalog (20261206234516) filtered flow_items in rating order. Measured on prod
-- 12-06 before any page used it: 63 ms unfiltered, but 5.5 s for "GK, age at mint ≤ 17" and 5.6 s
-- for page 100 of "ST rated ≤ 60" — a selective filter walks tens of thousands of wide rows
-- (traits jsonb) through the heap, cold. A browser filter must not cost that.
--
-- mfl_player_facets is the narrow copy the browser filters: id, rating, positions, age at mint
-- (~421k rows), ordered by (overall desc, nft_id). mfl_refresh_player_facets() rebuilds it from
-- flow_items after the daily catalog walk, writing only rows that changed; the browser then joins
-- flow_items for the names of the page it shows. So the browser's ratings are as of the last
-- refresh (the function returns when that was) — a Player's own page reads flow_items directly.
--
-- anon-exec: revoked (mfl_refresh_player_facets) — service_role only; a writer.
-- anon-exec: revoked (get_mfl_player_catalog) — service_role only, like every other flow_items reader.
-- Revert: re-apply get_mfl_player_catalog from 20261206234516; drop function public.mfl_refresh_player_facets(); drop table public.mfl_player_facets;

set local lock_timeout = '3s';

create table if not exists public.mfl_player_facets (
  nft_id bigint primary key,
  overall integer not null,
  positions text[],
  age_at_mint integer,
  refreshed_at timestamptz not null
);
create index if not exists mfl_player_facets_rating on public.mfl_player_facets (overall desc, nft_id);
alter table public.mfl_player_facets enable row level security;
revoke all on public.mfl_player_facets from anon, authenticated;

create or replace function public.mfl_refresh_player_facets()
returns jsonb
language plpgsql
security invoker
set search_path = public
set statement_timeout = '120s'
as $$
declare
  v_now timestamptz := now();
  v_seen bigint;
  v_written bigint;
begin
  select count(*) into v_seen
  from flow_items f
  where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.overall is not null;

  with up as (
    insert into mfl_player_facets (nft_id, overall, positions, age_at_mint, refreshed_at)
    select f.nft_id, f.overall, f.positions, (f.traits->>'ageAtMint')::integer, v_now
    from flow_items f
    where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.overall is not null
    on conflict (nft_id) do update
      set overall = excluded.overall, positions = excluded.positions, age_at_mint = excluded.age_at_mint, refreshed_at = excluded.refreshed_at
      where (mfl_player_facets.overall, mfl_player_facets.positions, mfl_player_facets.age_at_mint)
            is distinct from (excluded.overall, excluded.positions, excluded.age_at_mint)
    returning 1
  )
  select count(*) into v_written from up;

  return jsonb_build_object('players', v_seen, 'written', v_written, 'facets', (select count(*) from mfl_player_facets));
end
$$;

create or replace function public.get_mfl_player_catalog(
  p_min_overall integer default null, p_max_overall integer default null, p_position text default null,
  p_max_age_at_mint integer default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with page as (
    select x.nft_id, x.overall, x.positions, x.age_at_mint
    from mfl_player_facets x
    where (p_min_overall is null or x.overall >= p_min_overall)
      and (p_max_overall is null or x.overall <= p_max_overall)
      and (p_position is null or upper(p_position) = any (x.positions))
      and (p_max_age_at_mint is null or x.age_at_mint <= p_max_age_at_mint)
    order by x.overall desc, x.nft_id
    limit greatest(1, least(p_limit, 100)) + 1
    offset greatest(0, least(p_offset, 5000))
  ), numbered as (
    select p.*, row_number() over (order by p.overall desc, p.nft_id) as rn from page p
  )
  select jsonb_build_object(
    'has_more', (select count(*) from numbered) > greatest(1, least(p_limit, 100)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
               'nft_id', n.nft_id,
               'name', (select f.name from flow_items f where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = n.nft_id),
               'overall', n.overall, 'positions', n.positions, 'age_at_mint', n.age_at_mint,
               'holder', (select jsonb_build_object(
                            'address', w.address,
                            'username', (select u.username from wallet_usernames u where u.wallet_addr = w.address limit 1),
                            'kind', case
                              when w.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d') then 'mfl'
                              when w.address in ('0x6fec8986261ecf49') then 'unidentified'
                              when exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address) then 'system'
                              else 'collector' end)
                          from mfl_wallet_holdings w where w.player_ids @> array[n.nft_id] order by w.checked_at desc limit 1))
               order by n.rn), '[]'::jsonb)
             from numbered n where n.rn <= greatest(1, least(p_limit, 100))))
$$;

revoke execute on function public.mfl_refresh_player_facets() from public, anon, authenticated;
grant execute on function public.mfl_refresh_player_facets() to service_role;
revoke execute on function public.get_mfl_player_catalog(integer, integer, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_player_catalog(integer, integer, text, integer, integer, integer) to service_role;
