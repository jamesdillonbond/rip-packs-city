-- audit_20261224_candy_card_counts_from_the_census
--
-- 1. The league / brand pages and the overview's league grid counted a collection's TOKENS as cards. A Candy
--    collection holds its sealed packs too, so about 43,500 packs were counted as cards on 2026-12-24 (MLB 970,639
--    tokens, 943,045 cards). Both functions now sum the daily holder census (mv_candy_edition_holders) and fall back
--    to the token count for a collection the census has not read, which is what /candy-mlb/browse already does.
-- 2. The collection index names a collection the way its cards and its set page do. Three differed on chain:
--    "2024 MLB Team Ball" (cards: "2024 MLB Team Balls"), "2026 MLB Gold Series ICONs - Candy Digital" and "Base Series - Collection Quests" (cards:
--    "2026 MLB Base Series Collection Quest Rewards", which also gives it its season).
-- Everything else is byte-for-byte the live bodies, matched by md5 before this was written.
--
-- anon-exec: unchanged (get_candy_property_board) — CREATE OR REPLACE of an existing fn; ACL preserved, verified below.
-- anon-exec: unchanged (get_candy_property_page) — CREATE OR REPLACE of an existing fn; ACL preserved, verified below.
-- anon-exec: unchanged (get_candy_collection_index) — CREATE OR REPLACE of an existing fn; ACL preserved, verified below.
--
-- Rollback: re-apply get_candy_property_board / get_candy_property_page from 20261126201654 and
--           get_candy_collection_index from 20261224155052.

CREATE OR REPLACE FUNCTION public.get_candy_property_board()
returns jsonb language sql stable security definer
set search_path = pg_catalog, public
as $fn$
  with ed as (
    select e.id, e.set_id, e.set_name, e.external_id from public.editions e
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
  ), sl as (
    select s.edition_id, count(*) n, sum(s.price_usd) usd from public.sales s
    where s.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' and s.sold_at > now() - interval '90 days'
    group by 1
  ), ls as (
    select l.edition_id from public.candy_listings l
    where l.is_active and l.edition_id is not null and l.price_usd > 0 group by 1
  ), es as (
    select ed.set_id, min(ed.set_name) set_name, count(*) editions, count(f.fmv_usd) priced,
           count(ls.edition_id) listed, coalesce(sum(sl.n), 0) sales, sum(sl.usd) usd,
           sum(h.collector_held + h.candy_held) held
    from ed
    left join public.candy_fmv_current f on f.edition_id = ed.id
    left join ls on ls.edition_id = ed.id
    left join sl on sl.edition_id = ed.id
    left join public.mv_candy_edition_holders h on h.edition_key = ed.external_id
    group by 1
  ), cc as (
    select c.address, c.property_slug, coalesce(es.held, c.current_size) cards,
           substring(c.name from '^((?:19|20)[0-9]{2})\M') season,
           regexp_replace(lower(es.set_name), '[^a-z0-9]+', '-', 'g') set_slug,
           coalesce(es.editions, 0) editions, coalesce(es.priced, 0) priced, coalesce(es.listed, 0) listed,
           coalesce(es.sales, 0) sales, es.usd
    from public.candy_collections c left join es on es.set_id = c.set_id
    where c.kind <> 'test'
  ), pp as (
    select p.slug, p.name, p.heading, p.category, p.subject_word, p.team_league, p.sort_order,
           count(cc.address) collections, coalesce(sum(cc.cards), 0) cards,
           coalesce(sum(cc.editions), 0) editions, coalesce(sum(cc.priced), 0) priced_editions,
           coalesce(sum(cc.listed), 0) listed_editions, coalesce(sum(cc.sales), 0) sales_90d,
           sum(cc.usd) sales_90d_volume_usd, min(cc.season) first_season, max(cc.season) last_season
    from public.publisher_properties p left join cc on cc.property_slug = p.slug
    where p.publisher = 'candy'
    group by 1, 2, 3, 4, 5, 6, 7
  ), sp as (
    select set_slug, min(property_slug) property_slug from cc
    where set_slug is not null and property_slug is not null
    group by 1 having count(distinct property_slug) = 1
  )
  select jsonb_build_object(
    'computed_at', now(),
    'unplaced_collections', (select count(*) from cc where property_slug is null),
    'properties', coalesce((select jsonb_agg(to_jsonb(pp) order by pp.sort_order) from pp where pp.collections > 0), '[]'::jsonb),
    'set_property', coalesce((select jsonb_object_agg(sp.set_slug, sp.property_slug) from sp), '{}'::jsonb))
