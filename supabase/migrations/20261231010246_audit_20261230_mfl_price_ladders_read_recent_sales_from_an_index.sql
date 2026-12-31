-- The three MFL price ladders (get_mfl_comp_ladder, get_mfl_comp_ladder_fresh, get_mfl_fresh_age_ladder) each read the last
-- 30 days of resales through the table: about 6,300 blocks for 7,058 sales on 2026-12-30, spread over most of its 5,785
-- pages. They price every MFL Player page and the Market's listings panel (6.4 s cold), and the hourly job that stores
-- them ran past its 20 s bound at 2:37 PM PT 12-30.
--   1. An index that holds every column they read, for the sales they count. The table is insert-only, a few hundred rows a day.
--   2. The table is vacuumed after 1,000 inserts. At the default (20 % of the table) it was last vacuumed 2026-11-28, so no
--      recent page was marked all-visible and an index-only scan would still have gone to the table for the recent rows.
--   3. get_mfl_fresh_age_ladder takes age at mint from mfl_player_facets, the narrow copy the Player browser filters
--      (equal to flow_items for all 423,919 Players on 12-30; age at mint never changes). A Player minted since the copy's
--      daily refresh is still read from flow_items. Same 950 rows as the old body over five windows before the apply.
-- anon-exec: unchanged (get_mfl_fresh_age_ladder) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- Revert: DROP INDEX public.flow_item_sales_ladder_idx; ALTER TABLE public.flow_item_sales RESET (autovacuum_vacuum_insert_threshold,
--         autovacuum_vacuum_insert_scale_factor); the function as in 20261206234516_audit_20261206_mfl_risers_catalog_browser_age_comps.sql.
SET LOCAL lock_timeout = '3s';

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

ALTER TABLE public.flow_item_sales SET (autovacuum_vacuum_insert_threshold = 1000, autovacuum_vacuum_insert_scale_factor = 0);

CREATE INDEX IF NOT EXISTS flow_item_sales_ladder_idx ON public.flow_item_sales (collection_id, kind, sold_at)
  INCLUDE (nft_id, price_usd, overall_at_sale, positions_at_sale)
  WHERE NOT is_primary AND overall_at_sale IS NOT NULL AND price_usd > 0.02;
