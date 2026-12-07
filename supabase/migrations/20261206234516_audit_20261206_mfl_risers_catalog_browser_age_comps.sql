-- audit_20261206_mfl_risers_catalog_browser_age_comps
--
-- Four readers built on the 12-06 Player catalog (every Player's traits) and MFL API ages.
--
-- 1. RISERS. mfl_player_rating_changes logged 7,267 rating changes in the first catalog walk: all
--    upward, 7,211 of them +1, every one against a value RPC had read ~7.5 days earlier (the 11-29
--    go-live read). Players progress; this is the week's progression. get_mfl_rating_risers keeps
--    only changes whose old value was read within 10 days of the change being seen, so "rose
--    between A and B" is a bounded statement, never "rose since some read months ago".
-- 2. CATALOG BROWSER. get_mfl_player_catalog pages every Player by rating with position and
--    age-at-mint filters, and says who holds each (one GIN probe a row).
-- 3. AGE-AWARE COMPARABLES FOR FRESH PULLS. Walk-forward backtest, fresh sales 10-15 → 12-06,
--    comparables from the 30 days before each sale, 2,504 sales priced by both:
--        rating × position (today)   p10–p90 hit 72.2 %  width 2.19× median  Σsold÷Σmean 0.89  median abs err 50 %
--        rating × age-at-mint band   p10–p90 hit 72.6 %  width 1.26× median  Σsold÷Σmean 0.98  median abs err 33 %
--    Same hit rate from a range 42 % narrower; aged ≤ 18 at mint went from Σ 2.97 to 0.98.
--    get_mfl_fresh_age_ladder is that ladder (bands ≤18 · 19–21 · 22–24 · 25–27 · 28+).
-- 4. AGE ADJUSTMENT FOR OTHER PLAYERS, DOWNWARD ONLY. Non-fresh sales of Players whose current age
--    RPC has read from MFL (348 test sales, 11-08 → 12-06; multipliers fit on 10-01 → 11-07; a
--    selected sample — Players listed in the last days):
--        age 32+   sold under the unadjusted p25 71.2 % of the time → 15.1 % with ×0.31
--        age 23–25 sold under the ADJUSTED p25 51.2 % of the time with ×2.5 (unadjusted 7.0 %)
--    A multiplier below 1 removes false bargains; one above 1 creates them. So mfl_age_multipliers
--    stores every band's median ratio, and readers apply one only when it is BELOW 1 and rests on
--    20+ sales. Rebuilt by mfl_refresh_age_multipliers() (daily, from the catalog walk).
--    get_mfl_listing_board_v2 = get_mfl_listing_board + both age rules + which basis priced a row.
--
-- anon-exec: revoked (get_mfl_rating_risers) — service_role only; it reads mfl_player_rating_changes, which has no anon policy.
-- anon-exec: revoked (get_mfl_player_rating_change) — service_role only; same table.
-- anon-exec: revoked (get_mfl_player_catalog) — service_role only, like every other flow_items reader.
-- anon-exec: revoked (get_mfl_fresh_age_ladder) — service_role only, like get_mfl_comp_ladder_fresh's callers.
-- anon-exec: revoked (mfl_refresh_age_multipliers) — service_role only; a writer.
-- anon-exec: revoked (get_mfl_age_multipliers) — service_role only; it reads mfl_age_multipliers, which has no anon policy.
-- anon-exec: revoked (get_mfl_listing_board_v2) — service_role only, like get_mfl_listing_board.
-- anon-exec: granted (mfl_age_at_mint_band) — pure arithmetic on its argument, reads no table.
-- anon-exec: granted (mfl_current_age_band) — pure arithmetic on its argument, reads no table.
-- Revert: drop function public.get_mfl_listing_board_v2(integer, integer, integer, integer, integer, integer); drop function public.get_mfl_age_multipliers();
--         drop function public.mfl_refresh_age_multipliers(); drop table public.mfl_age_multipliers; drop function public.get_mfl_fresh_age_ladder(integer, integer);
--         drop function public.get_mfl_player_catalog(integer, integer, text, integer, integer, integer); drop function public.get_mfl_player_rating_change(bigint);
--         drop function public.get_mfl_rating_risers(integer, integer); drop function public.mfl_current_age_band(integer); drop function public.mfl_age_at_mint_band(integer);

set local lock_timeout = '3s';

create or replace function public.mfl_age_at_mint_band(p_age integer)
returns integer language sql immutable parallel safe
as $$ select case when p_age is null then null when p_age <= 18 then 1 when p_age <= 21 then 2 when p_age <= 24 then 3 when p_age <= 27 then 4 else 5 end $$;

create or replace function public.mfl_current_age_band(p_age integer)
returns integer language sql immutable parallel safe
as $$ select case when p_age is null then null when p_age <= 22 then 1 when p_age <= 25 then 2 when p_age <= 28 then 3 when p_age <= 31 then 4 else 5 end $$;

-- 1 · risers ---------------------------------------------------------------------------------
create or replace function public.get_mfl_rating_risers(p_days integer default 8, p_limit integer default 20)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with c as (
    select distinct on (c.player_id) c.player_id, c.old_overall, c.new_overall, c.old_read_at, c.seen_at
    from mfl_player_rating_changes c
    where c.seen_at >= now() - make_interval(days => greatest(1, least(p_days, 60)))
      and c.old_read_at is not null
      and c.old_read_at >= c.seen_at - interval '10 days'
    order by c.player_id, c.seen_at desc
  )
  select jsonb_build_object(
    'players_risen', (select count(*) from c where new_overall > old_overall),
    'players_fallen', (select count(*) from c where new_overall < old_overall),
    'window_from', (select min(old_read_at) from c),
    'window_to', (select max(seen_at) from c),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
               'player_id', t.player_id, 'name', f.name, 'positions', f.positions,
               'old_overall', t.old_overall, 'new_overall', t.new_overall,
               'old_read_at', t.old_read_at, 'seen_at', t.seen_at)
               order by (t.new_overall - t.old_overall) desc, t.new_overall desc, t.player_id), '[]'::jsonb)
             from (select * from c where new_overall > old_overall
                   order by (new_overall - old_overall) desc, new_overall desc, player_id
                   limit greatest(1, least(p_limit, 100))) t
             left join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = t.player_id))
