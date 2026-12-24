-- audit_20261224_candy_display_names_and_pack_pull_inputs
--
-- 1. candy_collections.display_name: the name RPC shows for a collection when the chain's own name will not do.
--    Two pairs of brands gave two collections one name ("2023 Tickets": MLB and NASCAR; "2022 ICON Chasers": MLB and
--    Sweet Futures), so each pair shared one set page that mixed both brands' cards, prices and sales. The smaller of
--    each pair gets a name of its own; the MLB pages keep their address. The three collections whose cards already
--    carried a cleaner name than the chain are recorded here too, so one column answers "what is this called".
--    ⚠ This migration changes no card. editions / sets / wallet_moments_cache are renamed by the data step in the
--    ledger entry, AFTER the code that writes display_name is live, or the next census would write the old name back.
-- 2. get_candy_property_page(), candy_wallet_collection_progress() and the candy_pack_sales_by_product view show it.
--    Both functions are the live bodies (matched by md5) with only the name expression changed.
-- 3. get_candy_pack_pull_inputs(uuid[]): every catalogued card of the sets a pack draws from: tier, badges, copies
--    minted, price. Read by lib/candy/pack-pull-server.ts; the model itself is lib/candy/pack-pull-model.ts.
--
-- anon-exec: unchanged (get_candy_property_page) — CREATE OR REPLACE of an existing fn; ACL preserved, verified below.
-- anon-exec: unchanged (candy_wallet_collection_progress) — CREATE OR REPLACE of an existing fn; ACL preserved, verified below.
--
-- Rollback: re-apply get_candy_property_page from 20261224182634, candy_wallet_collection_progress from
--           20261127002637 and the view from 20261206210324; DROP FUNCTION public.get_candy_pack_pull_inputs(uuid[]);
--           ALTER TABLE public.candy_collections DROP COLUMN display_name (code first).

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.candy_collections ADD COLUMN IF NOT EXISTS display_name text;
COMMENT ON COLUMN public.candy_collections.display_name IS
  'The name RPC shows when the on-chain name will not do (shared by two brands, or not what the cards say). NULL = the chain name. Also what the census writes to editions.set_name, so it sets the set page address.';

UPDATE public.candy_collections c SET display_name = v.n
FROM (VALUES
  ('44c33114-dbf6-5f5a-ac35-802074107437'::uuid, '2022 Sweet Futures ICON Chasers'),
  ('efefb602-1e05-523a-8f9a-f42585cbfb46'::uuid, '2023 NASCAR Tickets'),
  ('02fe803a-05b0-4af3-82b5-402e157d8d64'::uuid, '2026 MLB Gold Series ICONs'),
  ('29417ac1-1fb9-4346-bb08-e50253b618c8'::uuid, '2026 MLB Base Series Collection Quest Rewards'),
  ('362e7419-2983-490d-9165-16d41f12e2ec'::uuid, '2024 MLB Team Balls')
) v(id, n)
WHERE c.set_id = v.id;

CREATE OR REPLACE FUNCTION public.get_candy_property_page(p_slug text, p_limit integer default 12)
returns jsonb language sql stable security definer
set search_path = pg_catalog, public
as $fn$
  with prop as (
    select * from public.publisher_properties where publisher = 'candy' and slug = p_slug
  ), cols as (
    select c.address, coalesce(c.display_name, c.name) as name, c.program, c.set_id, c.current_size,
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

CREATE OR REPLACE FUNCTION public.candy_wallet_collection_progress(p_wallet text)
returns jsonb
language sql stable
set search_path = pg_catalog, public
as $fn$
  with k as materialized (
    select w.edition_key, count(*)::int cards
    from public.wallet_moments_cache w
    where w.wallet_address = p_wallet
      and w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
    group by 1
  ), held as (
    select e.set_id, sum(k.cards)::int cards, count(distinct e.id)::int owned_editions
    from k
    join public.editions e
      on e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid and e.external_id = k.edition_key
    group by e.set_id
  ), tot as (
    select e.set_id, count(*)::int editions, min(e.set_name) set_name
    from public.editions e
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
      and e.set_id in (select set_id from held)
    group by e.set_id
  )
  select jsonb_build_object(
    'collections_total', (select count(*) from public.candy_collections where kind <> 'test'),
    'collections', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', coalesce(c.display_name, c.name),
               'set_slug', regexp_replace(lower(tot.set_name), '[^a-z0-9]+', '-', 'g'),
               'brand', c.property_slug, 'brand_name', pr.name, 'line', c.program,
               'editions', tot.editions, 'owned_editions', held.owned_editions, 'cards', held.cards)
             order by (held.owned_editions::numeric / nullif(tot.editions, 0)) desc nulls last, held.cards desc, coalesce(c.display_name, c.name))
      from held
      join tot on tot.set_id = held.set_id
      join public.candy_collections c on c.set_id = held.set_id and c.kind <> 'test'
      left join public.publisher_properties pr on pr.publisher = 'candy' and pr.slug = c.property_slug), '[]'::jsonb))
$fn$;

CREATE OR REPLACE VIEW public.candy_pack_sales_by_product WITH (security_invoker = on) AS
 SELECT s.pack_collection,
    COALESCE(c.display_name, c.name) AS product_name,
    c.property_slug,
    c.registry_key,
    count(*) AS sales_all,
    count(*) FILTER (WHERE s.sold_at > (now() - '30 days'::interval)) AS sales_30d,
    count(*) FILTER (WHERE s.sold_at > (now() - '7 days'::interval)) AS sales_7d,
    round(percentile_cont(0.5::double precision) WITHIN GROUP (ORDER BY (s.price_usd::double precision)) FILTER (WHERE s.sold_at > (now() - '30 days'::interval))::numeric, 2) AS median_30d_usd,
    min(s.sold_at) AS first_sale_at,
    max(s.sold_at) AS last_sale_at,
    round((array_agg(s.price_usd ORDER BY s.sold_at DESC))[1], 2) AS last_sale_usd
   FROM public.candy_pack_sales s
     JOIN public.candy_collections c ON c.address = s.pack_collection
  WHERE s.price_usd > 0::numeric
  GROUP BY s.pack_collection, COALESCE(c.display_name, c.name), c.property_slug, c.registry_key;

CREATE FUNCTION public.get_candy_pack_pull_inputs(p_set_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'set_id', e.set_id, 'tier', e.tier::text, 'badges', coalesce(to_jsonb(e.badges), '[]'::jsonb),
           'supply', e.circulation_count, 'price_usd', f.fmv_usd) order by e.external_id), '[]'::jsonb)
  from public.editions e
  left join public.candy_fmv_current f on f.edition_id = e.id and f.fmv_usd > 0
  where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
    and e.set_id = any (p_set_ids[1:20])
$function$;
REVOKE ALL ON FUNCTION public.get_candy_pack_pull_inputs(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_candy_pack_pull_inputs(uuid[]) TO service_role;
COMMENT ON FUNCTION public.get_candy_pack_pull_inputs(uuid[]) IS
  'Cards of the Candy sets a sealed pack draws from: tier, badges, copies minted, price (2026-12-24). Read by lib/candy/pack-pull-server.ts.';

DO $mig$
DECLARE f text;
BEGIN
  IF (SELECT count(*) FROM public.candy_collections WHERE display_name IS NOT NULL) <> 5 THEN
    RAISE EXCEPTION 'expected 5 display names';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.get_candy_property_page(text, integer)', 'public.candy_wallet_collection_progress(text)', 'public.get_candy_pack_pull_inputs(uuid[])'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon/authenticated EXECUTE on %', f;
    END IF;
  END LOOP;
END
$mig$;
