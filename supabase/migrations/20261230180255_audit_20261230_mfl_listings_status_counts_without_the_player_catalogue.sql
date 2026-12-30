-- The MFL Market's status line needs two counts of the open listings. It read get_mfl_open_listings, which also joins
-- flow_items for each Player's name and art: 3,075 pages from disk and 1.9 s on 2026-12-30, and the read that hit the page's
-- 8 s limit. This counts the same rows without that join (flow_items is LEFT JOINed on its primary key, so it can neither
-- add nor drop a row): 7,066 pages, all small tables, 23 ms.
-- Same numbers for 8 age windows (1 h to 500 h) on production before the apply.
-- The filter is a second copy of get_mfl_open_listings's; supabase/tests/get_mfl_listings_status.sql compares the two.
-- anon-exec: unchanged (get_mfl_listings_status) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- Revert: the function as in 20261206184417_audit_20261206_mfl_listing_board.sql.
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