$$;

create or replace function public.get_mfl_player_rating_change(p_player_id bigint)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object('old_overall', c.old_overall, 'new_overall', c.new_overall, 'old_read_at', c.old_read_at, 'seen_at', c.seen_at)
  from mfl_player_rating_changes c
  where c.player_id = p_player_id and c.old_read_at is not null and c.old_read_at >= c.seen_at - interval '10 days'
  order by c.seen_at desc
  limit 1
$$;

-- 2 · catalog browser --------------------------------------------------------------------------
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
    select f.nft_id, f.name, f.overall, f.positions, (f.traits->>'ageAtMint')::integer as age_at_mint, f.image_url
    from flow_items f
    where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.overall is not null
      and (p_min_overall is null or f.overall >= p_min_overall)
      and (p_max_overall is null or f.overall <= p_max_overall)
      and (p_position is null or upper(p_position) = any (f.positions))
      and (p_max_age_at_mint is null or (f.traits->>'ageAtMint')::integer <= p_max_age_at_mint)
    order by f.overall desc, f.nft_id
    limit greatest(1, least(p_limit, 100)) + 1
    offset greatest(0, least(p_offset, 5000))
  ), numbered as (
    select p.*, row_number() over (order by p.overall desc, p.nft_id) as rn from page p
  )
  select jsonb_build_object(
    'has_more', (select count(*) from numbered) > greatest(1, least(p_limit, 100)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
               'nft_id', n.nft_id, 'name', n.name, 'overall', n.overall, 'positions', n.positions,
               'age_at_mint', n.age_at_mint, 'image_url', n.image_url,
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

-- 3 · fresh pulls by rating × age at mint ------------------------------------------------------
create or replace function public.get_mfl_fresh_age_ladder(p_days integer default 30, p_fresh_days integer default 90)
returns table(overall integer, age_band integer, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, last_sale_at timestamptz, mean_usd numeric, p10_usd numeric, p90_usd numeric)
language sql
stable
set search_path = public
as $$
  with s as materialized (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and s.kind = 'player'
      and not s.is_primary
      and s.overall_at_sale is not null
      and s.price_usd > 0.02
      and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ),
  d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at
    from mfl_player_deliveries d
    where d.delivered_at >= now() - make_interval(days => greatest(1, least(p_days, 365)) + greatest(1, least(p_fresh_days, 365)))
  ),
  f as (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale
    from s join d on d.pid = s.nft_id
    where d.delivered_at between s.sold_at - make_interval(days => greatest(1, least(p_fresh_days, 365))) and s.sold_at
    group by s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale
  ),
  a as (
    select f.*, public.mfl_age_at_mint_band((fi.traits->>'ageAtMint')::integer) as age_band
    from f join flow_items fi on fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = f.nft_id
  )
  select a.overall_at_sale, a.age_band, count(*),
         round((percentile_cont(0.5) within group (order by a.price_usd))::numeric, 2),
         round((percentile_cont(0.25) within group (order by a.price_usd))::numeric, 2),
         round((percentile_cont(0.75) within group (order by a.price_usd))::numeric, 2),
         max(a.sold_at),
         round(avg(a.price_usd), 2),
         round((percentile_cont(0.10) within group (order by a.price_usd))::numeric, 2),
         round((percentile_cont(0.90) within group (order by a.price_usd))::numeric, 2)
  from a
  where a.age_band is not null
  group by 1, 2
$$;

-- 4 · age multipliers (stored; applied by readers only when < 1 and sales >= 20) ---------------
create table if not exists public.mfl_age_multipliers (
  age_band integer primary key,
  sales integer not null,
  multiplier numeric(6,3),
  computed_at timestamptz not null
);
alter table public.mfl_age_multipliers enable row level security;
revoke all on public.mfl_age_multipliers from anon, authenticated;

create or replace function public.mfl_refresh_age_multipliers()
returns jsonb
language plpgsql
security invoker
set search_path = public
set statement_timeout = '90s'
as $$
declare
  v_now timestamptz := now();
  v_bands integer;
  v_sales bigint;
begin
  with s as materialized (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale as overall, public.mfl_position_group(s.positions_at_sale) as grp
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player' and not s.is_primary
      and s.overall_at_sale is not null and s.price_usd > 0.02 and s.sold_at >= v_now - interval '105 days'
  ), d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at from mfl_player_deliveries d where d.delivered_at >= v_now - interval '170 days'
  ), t as (
    -- the sales to learn from: last 75 days, NOT a fresh pull, current age read from MFL
    select s.*, public.mfl_current_age_band(a.age) as age_band
    from s join mfl_player_api a on a.player_id = s.nft_id and a.age is not null
    where s.sold_at >= v_now - interval '75 days'
      and not exists (select 1 from d where d.pid = s.nft_id and d.delivered_at between s.sold_at - interval '90 days' and s.sold_at)
  ), r as (
    select t.age_band, t.price_usd / b.med as ratio
    from t
    cross join lateral (
      select count(*) as n, percentile_cont(0.5) within group (order by c.price_usd) as med
      from s c
      where c.overall = t.overall and c.grp is not distinct from t.grp
        and c.sold_at >= t.sold_at - interval '30 days' and c.sold_at < t.sold_at
    ) b
    where b.n >= 3 and b.med > 0
  ), agg as (
    select age_band, count(*)::integer as sales, round((percentile_cont(0.5) within group (order by ratio))::numeric, 3) as multiplier
    from r group by age_band
  ), up as (
    insert into mfl_age_multipliers (age_band, sales, multiplier, computed_at)
    select age_band, sales, multiplier, v_now from agg
    on conflict (age_band) do update set sales = excluded.sales, multiplier = excluded.multiplier, computed_at = excluded.computed_at
    returning sales
  )
  select count(*), coalesce(sum(sales), 0) into v_bands, v_sales from up;

  -- A band with no sale to learn from this time keeps no stale multiplier.
  if v_sales > 0 then
    update mfl_age_multipliers set sales = 0, multiplier = null, computed_at = v_now where computed_at < v_now;
  end if;

  return jsonb_build_object('bands', v_bands, 'sales', v_sales);
