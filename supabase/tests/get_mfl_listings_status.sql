-- DB invariant: the MFL Market's status line counts the same open listings as the list itself (2026-12-30).
--   public.get_mfl_listings_status(integer)
-- Since 12-30 it counts without get_mfl_open_listings's flow_items join, so the two carry the same filter
-- twice. Claims it must keep:
--   1. THE CORE ONE. For every age window, `open` and `open_with_age` equal count(*) and count(age) over
--      get_mfl_open_listings(same window).
--   2. Absolute values on hand-built rows: a listing of an older walk, one listed more than 3 days before
--      the walk began, and one sold since it was seen are out; a Player with no catalogue row, or no age, is in.
--   4. The list takes name, rating, positions and art from mfl_open_listings_cache only when that copy is of the SAME walk,
--      holds a rating and art, and no rating change was logged since an hour before it; otherwise from flow_items.
--   3. A walk older than the window counts 0 and says walk_is_recent=false; no walk at all is not an error.
--
-- public.get_mfl_listings_status below is VERBATIM from
-- supabase/migrations/20261230180255_audit_20261230_mfl_listings_status_counts_without_the_player_catalogue.sql
-- (__tests__/db-invariants-drift-guard.test.ts fails CI on drift). get_mfl_open_listings is verbatim from
-- supabase/migrations/20261231013249_audit_20261230_mfl_open_listings_take_names_and_ratings_from_the_listing_copy.sql, registered the same way.

BEGIN;

create table public.mfl_api_sync_runs (id uuid primary key, started_at timestamptz not null, finished_at timestamptz, listings_complete boolean not null default false, listings_seen integer not null default 0, note text);
create table public.mfl_listings (listing_id bigint primary key, player_id bigint not null, price_usd numeric not null, seller_address text, listed_at timestamptz, last_seen_at timestamptz not null, complete_run_id uuid);
create table public.mfl_player_api (player_id bigint primary key, age integer, overall integer, positions text[], name text);
create table public.flow_items (collection_id uuid not null, kind text not null, nft_id bigint not null, name text, overall integer, positions text[], image_url text, primary key (collection_id, kind, nft_id));
create table public.mfl_open_listings_cache (listing_id bigint primary key, walk_finished_at timestamptz not null, name text, overall integer, positions text[], image_url text, cached_at timestamptz not null);
create table public.mfl_player_rating_changes (player_id bigint not null, seen_at timestamptz not null);
create table public.flow_item_sales (collection_id uuid not null, kind text not null, nft_id bigint not null, sold_at timestamptz not null);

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

CREATE OR REPLACE FUNCTION public.get_mfl_listings_status(p_max_age_hours integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with walk as (
    select r.id, r.started_at, r.finished_at, r.listings_seen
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
    -- The rows of get_mfl_open_listings(p_max_age_hours), counted without its flow_items join. Keep the two filters equal.
    select count(*) as n, count(a.age) as with_age
    from walk w
    join mfl_listings l on l.complete_run_id = w.id
    left join mfl_player_api a on a.player_id = l.player_id
    where w.finished_at >= now() - make_interval(hours => greatest(1, least(p_max_age_hours, 168)))
      and l.listed_at >= w.started_at - interval '3 days'
      and not exists (
        select 1 from flow_item_sales s
        where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player'
          and s.nft_id = l.player_id and s.sold_at > l.last_seen_at
      )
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
$function$;

create function pg_temp.agrees(h integer) returns boolean language sql as $$
  select (st->>'open')::int = l.n and (st->>'open_with_age')::int = l.a
  from get_mfl_listings_status(h) st, (select count(*) n, count(age) a from get_mfl_open_listings(h)) l
$$;

-- No walk yet.
select _assert((select (st->>'open')::int = 0 and not (st->>'walk_is_recent')::boolean and st->>'walk_finished_at' is null from get_mfl_listings_status() st), 'A1 no walk: 0 open, not recent, no error');

insert into mfl_api_sync_runs values
  ('00000000-0000-0000-0000-000000000001', now() - interval '35 hours', now() - interval '34 hours', true, 9, null),
  ('00000000-0000-0000-0000-000000000002', now() - interval '11 hours', now() - interval '10 hours', true, 7, null),
  ('00000000-0000-0000-0000-000000000003', now() - interval '2 hours', now() - interval '1 hour', false, 3, 'cut short');
insert into mfl_listings
select v.id, v.id + 100, 5, '0x1', v.listed, now() - interval '10 hours', ('00000000-0000-0000-0000-00000000000' || v.run)::uuid
from (values
  (1, now() - interval '1 day', 2),   -- open, all rows present
  (2, now() - interval '1 day', 2),   -- open, no flow_items row
  (3, now() - interval '1 day', 2),   -- open, no age
  (4, now() - interval '1 day', 2),   -- open, no mfl_player_api row
  (5, now() - interval '1 day', 2),   -- sold since it was seen
  (6, now() - interval '5 days', 2),  -- listed outside the 3 days
  (7, now() - interval '1 day', 1),   -- last seen by an older walk
  (8, now() - interval '1 day', 2),   -- sold BEFORE it was seen: listed again, open
  (9, now() - interval '1 day', 2)    -- another collection's sale and a Club's on its id: open
) v(id, listed, run);
insert into mfl_player_api select 100 + g, case when g = 3 then null else 20 + g end, 60, array['ST'], 'P' || g from generate_series(1, 9) g where g <> 4;
insert into flow_items select '46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 100 + g, 'P' || g, 60, array['ST'], null from generate_series(1, 9) g where g <> 2;
insert into flow_items values ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'club', 101, 'Club', null, null, null);
insert into flow_item_sales values
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 105, now() - interval '1 hour'),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 105, now() - interval '2 hours'),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', 108, now() - interval '20 hours'),
  ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'club', 109, now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000aa', 'player', 109, now() - interval '1 hour');