$fn$;

CREATE OR REPLACE FUNCTION public.get_candy_property_page(p_slug text, p_limit integer default 12)
returns jsonb language sql stable security definer
set search_path = pg_catalog, public
as $fn$
  with prop as (
    select * from public.publisher_properties where publisher = 'candy' and slug = p_slug
  ), cols as (
    select c.address, c.name, c.program, c.set_id, c.current_size,
           substring(c.name from '^((?:19|20)[0-9]{2})\M') season
    from public.candy_collections c
    where c.property_slug = p_slug and c.kind <> 'test' and exists (select 1 from prop)
  ), ed as (
    select e.id, e.set_id, e.set_name, e.external_id, e.name, e.player_name, e.tier::text tier, e.circulation_count
    from public.editions e join cols on cols.set_id = e.set_id
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
  ), fm as (
    select f.edition_id, f.fmv_usd from public.candy_fmv_current f where f.fmv_usd > 0
  ), sl as (
    select s.edition_id, s.price_usd, s.sold_at, s.serial_number from public.sales s
    where s.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' and s.sold_at > now() - interval '90 days'
      and s.edition_id in (select id from ed)
  ), sa as (
    select edition_id, count(*) n, sum(price_usd) usd, max(sold_at) last_at from sl group by 1
  ), ls as (
    select l.edition_id from public.candy_listings l
    where l.is_active and l.edition_id is not null and l.price_usd > 0 group by 1
  ), es as (
    select ed.set_id, min(ed.set_name) set_name, count(*) editions, count(fm.fmv_usd) priced,
           count(ls.edition_id) listed, coalesce(sum(sa.n), 0) sales, sum(sa.usd) usd, max(sa.last_at) last_at,
           sum(h.collector_held + h.candy_held) held
    from ed
    left join fm on fm.edition_id = ed.id
    left join ls on ls.edition_id = ed.id
    left join sa on sa.edition_id = ed.id
    left join public.mv_candy_edition_holders h on h.edition_key = ed.external_id
    group by 1
  ), cl as (
    select cols.name, cols.program, cols.season, coalesce(es.held, cols.current_size, 0) cards,
           regexp_replace(lower(es.set_name), '[^a-z0-9]+', '-', 'g') set_slug,
           coalesce(es.editions, 0) editions, coalesce(es.priced, 0) priced_editions,
           coalesce(es.listed, 0) listed_editions, coalesce(es.sales, 0) sales_90d,
           es.usd sales_90d_volume_usd, es.last_at newest_sale_at
    from cols left join es on es.set_id = cols.set_id
  )
  select case when not exists (select 1 from prop) then null else jsonb_build_object(
    'property', (select jsonb_build_object('slug', slug, 'name', name, 'heading', heading, 'category', category,
                   'subject_word', subject_word, 'group_word', group_word, 'team_league', team_league) from prop),
    'computed_at', now(),
    'totals', (select jsonb_build_object('collections', count(*), 'cards', coalesce(sum(cards), 0),
                   'editions', coalesce(sum(editions), 0), 'priced_editions', coalesce(sum(priced_editions), 0),
                   'listed_editions', coalesce(sum(listed_editions), 0), 'sales_90d', coalesce(sum(sales_90d), 0),
                   'sales_90d_volume_usd', sum(sales_90d_volume_usd), 'newest_sale_at', max(newest_sale_at),
                   'first_season', min(season), 'last_season', max(season)) from cl),
    'collections', coalesce((select jsonb_agg(to_jsonb(cl) order by cl.name) from cl), '[]'::jsonb),
    'top_editions', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select ed.external_id, ed.name, ed.player_name, ed.set_name, ed.tier, ed.circulation_count, fm.fmv_usd
        from ed join fm on fm.edition_id = ed.id
        order by fm.fmv_usd desc, ed.external_id limit greatest(1, least(p_limit, 50))) t), '[]'::jsonb),
    'top_sales_90d', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select ed.external_id, ed.name, ed.player_name, ed.set_name, sl.serial_number, sl.price_usd, sl.sold_at
        from sl join ed on ed.id = sl.edition_id
        order by sl.price_usd desc, sl.sold_at desc limit greatest(1, least(p_limit, 50))) t), '[]'::jsonb),
    'top_subjects', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select ed.player_name, count(*) editions, count(fm.fmv_usd) priced_editions
        from ed left join fm on fm.edition_id = ed.id
        where ed.player_name is not null and ed.player_name <> ''
        group by 1 order by count(*) desc, ed.player_name limit greatest(1, least(p_limit, 50))) t), '[]'::jsonb)
  ) end
