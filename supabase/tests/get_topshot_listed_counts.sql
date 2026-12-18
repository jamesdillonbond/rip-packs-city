-- DB invariant: public.get_topshot_listed_counts -- Top Shot's own count of copies for sale, by
-- editions.external_id, for the Market tab's "# Listed" column.
-- Claims:
--   1. it answers the count stored for the edition's Atlas id, keyed by the external_id asked for
--      (a parallel "set:play::sub" has its own count, never the Standard printing's);
--   2. a count read more than 6 hours ago is NOT answered -- the edition is absent, not zero;
--   3. an edition with no stored count, and an id RPC does not know, are absent;
--   4. a fresh zero is answered as zero (the caller decides what a zero beside an ask means);
--   5. an id passed twice is answered once; an empty or NULL list answers nothing;
--   6. anon and authenticated cannot execute it.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261218222034_audit_20261218_topshot_listed_counts_joins_the_id_list_instead_of_scanning_it.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;

CREATE TABLE public.topshot_atlas_edition_map (
  rpc_edition_id   uuid PRIMARY KEY,
  external_id      text,
  atlas_edition_id text
);
CREATE TABLE public.topshot_atlas_edition_listed (
  atlas_edition_id text PRIMARY KEY,
  num_listed       integer NOT NULL,
  low_ask_cents    bigint,
  latest_listed_at timestamptz,
  seen_at          timestamptz NOT NULL DEFAULT now(),
  changed_at       timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.get_topshot_listed_counts(p_external_ids text[])
RETURNS TABLE(external_id text, num_listed integer, seen_at timestamp with time zone)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.external_id, l.num_listed, l.seen_at
    FROM (SELECT DISTINCT x.id FROM unnest(p_external_ids) AS x(id)) k
    JOIN public.topshot_atlas_edition_map m ON m.external_id = k.id
    JOIN public.topshot_atlas_edition_listed l ON l.atlas_edition_id = m.atlas_edition_id
   WHERE l.seen_at > now() - interval '6 hours'
$function$;

REVOKE ALL ON FUNCTION public.get_topshot_listed_counts(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_listed_counts(text[]) TO service_role;

INSERT INTO public.topshot_atlas_edition_map VALUES
  ('00000000-0000-0000-0000-000000000001', '90:4045',      '1001'),  -- Standard, fresh
  ('00000000-0000-0000-0000-000000000002', '90:4045::17',  '1002'),  -- its parallel, fresh, different count
  ('00000000-0000-0000-0000-000000000003', '91:5000',      '1003'),  -- count read 7 h ago
  ('00000000-0000-0000-0000-000000000004', '92:6000',      '1004'),  -- mapped, never read
  ('00000000-0000-0000-0000-000000000005', '93:7000',      '1005');  -- fresh zero
INSERT INTO public.topshot_atlas_edition_listed (atlas_edition_id, num_listed, seen_at) VALUES
  ('1001', 341, now() - interval '10 minutes'),
  ('1002',   3, now() - interval '5 hours 50 minutes'),
  ('1003',  77, now() - interval '7 hours'),
  ('1005',   0, now() - interval '1 minute'),
  ('9999',  12, now());                                               -- an Atlas edition RPC has not mapped

-- 1. the count for the id asked, parallel apart from Standard
SELECT _assert_eq((SELECT num_listed::text FROM public.get_topshot_listed_counts(ARRAY['90:4045'])), '341', 'Standard printing answers its own count');
SELECT _assert_eq((SELECT num_listed::text FROM public.get_topshot_listed_counts(ARRAY['90:4045::17'])), '3', 'a parallel answers its own count, not the Standard one');
SELECT _assert_eq((SELECT count(*)::text FROM public.get_topshot_listed_counts(ARRAY['90:4045','90:4045::17'])), '2', 'one row per id asked');

-- 2. a count older than 6 hours is absent, not zero
SELECT _assert_eq((SELECT count(*)::text FROM public.get_topshot_listed_counts(ARRAY['91:5000'])), '0', 'a count read 7 h ago is not answered');

-- 3. no stored count, and an unknown id, are absent
SELECT _assert_eq((SELECT count(*)::text FROM public.get_topshot_listed_counts(ARRAY['92:6000','no:such','9999'])), '0', 'unread and unknown editions are absent');

-- 4. a fresh zero is a zero
SELECT _assert_eq((SELECT num_listed::text FROM public.get_topshot_listed_counts(ARRAY['93:7000'])), '0', 'a fresh zero is answered as zero');

-- the whole list at once: exactly the three fresh, mapped editions
SELECT _assert_eq(
  (SELECT string_agg(external_id || '=' || num_listed, ',' ORDER BY external_id)
     FROM public.get_topshot_listed_counts(ARRAY['90:4045','90:4045::17','91:5000','92:6000','93:7000','no:such'])),
  '90:4045=341,90:4045::17=3,93:7000=0', 'mixed list answers only fresh, mapped editions');

-- an id passed twice is answered once (the list is joined, so a duplicate would otherwise double the row)
SELECT _assert_eq((SELECT count(*)::text FROM public.get_topshot_listed_counts(ARRAY['90:4045','90:4045','90:4045::17','90:4045'])), '2', 'duplicate ids are answered once');

-- an empty and a NULL list answer nothing
SELECT _assert_eq((SELECT count(*)::text FROM public.get_topshot_listed_counts(ARRAY[]::text[])), '0', 'empty list');
SELECT _assert_eq((SELECT count(*)::text FROM public.get_topshot_listed_counts(NULL)), '0', 'NULL list');

-- 6. not callable by anon or authenticated
SELECT _assert(NOT has_function_privilege('anon', 'public.get_topshot_listed_counts(text[])', 'EXECUTE'), 'anon cannot execute');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.get_topshot_listed_counts(text[])', 'EXECUTE'), 'authenticated cannot execute');
SELECT _assert(has_function_privilege('service_role', 'public.get_topshot_listed_counts(text[])', 'EXECUTE'), 'service_role can execute');

ROLLBACK;
