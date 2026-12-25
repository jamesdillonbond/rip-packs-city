-- 2026-12-24 — get_candy_issue_packs() read candy_fmv_current once per set: 3.0 s, 1.88M buffers (measured right after
-- 20261225041533, before anything called it). Same rows from one read of the prices: 42 ms, 5.6k buffers.
--
-- anon-exec: unchanged (get_candy_issue_packs) — CREATE OR REPLACE of an existing fn; service_role only, asserted below.
--
-- Rollback: re-apply get_candy_issue_packs from 20261225041533.

CREATE OR REPLACE FUNCTION public.get_candy_issue_packs()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  with packs as materialized (
    select pack_collection, max(pack_supply) as packs
    from public.candy_sealed_packs
    group by 1
    having count(distinct pack_supply) = 1
  ), prod as materialized (
    select c.address, c.set_id, coalesce(c.display_name, c.name) as name, p.packs
    from packs p
    join public.candy_collections c on c.address = p.pack_collection
    where c.property_slug = 'dc' and c.set_id is not null and c.name not like 'DC3 Super Power%'
  ), ed as materialized (
    select e.id, e.set_id, e.set_name, e.external_id, e.tier::text as tier, e.circulation_count
    from public.editions e
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
      and e.set_id = any (array(select set_id from prod))
      and e.circulation_count is not null
  ), fm as materialized (
    select f.edition_id, f.fmv_usd
    from public.candy_fmv_current f
    where f.edition_id = any (array(select id from ed)) and f.fmv_usd > 0
  ), per_set as (
    select ed.set_id,
           min(regexp_replace(lower(ed.set_name), '[^a-z0-9]+', '-', 'g')) as set_slug,
           jsonb_agg(jsonb_build_object('key', ed.external_id, 'tier', ed.tier, 'supply', ed.circulation_count,
             'price_usd', fm.fmv_usd) order by ed.external_id) as cards
    from ed
    left join fm on fm.edition_id = ed.id
    group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'address', prod.address, 'name', prod.name, 'packs', prod.packs, 'set_slug', s.set_slug, 'cards', s.cards)
         order by prod.name, prod.address), '[]'::jsonb)
  from prod
  join per_set s on s.set_id = prod.set_id
$function$;

DO $mig$
DECLARE n int;
BEGIN
  IF has_function_privilege('anon', 'public.get_candy_issue_packs()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_candy_issue_packs()', 'EXECUTE') THEN
    RAISE EXCEPTION 'get_candy_issue_packs is executable by a public role';
  END IF;
  SELECT jsonb_array_length(public.get_candy_issue_packs()) INTO n;
  IF n < 100 THEN RAISE EXCEPTION 'expected over 100 issue packs, got %', n; END IF;
END $mig$;