$fn$;

CREATE OR REPLACE FUNCTION public.get_candy_collection_index()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  with ed as materialized (
    select e.id, e.set_id, e.set_name, e.external_id, e.thumbnail_url, e.circulation_count
    from public.editions e
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
  ), sl as (
    select s.edition_id, count(*) n, sum(s.price_usd) usd, max(s.sold_at) last_at
    from public.sales s
    where s.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' and s.sold_at > now() - interval '90 days'
    group by 1
  ), fl as (
    select edition_id, confirmed_floor_usd from public.candy_listing_floor where confirmed_floor_usd > 0
  ), j as (
    select ed.set_id, ed.set_name, ed.thumbnail_url, f.fmv_usd, sl.n, sl.usd, sl.last_at, fl.confirmed_floor_usd,
           h.collector_held, h.candy_held,
           row_number() over (partition by ed.set_id
             order by (ed.thumbnail_url is null), f.fmv_usd desc nulls last, ed.circulation_count desc nulls last, ed.external_id) rn
    from ed
    left join public.candy_fmv_current f on f.edition_id = ed.id and f.fmv_usd > 0
    left join sl on sl.edition_id = ed.id
    left join fl on fl.edition_id = ed.id
    left join public.mv_candy_edition_holders h on h.edition_key = ed.external_id
  ), es as (
    select set_id, min(set_name) set_name, count(*) editions, count(fmv_usd) priced,
           count(confirmed_floor_usd) listed, min(confirmed_floor_usd) lowest_ask, coalesce(sum(n), 0) sales,
           sum(usd) usd, max(last_at) last_at, sum(collector_held) collector_held, sum(candy_held) candy_held,
           max(thumbnail_url) filter (where rn = 1) cover
    from j group by 1
  ), cc as (
    select c.name, c.property_slug, c.program, c.discovered_at, coalesce(c.current_size, 0) cards,
           nullif(regexp_replace(lower(es.set_name), '[^a-z0-9]+', '-', 'g'), '') set_slug, es.*
    from public.candy_collections c left join es on es.set_id = c.set_id
    where c.kind <> 'test'
  )
  select jsonb_build_object(
    'computed_at', now(),
    'without_cards', (select count(*) from cc where editions is null or set_slug is null),
    'brands', coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name, 'heading', p.heading) order by p.sort_order)
                        from public.publisher_properties p
                        where p.publisher = 'candy' and exists (select 1 from cc where cc.property_slug = p.slug and cc.set_slug is not null)), '[]'::jsonb),
    'collections', coalesce((select jsonb_agg(jsonb_build_object(
        'name', coalesce(cc.set_name, cc.name), 'set_slug', cc.set_slug, 'brand', cc.property_slug, 'line', cc.program,
        'cards', cc.cards, 'editions', cc.editions, 'priced', cc.priced, 'listed', cc.listed,
        'lowest_ask_usd', cc.lowest_ask, 'sales_90d', cc.sales, 'volume_90d_usd', cc.usd, 'last_sale_at', cc.last_at,
        'collector_held', cc.collector_held, 'candy_held', cc.candy_held,
        'discovered_at', cc.discovered_at, 'cover', cc.cover) order by coalesce(cc.set_name, cc.name), cc.set_slug)
      from cc where cc.editions is not null and cc.set_slug is not null), '[]'::jsonb))
$function$;

DO $mig$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.get_candy_property_board()', 'public.get_candy_property_page(text, integer)', 'public.get_candy_collection_index()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon/authenticated EXECUTE on %', f;
    END IF;
  END LOOP;
END
$mig$;
