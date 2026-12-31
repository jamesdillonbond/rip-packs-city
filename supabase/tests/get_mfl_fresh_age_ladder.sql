-- DB invariant: the MFL "fresh pull" price ladder by rating and age at mint (2026-12-30).
--   public.get_mfl_fresh_age_ladder(integer, integer)
-- Since 12-30 it takes age at mint from the narrow mfl_player_facets and reads flow_items only for a Player that copy
-- does not hold yet. Claims it must keep:
--   1. THE CORE ONE. For every window it answers exactly as the body it replaced (kept beside it as
--      ref_mfl_fresh_age_ladder, literal from 20261206234516).
--   2. A Player minted since the copy's daily refresh is still priced, by the age flow_items gives.
--   3. A Player with no age anywhere, a primary sale, a sale under 3 cents, a sale before the delivery and another
--      collection's sale are left out.
--
-- public.get_mfl_fresh_age_ladder below is VERBATIM from
-- supabase/migrations/20261231010246_audit_20261230_mfl_price_ladders_read_recent_sales_from_an_index.sql
-- (__tests__/db-invariants-drift-guard.test.ts fails CI on drift).

BEGIN;

create table public.flow_items (collection_id uuid not null, kind text not null, nft_id bigint not null, traits jsonb, primary key (collection_id, kind, nft_id));
create table public.flow_item_sales (collection_id uuid not null, kind text not null, nft_id bigint not null, price_usd numeric, is_primary boolean not null default false, sold_at timestamptz not null, overall_at_sale integer, positions_at_sale text[]);
create table public.mfl_player_deliveries (player_ids bigint[], delivered_at timestamptz not null);
create table public.mfl_player_facets (nft_id bigint primary key, overall integer not null, positions text[], age_at_mint integer, refreshed_at timestamptz not null);

create or replace function public.mfl_age_at_mint_band(p_age integer)
returns integer language sql immutable parallel safe
as $$ select case when p_age is null then null when p_age <= 18 then 1 when p_age <= 21 then 2 when p_age <= 24 then 3 when p_age <= 27 then 4 else 5 end $$;

CREATE OR REPLACE FUNCTION public.get_mfl_fresh_age_ladder(p_days integer DEFAULT 30, p_fresh_days integer DEFAULT 90)
 RETURNS TABLE(overall integer, age_band integer, sales bigint, median_usd numeric, p25_usd numeric, p75_usd numeric, last_sale_at timestamp with time zone, mean_usd numeric, p10_usd numeric, p90_usd numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
  g as materialized (
    -- mfl_player_facets is the narrow daily copy; a Player it does not hold yet is read from flow_items.
    select f.*, coalesce(fc.age_at_mint, (
             select (fi.traits->>'ageAtMint')::integer from flow_items fi
             where fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = f.nft_id
           )) as age_at_mint
    from f left join mfl_player_facets fc on fc.nft_id = f.nft_id
  ),
  a as (
    select g.*, public.mfl_age_at_mint_band(g.age_at_mint) as age_band from g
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
$function$;

create or replace function public.ref_mfl_fresh_age_ladder(p_days integer default 30, p_fresh_days integer default 90)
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

-- 200 Players on five ages and four ratings; every 7th is not in the facets copy yet, every 11th is there without an age.
insert into flow_items select '46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', g, jsonb_build_object('ageAtMint', (17 + 3 * (g % 5))::text) from generate_series(1, 200) g;
insert into mfl_player_facets select g, 60, array['ST'], case when g % 11 = 0 then null else 17 + 3 * (g % 5) end, now() from generate_series(1, 200) g where g % 7 <> 0;
insert into mfl_player_deliveries select array[g, g + 100], now() - make_interval(days => 5 + g) from generate_series(1, 100) g;
insert into flow_item_sales select '46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', g, 1 + g * 0.37, false, now() - make_interval(days => g % 40), 50 + g % 4, array['ST'] from generate_series(1, 200) g;
-- By hand, on ratings nothing else uses. 901: not in the copy. 902: no age anywhere. 903: one good sale beside four that do not count.
insert into flow_items values ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 901, '{"ageAtMint": "17"}'), ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 902, '{}'), ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 903, '{"ageAtMint": "30"}');
insert into mfl_player_facets values (903, 93, null, 30, now());
insert into mfl_player_deliveries values (array[901, 902, 903], now() - interval '10 days');
insert into flow_item_sales values
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 901, 8, false, now() - interval '1 day', 91, null),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 902, 9, false, now() - interval '1 day', 92, null),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 903, 7, false, now() - interval '1 day', 93, null),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 903, 70, true, now() - interval '2 days', 93, null),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 903, 0.02, false, now() - interval '3 days', 93, null),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 903, 71, false, now() - interval '11 days', 93, null),
  ('00000000-0000-0000-0000-0000000000aa', 'player', 903, 72, false, now() - interval '1 day', 93, null);

select _assert((select count(*) = 5 and bool_and(n > 0 and d = 0) from (values (30, 90), (30, 30), (7, 90), (90, 90), (365, 365)) w(a, b)
  cross join lateral (select count(*) n from ref_mfl_fresh_age_ladder(w.a, w.b)) r
  cross join lateral (select count(*) d from ((select * from ref_mfl_fresh_age_ladder(w.a, w.b) except select * from get_mfl_fresh_age_ladder(w.a, w.b)) union all (select * from get_mfl_fresh_age_ladder(w.a, w.b) except select * from ref_mfl_fresh_age_ladder(w.a, w.b))) x) q), 'A1 same rows as the replaced body, five windows, none empty');
select _assert((select count(*) = 1 and min(age_band) = 1 and min(sales) = 1 and min(median_usd) = 8 from get_mfl_fresh_age_ladder(30, 90) where overall = 91), 'B1 a Player the copy does not hold yet is priced by the age flow_items gives');
select _assert((select count(*) = 0 from get_mfl_fresh_age_ladder(30, 90) where overall = 92), 'B2 no age anywhere: left out');
select _assert((select count(*) = 1 and min(age_band) = 5 and min(sales) = 1 and min(median_usd) = 7 from get_mfl_fresh_age_ladder(30, 90) where overall = 93), 'B3 only the resale after the delivery counts');

DO $$ BEGIN RAISE NOTICE '✓ get_mfl_fresh_age_ladder: same prices as the body it replaced, and a Player newer than the narrow copy is still priced'; END $$;

ROLLBACK;
