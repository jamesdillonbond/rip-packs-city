-- 2026-12-24 — Candy: what a sealed single-issue DC comic pack holds.
--
-- 1. get_candy_issue_packs(): every DC product sold as one comic a pack (all DC products with a sealed pack seen and one
--    declared pack count, DC3 Super Power Packs left out), with its comics: tier, copies minted, price. lib/candy/issue-packs.ts
--    decides whether the counts add up; nothing here claims they do.
-- 2. get_candy_pack_pull_inputs(uuid[]) read only the first 20 sets it was given. The list is about to pass 20 (17 DC3
--    series beside the MLB packs) and the rest would have been dropped without a word: 200 now.
--
-- anon-exec: unchanged (get_candy_pack_pull_inputs) — CREATE OR REPLACE of an existing fn; service_role only, asserted below.
-- anon-exec: revoked (get_candy_issue_packs) — new; service_role only.
--
-- Rollback: DROP FUNCTION public.get_candy_issue_packs(); re-apply get_candy_pack_pull_inputs from 20261224200213.

CREATE OR REPLACE FUNCTION public.get_candy_pack_pull_inputs(p_set_ids uuid[])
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
    and e.set_id = any (p_set_ids[1:200])
$function$;

CREATE FUNCTION public.get_candy_issue_packs()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  with packs as (
    select pack_collection, max(pack_supply) as packs
    from public.candy_sealed_packs
    group by 1
    having count(distinct pack_supply) = 1
  ), prod as (
    select c.address, c.set_id, coalesce(c.display_name, c.name) as name, p.packs
    from packs p
    join public.candy_collections c on c.address = p.pack_collection
    where c.property_slug = 'dc' and c.set_id is not null and c.name not like 'DC3 Super Power%'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'address', prod.address, 'name', prod.name, 'packs', prod.packs, 'set_slug', x.set_slug, 'cards', x.cards)
         order by prod.name, prod.address), '[]'::jsonb)
  from prod
  join lateral (
    select min(regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g')) as set_slug,
           jsonb_agg(jsonb_build_object('key', e.external_id, 'tier', e.tier::text, 'supply', e.circulation_count,
             'price_usd', f.fmv_usd) order by e.external_id) as cards
    from public.editions e
    left join public.candy_fmv_current f on f.edition_id = e.id and f.fmv_usd > 0
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' and e.set_id = prod.set_id
      and e.circulation_count is not null
  ) x on x.cards is not null
$function$;
REVOKE ALL ON FUNCTION public.get_candy_issue_packs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_candy_issue_packs() TO service_role;
COMMENT ON FUNCTION public.get_candy_issue_packs() IS
  'DC products sold as sealed single-comic packs, with their comics (2026-12-24). Read by lib/candy/issue-packs-server.ts, which keeps only those whose counts add up.';

DO $mig$
DECLARE f text; n int;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.get_candy_pack_pull_inputs(uuid[])', 'public.get_candy_issue_packs()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '% is executable by a public role', f;
    END IF;
  END LOOP;
  SELECT jsonb_array_length(public.get_candy_issue_packs()) INTO n;
  IF n < 100 THEN RAISE EXCEPTION 'expected over 100 issue packs, got %', n; END IF;
END $mig$;
