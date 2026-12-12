-- audit_20261211_mfl_similar_listings
--
-- MFL Player pages: "Listed now" — the cheapest open listings of Players with the same rating and
-- position group, and whether THIS Player is listed (2026-12-11). The edition pages' listings
-- section, for one-of-a-kind Players.
--
-- Why a cache: get_mfl_open_listings joins the whole 3-day listings census to flow_items, the API
-- ages and a sold-since check — measured 12-11 ~6 PM PT at 43,556 buffers / 15.9 s cold for one
-- rating. Too heavy for every Player page, but the census only changes when the Chrome reader
-- finishes a walk (twice a day). So:
--   mfl_open_listings_cache            the open listings of the latest complete walk, one row each
--   mfl_refresh_open_listings_cache()  rebuilds it ONLY when a newer complete walk exists (one
--                                      max() read otherwise); writes the new walk's rows first,
--                                      then deletes rows of older walks (never an empty window)
--   pg_cron 'mfl-open-listings-cache'  every 20 minutes
--   get_mfl_similar_listings(id, n)    reads the cache: same rating + group, cheapest first, only
--                                      while the walk finished under 30 hours ago, and drops any
--                                      Player that sold after the walk saw its listing
-- The census covers listings created in the 3 days before each walk (MFL_LISTING_HORIZON_DAYS), so
-- the page says "listed in the last 3 days", never "every listing".
--
-- anon-exec: revoked (mfl_refresh_open_listings_cache) — a writer; postgres (pg_cron) and service_role only.
-- anon-exec: revoked (get_mfl_similar_listings) — service_role only, like every other flow_items reader.
-- Revert: select cron.unschedule('mfl-open-listings-cache');
--         drop function public.get_mfl_similar_listings(bigint, integer);
--         drop function public.mfl_refresh_open_listings_cache(); drop table public.mfl_open_listings_cache;

set local lock_timeout = '3s';

create table if not exists public.mfl_open_listings_cache (
  listing_id bigint primary key,
  player_id bigint not null,
  price_usd numeric not null,
  seller_address text,
  listed_at timestamptz,
  seen_at timestamptz,
  walk_finished_at timestamptz not null,
  age integer,
  name text,
  overall integer,
  positions text[],
  position_group text,
  image_url text,
  cached_at timestamptz not null default now()
);
create index if not exists mfl_open_listings_cache_group_idx on public.mfl_open_listings_cache (overall, position_group, price_usd);
create index if not exists mfl_open_listings_cache_player_idx on public.mfl_open_listings_cache (player_id);
alter table public.mfl_open_listings_cache enable row level security;
revoke all on public.mfl_open_listings_cache from anon, authenticated;

create or replace function public.mfl_refresh_open_listings_cache()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_latest timestamptz;
  v_cached timestamptz;
  v_written integer := 0;
  v_deleted integer := 0;
begin
  select max(r.finished_at) into v_latest from mfl_api_sync_runs r where r.listings_complete and r.finished_at is not null;
  select max(c.walk_finished_at) into v_cached from mfl_open_listings_cache c;
  if v_latest is null or (v_cached is not null and v_cached >= v_latest) then
    return jsonb_build_object('refreshed', false, 'latest_walk', v_latest, 'cached_walk', v_cached);
  end if;

  insert into mfl_open_listings_cache as c (listing_id, player_id, price_usd, seller_address, listed_at, seen_at, walk_finished_at, age, name, overall, positions, position_group, image_url, cached_at)
  select o.listing_id, o.player_id, o.price_usd, o.seller_address, o.listed_at, o.seen_at, o.walk_finished_at,
         o.age, o.name, o.overall, o.positions, mfl_position_group(o.positions), o.image_url, now()
  from get_mfl_open_listings(168) o
  where o.walk_finished_at = v_latest and o.price_usd is not null
  on conflict (listing_id) do update
    set player_id = excluded.player_id, price_usd = excluded.price_usd, seller_address = excluded.seller_address,
        listed_at = excluded.listed_at, seen_at = excluded.seen_at, walk_finished_at = excluded.walk_finished_at,
        age = excluded.age, name = excluded.name, overall = excluded.overall, positions = excluded.positions,
        position_group = excluded.position_group, image_url = excluded.image_url, cached_at = excluded.cached_at;
  get diagnostics v_written = row_count;

  -- Written first; only now retire what the new walk did not confirm.
  delete from mfl_open_listings_cache c where c.walk_finished_at < v_latest;
  get diagnostics v_deleted = row_count;

  return jsonb_build_object('refreshed', true, 'walk', v_latest, 'written', v_written, 'retired', v_deleted);
end
$$;

revoke execute on function public.mfl_refresh_open_listings_cache() from public, anon, authenticated;
grant execute on function public.mfl_refresh_open_listings_cache() to postgres, service_role;

create or replace function public.get_mfl_similar_listings(p_player_id bigint, p_limit integer default 8)
returns table (
  listing_id bigint, player_id bigint, name text, overall integer, positions text[], age integer,
  price_usd numeric, listed_at timestamptz, is_this_player boolean, walk_finished_at timestamptz, open_in_group integer
)
language sql
stable
set search_path = public
as $$
  with me as (
    select f.overall, mfl_position_group(f.positions) as grp
    from flow_items f
    where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = p_player_id
  ), live as (
    select c.*
    from mfl_open_listings_cache c, me
    where c.overall = me.overall and c.position_group is not distinct from me.grp
      and c.walk_finished_at >= now() - interval '30 hours'
      and not exists (
        select 1 from flow_item_sales s
        where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player'
          and s.nft_id = c.player_id and s.sold_at > c.seen_at
      )
  )
  select l.listing_id, l.player_id, l.name, l.overall, l.positions, l.age, l.price_usd, l.listed_at,
         l.player_id = p_player_id, l.walk_finished_at, (select count(*) from live)::integer
  from live l
  order by (l.player_id = p_player_id) desc, l.price_usd, l.listing_id
  limit greatest(1, least(coalesce(p_limit, 8), 25))
$$;

comment on function public.get_mfl_similar_listings(bigint, integer) is
  'Open MFL listings (3-day census, walk under 30 h old, not sold since) of Players with the same rating and position group as p_player_id, this Player first if listed, then cheapest. open_in_group = how many there are.';

revoke execute on function public.get_mfl_similar_listings(bigint, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_similar_listings(bigint, integer) to service_role;

select cron.schedule('mfl-open-listings-cache', '7,27,47 * * * *', 'select public.mfl_refresh_open_listings_cache()');
