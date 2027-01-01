-- DB invariant: public.panini_edition_set_slug — the set page a Panini edition links to (first pin 2027-01-01, when it
-- stopped building the whole set page for one field). The rule is get_set_detail's `canonical_slug`; all 3,738 Panini
-- sets were compared on production before the change, 0 different.
--
-- The function DDL below is a VERBATIM copy of the committed migration;
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.sets (id uuid PRIMARY KEY, collection_id uuid, external_id text);
CREATE TABLE public.editions (external_id text, collection_id uuid, set_id uuid, set_name text);
CREATE TABLE public.sets_summary (collection_id uuid, set_slug text, set_name_variants text[]);

-- >>> BEGIN verbatim panini_edition_set_slug (keep byte-identical to the migration) >>>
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
-- <<< END verbatim panini_edition_set_slug <<<

\set pan '''d1a0a7f5-609a-49f4-a1a7-4eaac55b020b'''
INSERT INTO public.sets VALUES
  ('00000000-0000-0000-0000-000000000001', :pan, 'panini-base-prizms-blue'),
  ('00000000-0000-0000-0000-000000000002', :pan, 'panini-p1819-base-prizms-blue'),
  ('00000000-0000-0000-0000-000000000003', :pan, 'panini-p1972-winged-victory'),
  ('00000000-0000-0000-0000-000000000004', :pan, 'panini-p1551-hall-of-fame'),
  ('00000000-0000-0000-0000-000000000005', :pan, 'panini-p1566-hall-of-fame-'),
  ('00000000-0000-0000-0000-000000000006', :pan, 'panini-main-only-2');
INSERT INTO public.editions VALUES
  ('main-blue',  :pan, '00000000-0000-0000-0000-000000000001', 'Base Prizms Blue'),
  ('hoops-blue', :pan, '00000000-0000-0000-0000-000000000002', 'Base Prizms Blue'),
  ('alone',      :pan, '00000000-0000-0000-0000-000000000003', 'Winged Victory'),
  ('alone2',     :pan, '00000000-0000-0000-0000-000000000003', 'Winged Victory'),
  ('hof',        :pan, '00000000-0000-0000-0000-000000000004', 'Hall of Fame'),
  ('hof-dot',    :pan, '00000000-0000-0000-0000-000000000005', 'Hall-of-Fame'),
  ('main-only',  :pan, '00000000-0000-0000-0000-000000000006', 'Main Only'),
  ('no-set',     :pan, NULL, 'Loose'),
  -- another collection's set of the same name is not a second product
  ('elsewhere',  '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000009', 'Winged Victory');
-- two spellings of one name are one page, and sets_summary is what says so
INSERT INTO public.sets_summary VALUES (:pan, 'hall-of-fame', ARRAY['Hall of Fame', 'Hall-of-Fame']);

SELECT _assert_eq(public.panini_edition_set_slug('main-blue'),  'base-prizms-blue',       'the main catalog keeps its own key');
SELECT _assert_eq(public.panini_edition_set_slug('hoops-blue'), 'p1819-base-prizms-blue', 'a name two products share links to the edition''s own product');
SELECT _assert_eq(public.panini_edition_set_slug('alone'),      'winged-victory',         'a name one product has alone is the plain slug');
SELECT _assert_eq(public.panini_edition_set_slug('hof'),        'p1551-hall-of-fame',     'a shared name is found through its other spelling');
SELECT _assert_eq(public.panini_edition_set_slug('main-only'),  'main-only-2',            'a main catalog set alone keeps its key');
SELECT _assert_eq(COALESCE(public.panini_edition_set_slug('no-set'), 'NULL'),     'NULL', 'an edition with no set has no set page');
SELECT _assert_eq(COALESCE(public.panini_edition_set_slug('elsewhere'), 'NULL'),  'NULL', 'another collection''s edition is not answered');
SELECT _assert_eq(COALESCE(public.panini_edition_set_slug('unknown'), 'NULL'),    'NULL', 'an unknown edition is not answered');

SELECT '✓ panini_edition_set_slug: all assertions passed' AS result;

ROLLBACK;
