-- audit_20261206_mfl_listings_three_day_census
--
-- The first reader run (2026-12-06 11:14 AM PT) walked 105 pages of /listings and had only reached
-- listings made 3 days earlier (3,587 open). MFL's whole listing book is tens of thousands of
-- rows - about an hour at the pace the endpoint tolerates - so a "complete walk of everything" would
-- never complete and the board would never publish. The census is therefore bounded: listings
-- made in the 3 days before the walk began. The reader walks newest-first and reports the walk
-- complete when it reaches an older listing (lib/flow-items/mfl-api-reader.ts,
-- MFL_LISTING_HORIZON_DAYS; a test pins the two numbers together). Rows older than the horizon that
-- a walk happened to see are NOT published: RPC cannot say all of them are there.
--
-- anon-exec: unchanged ACL (CREATE OR REPLACE keeps it) — get_mfl_open_listings stays service_role only, as in 20261206184050.
-- Revert: re-apply get_mfl_open_listings from 20261206184050.

set local lock_timeout = '3s';

create or replace function public.get_mfl_open_listings(p_max_age_hours integer default 30)
returns table(listing_id bigint, player_id bigint, price_usd numeric, seller_address text, listed_at timestamptz,
              seen_at timestamptz, walk_finished_at timestamptz, walk_listings integer,
              age integer, name text, overall integer, positions text[], image_url text)
language sql
stable
security invoker
set search_path = public
as $$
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
         a.age, coalesce(i.name, a.name), coalesce(i.overall, a.overall), coalesce(i.positions, a.positions), i.image_url
  from walk w
  join mfl_listings l on l.complete_run_id = w.id
  left join mfl_player_api a on a.player_id = l.player_id
  left join flow_items i on i.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and i.kind = 'player' and i.nft_id = l.player_id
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
$$;

comment on function public.get_mfl_open_listings(integer) is
  'MFL Player listings created in the 3 days before the latest COMPLETE marketplace walk began and seen by it, if it finished within p_max_age_hours, minus Players sold since. No complete recent walk -> no rows (the page says listings are unavailable, never "nothing listed").';