end
$$;

create or replace function public.get_mfl_age_multipliers()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('age_band', m.age_band, 'sales', m.sales, 'multiplier', m.multiplier, 'computed_at', m.computed_at) order by m.age_band), '[]'::jsonb)
  from mfl_age_multipliers m
$$;

-- 5 · the listings board with both age rules ---------------------------------------------------
create or replace function public.get_mfl_listing_board_v2(p_min_overall integer default null, p_max_overall integer default null, p_max_age integer default null, p_min_comps integer default 10, p_limit integer default 50, p_max_age_hours integer default 30)
returns table(listing_id bigint, player_id bigint, name text, image_url text, overall integer, positions text[], position_group text, age integer, fresh boolean, price_usd numeric, listed_at timestamptz, seen_at timestamptz, comp_sales bigint, comp_p25_usd numeric, comp_p75_usd numeric, comp_median_usd numeric, price_to_p25 numeric, matched bigint, comp_basis text, age_multiplier numeric)
language sql
stable
set search_path = public
as $$
  with o as materialized (
    select * from get_mfl_open_listings(p_max_age_hours)
  ),
  d as materialized (
    select distinct pid
    from mfl_player_deliveries dl
    cross join lateral unnest(dl.player_ids) as pid
    where dl.delivered_at >= now() - interval '90 days'
  ),
  split as materialized (select * from get_mfl_comp_ladder_fresh(30, 90)),
  allc as materialized (select * from get_mfl_comp_ladder(30)),
  agec as materialized (select * from get_mfl_fresh_age_ladder(30, 90)),
  -- downward only, and only on 20+ sales (see the header's backtest)
  mult as materialized (select m.age_band, m.multiplier from mfl_age_multipliers m where m.multiplier is not null and m.multiplier < 1 and m.sales >= 20),
  j as (
    select o.listing_id, o.player_id, o.name, o.image_url, o.overall, o.positions,
           mfl_position_group(o.positions) as position_group, o.age,
           (d.pid is not null) as fresh, o.price_usd, o.listed_at, o.seen_at,
           -- a fresh pull: rating × age at mint when that row is deep enough, else rating × position
           case when d.pid is not null and g.sales >= greatest(3, p_min_comps) then g.sales else coalesce(f.sales, a.sales) end as comp_sales,
           case when d.pid is not null and g.sales >= greatest(3, p_min_comps) then g.p25_usd else coalesce(f.p25_usd, round(a.p25_usd * coalesce(m.multiplier, 1), 2)) end as comp_p25_usd,
           case when d.pid is not null and g.sales >= greatest(3, p_min_comps) then g.p75_usd else coalesce(f.p75_usd, round(a.p75_usd * coalesce(m.multiplier, 1), 2)) end as comp_p75_usd,
           case when d.pid is not null and g.sales >= greatest(3, p_min_comps) then g.median_usd else coalesce(f.median_usd, round(a.median_usd * coalesce(m.multiplier, 1), 2)) end as comp_median_usd,
           case when d.pid is not null and g.sales >= greatest(3, p_min_comps) then 'fresh_rating_and_age'
                when d.pid is not null then 'fresh_rating_and_position'
                when m.multiplier is not null then 'rating_and_position_age_adjusted'
                else 'rating_and_position' end as comp_basis,
           case when d.pid is null then m.multiplier end as age_multiplier
    from o
    left join d on d.pid = o.player_id
    left join flow_items fi on fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = o.player_id
    left join agec g on d.pid is not null and g.overall = o.overall and g.age_band = mfl_age_at_mint_band((fi.traits->>'ageAtMint')::integer)
    left join split f on d.pid is not null and f.fresh and f.overall = o.overall and f.position_group = mfl_position_group(o.positions)
    left join allc a on d.pid is null and a.overall = o.overall and a.position_group = mfl_position_group(o.positions)
    left join mult m on d.pid is null and m.age_band = mfl_current_age_band(o.age)
    where o.overall is not null
      and (p_min_overall is null or o.overall >= p_min_overall)
      and (p_max_overall is null or o.overall <= p_max_overall)
      -- An age filter keeps only listings whose age is KNOWN and within it.
      and (p_max_age is null or o.age <= p_max_age)
  ),
  under as (
    select j.*, round(j.price_usd / nullif(j.comp_p25_usd, 0), 3) as price_to_p25
    from j
    where j.comp_sales >= greatest(3, p_min_comps)
      and j.comp_p25_usd > 0
      and j.price_usd < j.comp_p25_usd
  )
  select u.listing_id, u.player_id, u.name, u.image_url, u.overall, u.positions, u.position_group, u.age, u.fresh,
         u.price_usd, u.listed_at, u.seen_at, u.comp_sales, u.comp_p25_usd, u.comp_p75_usd, u.comp_median_usd, u.price_to_p25,
         count(*) over () as matched, u.comp_basis, u.age_multiplier
  from under u
  order by u.price_to_p25 asc, u.overall desc, u.listing_id
  limit greatest(1, least(p_limit, 200))
$$;

revoke execute on function public.get_mfl_rating_risers(integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_rating_risers(integer, integer) to service_role;
revoke execute on function public.get_mfl_player_rating_change(bigint) from public, anon, authenticated;
grant execute on function public.get_mfl_player_rating_change(bigint) to service_role;
revoke execute on function public.get_mfl_player_catalog(integer, integer, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_player_catalog(integer, integer, text, integer, integer, integer) to service_role;
revoke execute on function public.get_mfl_fresh_age_ladder(integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_fresh_age_ladder(integer, integer) to service_role;
revoke execute on function public.mfl_refresh_age_multipliers() from public, anon, authenticated;
grant execute on function public.mfl_refresh_age_multipliers() to service_role;
revoke execute on function public.get_mfl_age_multipliers() from public, anon, authenticated;
grant execute on function public.get_mfl_age_multipliers() to service_role;
revoke execute on function public.get_mfl_listing_board_v2(integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_listing_board_v2(integer, integer, integer, integer, integer, integer) to service_role;
