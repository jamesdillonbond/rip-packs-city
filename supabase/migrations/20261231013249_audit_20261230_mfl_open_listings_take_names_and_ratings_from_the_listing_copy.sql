-- get_mfl_open_listings looked up each open listing's name, rating, positions and art in flow_items: about 1,600 single-row
-- reads spread over 1,563 wide pages, the largest cold part left of the Market's listings panel (it passed its 8 s bound
-- again at 5:08 PM PT 12-30, after 20261231010246). mfl_open_listings_cache (83 pages) already holds those values for the
-- same listings, written within 20 minutes of each complete marketplace read.
--   * A listing takes them from the copy only when the copy was written for the SAME marketplace read, holds a rating and
--     art, and no rating change was logged for the Player since an hour before it was written. Otherwise flow_items is
--     read as before. The copy's own refresh runs on a NEW marketplace read, so it always reads flow_items, never itself.
--   * Equal for all 1,631 open listings in every field on production before the apply. What can now lag, until the next
--     marketplace read (twice a day): a changed name, position list or image with no rating change.
--   * WHICH listings are open is decided exactly as before.
-- get_mfl_listing_board_v2: age at mint comes from mfl_player_facets (flow_items for a Player that copy does not hold), and
-- only for fresh pulls, the only rows it is used for.
-- anon-exec: unchanged (get_mfl_open_listings) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (get_mfl_listing_board_v2) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- Revert: get_mfl_open_listings as in 20261206192207_audit_20261206_mfl_listings_three_day_census.sql;
--         get_mfl_listing_board_v2 as in 20261206234516_audit_20261206_mfl_risers_catalog_browser_age_comps.sql.
CREATE OR REPLACE FUNCTION public.get_mfl_open_listings(p_max_age_hours integer DEFAULT 30)
 RETURNS TABLE(listing_id bigint, player_id bigint, price_usd numeric, seller_address text, listed_at timestamp with time zone, seen_at timestamp with time zone, walk_finished_at timestamp with time zone, walk_listings integer, age integer, name text, overall integer, positions text[], image_url text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with walk as (
    -- The latest COMPLETE walk, and only while it is recent: an older walk is not "now".
    select r.id, r.started_at, r.finished_at, r.listings_seen
    from mfl_api_sync_runs r
    where r.listings_complete and r.finished_at is not null
    order by r.finished_at desc
    limit 1
  )
  select l.listing_id, l.player_id, l.price_usd, l.seller_address, l.listed_at,
         l.last_seen_at, w.finished_at, w.listings_seen,
         a.age, coalesce(c.name, i.name, a.name), coalesce(c.overall, i.overall, a.overall),
         coalesce(c.positions, i.positions, a.positions), coalesce(c.image_url, i.image_url)
  from walk w
  join mfl_listings l on l.complete_run_id = w.id
  left join mfl_player_api a on a.player_id = l.player_id
  -- The small copy, only when it was written for THIS walk and the Player's rating has not changed since.
  left join mfl_open_listings_cache c on c.listing_id = l.listing_id and c.walk_finished_at = w.finished_at
    and c.overall is not null and c.image_url is not null
    and not exists (
      select 1 from mfl_player_rating_changes rc
      where rc.player_id = l.player_id and rc.seen_at >= c.cached_at - interval '1 hour'
    )
  -- LIMIT 1 keeps this a subquery, so a listing the copy answers never touches flow_items.
  left join lateral (
    select fi.name, fi.overall, fi.positions, fi.image_url
    from flow_items fi
    where c.listing_id is null
      and fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = l.player_id
    limit 1
  ) i on true
  where w.finished_at >= now() - make_interval(hours => greatest(1, least(p_max_age_hours, 168)))
    -- The census covers listings created in the 3 days before the walk began (the reader walks
    -- newest-first and stops there: MFL_LISTING_HORIZON_DAYS). Older rows a walk happened to see
    -- are outside it - RPC cannot say they are all there.
    and l.listed_at >= w.started_at - interval '3 days'
    -- Sold since the walk saw it (the sales lane runs every 10 minutes): no longer listed.
    and not exists (
      select 1 from flow_item_sales s
      where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player'
        and s.nft_id = l.player_id and s.sold_at > l.last_seen_at
    )
$function$;

CREATE OR REPLACE FUNCTION public.get_mfl_listing_board_v2(p_min_overall integer DEFAULT NULL::integer, p_max_overall integer DEFAULT NULL::integer, p_max_age integer DEFAULT NULL::integer, p_min_comps integer DEFAULT 10, p_limit integer DEFAULT 50, p_max_age_hours integer DEFAULT 30)
 RETURNS TABLE(listing_id bigint, player_id bigint, name text, image_url text, overall integer, positions text[], position_group text, age integer, fresh boolean, price_usd numeric, listed_at timestamp with time zone, seen_at timestamp with time zone, comp_sales bigint, comp_p25_usd numeric, comp_p75_usd numeric, comp_median_usd numeric, price_to_p25 numeric, matched bigint, comp_basis text, age_multiplier numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with d as materialized (
    select distinct pid
    from mfl_player_deliveries dl
    cross join lateral unnest(dl.player_ids) as pid
    where dl.delivered_at >= now() - interval '90 days'
  ),
  o as materialized (
    select ol.*, d.pid,
           -- Only a fresh pull is priced by age at mint. The narrow copy first; flow_items for a Player it does not hold yet.
           case when d.pid is not null then coalesce(
             (select fc.age_at_mint from mfl_player_facets fc where fc.nft_id = ol.player_id),
             (select (fi.traits->>'ageAtMint')::integer from flow_items fi
              where fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = ol.player_id)
           ) end as age_at_mint
    from get_mfl_open_listings(p_max_age_hours) ol
    left join d on d.pid = ol.player_id
  ),
  split as materialized (select * from get_mfl_comp_ladder_fresh(30, 90)),
  allc as materialized (select * from get_mfl_comp_ladder(30)),
  agec as materialized (select * from get_mfl_fresh_age_ladder(30, 90)),
  -- downward only, and only on 20+ sales (see the header's backtest)
  mult as materialized (select m.age_band, m.multiplier from mfl_age_multipliers m where m.multiplier is not null and m.multiplier < 1 and m.sales >= 20),
  j as (
    select o.listing_id, o.player_id, o.name, o.image_url, o.overall, o.positions,
           mfl_position_group(o.positions) as position_group, o.age,
           (o.pid is not null) as fresh, o.price_usd, o.listed_at, o.seen_at,
           -- a fresh pull: rating × age at mint when that row is deep enough, else rating × position
           case when o.pid is not null and g.sales >= greatest(3, p_min_comps) then g.sales else coalesce(f.sales, a.sales) end as comp_sales,
           case when o.pid is not null and g.sales >= greatest(3, p_min_comps) then g.p25_usd else coalesce(f.p25_usd, round(a.p25_usd * coalesce(m.multiplier, 1), 2)) end as comp_p25_usd,
           case when o.pid is not null and g.sales >= greatest(3, p_min_comps) then g.p75_usd else coalesce(f.p75_usd, round(a.p75_usd * coalesce(m.multiplier, 1), 2)) end as comp_p75_usd,
           case when o.pid is not null and g.sales >= greatest(3, p_min_comps) then g.median_usd else coalesce(f.median_usd, round(a.median_usd * coalesce(m.multiplier, 1), 2)) end as comp_median_usd,
           case when o.pid is not null and g.sales >= greatest(3, p_min_comps) then 'fresh_rating_and_age'
                when o.pid is not null then 'fresh_rating_and_position'
                when m.multiplier is not null then 'rating_and_position_age_adjusted'
                else 'rating_and_position' end as comp_basis,
           case when o.pid is null then m.multiplier end as age_multiplier
    from o
    left join agec g on o.pid is not null and g.overall = o.overall and g.age_band = mfl_age_at_mint_band(o.age_at_mint)
    left join split f on o.pid is not null and f.fresh and f.overall = o.overall and f.position_group = mfl_position_group(o.positions)
    left join allc a on o.pid is null and a.overall = o.overall and a.position_group = mfl_position_group(o.positions)
    left join mult m on o.pid is null and m.age_band = mfl_current_age_band(o.age)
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
$function$;
