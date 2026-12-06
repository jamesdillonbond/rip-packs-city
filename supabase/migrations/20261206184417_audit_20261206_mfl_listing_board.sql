-- audit_20261206_mfl_listing_board
--
-- The MFL "listed for less than similar Players sold for" board (/mfl/market), over the open
-- listings the Chrome reader's latest COMPLETE marketplace walk saw (20261206184050).
--
--  get_mfl_listings_status()  jsonb: the latest complete walk (when, how many listings, how many
--                             still open, how many with a known age) and the latest run of any
--                             kind — so the page can tell "no walk yet" / "walk too old" /
--                             "walk fine, nothing matches" apart.
--  get_mfl_listing_board(...) open listings joined to the SAME comparables the Player page uses:
--                             a fresh pull (delivered from a Pack in the last 90 days) against
--                             fresh-pull sales, any other Player against all sales
--                             (get_mfl_comp_ladder_fresh / get_mfl_comp_ladder, 30 days, transfers
--                             out). Only an EXACT rating + position-group match with at least
--                             p_min_comps sales is compared — the rating-only fallback the Player
--                             page uses is too loose to call a listing cheap.
--
-- anon-exec: revoked for both (service_role only): they read mfl_listings / mfl_player_api, which have no anon policy.
-- Revert: drop function public.get_mfl_listing_board(integer, integer, integer, integer, integer, integer); drop function public.get_mfl_listings_status(integer);

set local lock_timeout = '3s';

create or replace function public.get_mfl_listings_status(p_max_age_hours integer default 30)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with walk as (
    select r.id, r.finished_at, r.listings_seen
    from mfl_api_sync_runs r
    where r.listings_complete and r.finished_at is not null
    order by r.finished_at desc
    limit 1
  ), last_run as (
    select r.finished_at, r.listings_complete, r.note
    from mfl_api_sync_runs r
    where r.finished_at is not null
    order by r.finished_at desc
    limit 1
  ), open as (
    select count(*) as n, count(o.age) as with_age, min(o.price_usd) as min_price
    from get_mfl_open_listings(p_max_age_hours) o
  )
  select jsonb_build_object(
    'walk_finished_at', (select finished_at from walk),
    'walk_listings', (select listings_seen from walk),
    'walk_is_recent', coalesce((select finished_at >= now() - make_interval(hours => greatest(1, least(p_max_age_hours, 168))) from walk), false),
    'open', (select n from open),
    'open_with_age', (select with_age from open),
    'last_run_finished_at', (select finished_at from last_run),
    'last_run_complete', (select listings_complete from last_run)
  )
$$;

create or replace function public.get_mfl_listing_board(
  p_min_overall integer default null,
  p_max_overall integer default null,
  p_max_age integer default null,
  p_min_comps integer default 10,
  p_limit integer default 50,
  p_max_age_hours integer default 30
)
returns table(listing_id bigint, player_id bigint, name text, image_url text, overall integer, positions text[], position_group text,
              age integer, fresh boolean, price_usd numeric, listed_at timestamptz, seen_at timestamptz,
              comp_sales bigint, comp_p25_usd numeric, comp_p75_usd numeric, comp_median_usd numeric, price_to_p25 numeric,
              matched bigint)
language sql
stable
security invoker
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
  j as (
    select o.listing_id, o.player_id, o.name, o.image_url, o.overall, o.positions,
           mfl_position_group(o.positions) as position_group, o.age,
           (d.pid is not null) as fresh, o.price_usd, o.listed_at, o.seen_at,
           coalesce(f.sales, a.sales) as comp_sales,
           coalesce(f.p25_usd, a.p25_usd) as comp_p25_usd,
           coalesce(f.p75_usd, a.p75_usd) as comp_p75_usd,
           coalesce(f.median_usd, a.median_usd) as comp_median_usd
    from o
    left join d on d.pid = o.player_id
    -- fresh pull -> fresh-only comparables; anyone else -> all-sales comparables (compValueForPlayer)
    left join split f on d.pid is not null and f.fresh and f.overall = o.overall and f.position_group = mfl_position_group(o.positions)
    left join allc a on d.pid is null and a.overall = o.overall and a.position_group = mfl_position_group(o.positions)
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
         count(*) over () as matched
  from under u
  order by u.price_to_p25 asc, u.overall desc, u.listing_id
  limit greatest(1, least(p_limit, 200))
$$;

comment on function public.get_mfl_listing_board(integer, integer, integer, integer, integer, integer) is
  'Open MFL Player listings priced under the 25th percentile of what Players with the same rating + position group sold for (30 days, transfers out; fresh pulls against fresh-pull sales), cheapest relative to that first. matched = how many qualify before the limit.';

revoke execute on function public.get_mfl_listings_status(integer) from public, anon, authenticated;
revoke execute on function public.get_mfl_listing_board(integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_listings_status(integer) to service_role;
grant execute on function public.get_mfl_listing_board(integer, integer, integer, integer, integer, integer) to service_role;