select _assert((select (st->>'open')::int = 6 and (st->>'open_with_age')::int = 4 from get_mfl_listings_status() st), 'B1 six open, four of them with an age');
select _assert((select (st->>'walk_listings')::int = 7 and (st->>'walk_is_recent')::boolean and not (st->>'last_run_complete')::boolean from get_mfl_listings_status() st), 'B2 the counts are the last COMPLETE walk''s; the cut-short run is reported apart');
select _assert((select bool_and(pg_temp.agrees(h)) and count(*) = 7 from unnest(array[1, 9, 11, 24, 30, 168, 500]) h), 'C1 same counts as the list, for seven windows');
select _assert((select (st->>'open')::int = 0 and not (st->>'walk_is_recent')::boolean from get_mfl_listings_status(9) st), 'C2 a walk older than the window: 0 open, not recent');
-- E: the copy. Its rows say "copy" and rating 99, so a value shows where it came from. Listing 2 has no flow_items row.
insert into mfl_open_listings_cache
select v.id, case when v.same_walk then w.finished_at else w.finished_at - interval '12 hours' end, 'copy', v.overall, array['GK'], v.img, now() - interval '9 hours'
from (values (1, true, 99, 'copy.png'), (2, true, 99, 'copy.png'), (3, false, 99, 'copy.png'), (4, true, 99, null), (8, true, 99, 'copy.png'), (9, true, 99, 'copy.png')) v(id, same_walk, overall, img),
     (select finished_at from mfl_api_sync_runs where id = '00000000-0000-0000-0000-000000000002') w;
insert into mfl_player_rating_changes values
  (101, now() - interval '3 days'),       -- before the copy: the copy already has it
  (108, now() - interval '1 hour'),       -- after the copy
  (109, now() - interval '9 hours 30 minutes'); -- inside the hour before the copy: not trusted
select _assert((select string_agg(listing_id || ':' || name || ':' || overall || ':' || coalesce(image_url, '-'), ' ' order by listing_id) from get_mfl_open_listings())
  = '1:copy:99:copy.png 2:copy:99:copy.png 3:P3:60:- 4:P4:60:- 8:P8:60:- 9:P9:60:-', 'E1 the copy answers 1 and 2; an older walk''s copy, one without art, and one with a rating change since are read live');
select _assert((select bool_and(pg_temp.agrees(h)) from unnest(array[1, 11, 30, 168]) h), 'E2 the copy changes no count');

select _assert((select not prosecdef and provolatile = 's' from pg_proc where oid = 'public.get_mfl_listings_status(integer)'::regprocedure), 'D1 SECURITY INVOKER, STABLE');

DO $$ BEGIN RAISE NOTICE '✓ get_mfl_listings_status: counts exactly the open listings the MFL list returns, in every age window'; END $$;

ROLLBACK;
