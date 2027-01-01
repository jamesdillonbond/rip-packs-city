-- Panini edition pages: the set link stops building the whole set page (2027-01-01).
--
-- panini_edition_set_slug called get_set_detail (every edition's latest price, the product list, the header stats) and
-- kept one field, canonical_slug. 39,027 calls in 24 hours, 84 minutes of database time; ~3,100 blocks a call over 200
-- random editions. It now applies that field's rule directly: ~39 blocks over the same 200. Compared before the change
-- on all 3,738 Panini sets, 0 different; after it, 300 random editions against get_set_detail, 0 different.
-- get_set_detail is unchanged and is still the rule's source: change canonical_slug there and here together (a stale
-- slug is a 308 on the set page, not a wrong page).
-- anon-exec: unchanged (panini_edition_set_slug) — CREATE OR REPLACE of an existing fn; ACL is postgres + service_role.
-- Applied with an md5 guard on the body it replaced (2f11092e26946c8a475544acb7e7da4c).
-- Revert: re-apply panini_edition_set_slug from 20261022004414.
CREATE OR REPLACE FUNCTION public.panini_edition_set_slug(p_edition_external_id text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- The canonical slug of the edition's own set page: get_set_detail's `canonical_slug` rule and nothing else of it.
  -- The main catalog's sets and a name several products share keep the set's own key; a name one product has alone is
  -- the plain name slug.
  SELECT CASE
           WHEN s.external_id !~ '^panini-p[0-9]+-' THEN substring(s.external_id FROM 8)
           WHEN EXISTS (
             SELECT 1
               FROM editions o
              WHERE o.collection_id = e.collection_id
                AND o.set_id <> s.id
                AND o.set_name = ANY (COALESCE(
                      (SELECT ss.set_name_variants
                         FROM sets_summary ss
                        WHERE ss.collection_id = e.collection_id
                          AND ss.set_slug = regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g')),
                      ARRAY[e.set_name]))
           ) THEN substring(s.external_id FROM 8)
           ELSE regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g')
         END
    FROM editions e
    JOIN sets s ON s.id = e.set_id
   WHERE e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid
     AND e.external_id = p_edition_external_id
   LIMIT 1
$function$;
