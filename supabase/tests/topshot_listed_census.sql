-- DB invariant: public.topshot_listed_census -- Top Shot's own listed counts summed over the market,
-- WITH the coverage a reader needs to refuse a partial walk as a market total.
-- Claims:
--   1. only counts read within 6 hours are summed; an older count adds nothing and lowers the coverage;
--   2. editions_read counts the editions RPC knows that have a fresh count, editions_known every
--      edition RPC knows -- so a walk that has reached a third of the catalogue reads as a third;
--   3. copies_listed includes a fresh count for an Atlas edition RPC has not mapped (those copies are
--      for sale all the same), but such an edition is not counted as read or as listed;
--   4. with no fresh count at all it answers zeros and a NULL age, never an error and never a NULL row;
--   5. age_hours is the age of the OLDEST count summed;
--   6. anon and authenticated cannot execute it.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261218215948_audit_20261218_topshot_listed_counts_for_market_rows_and_a_whole_market_count.sql).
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

CREATE OR REPLACE FUNCTION public.topshot_listed_census()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH f AS (
    SELECT count(m.rpc_edition_id)                              AS editions_read,
           count(m.rpc_edition_id) FILTER (WHERE l.num_listed > 0) AS editions_listed,
           COALESCE(sum(l.num_listed), 0)                       AS copies_listed,
           min(l.seen_at)                                       AS oldest_seen_at,
           max(l.seen_at)                                       AS newest_seen_at
      FROM public.topshot_atlas_edition_listed l
      LEFT JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = l.atlas_edition_id
     WHERE l.seen_at > now() - interval '6 hours'
  ), k AS (
    SELECT count(*) AS editions_known FROM public.topshot_atlas_edition_map
  )
  SELECT jsonb_build_object(
           'editions_known',  k.editions_known,
           'editions_read',   f.editions_read,
           'editions_listed', f.editions_listed,
           'copies_listed',   f.copies_listed,
           'oldest_seen_at',  f.oldest_seen_at,
           'newest_seen_at',  f.newest_seen_at,
           'age_hours',       CASE WHEN f.oldest_seen_at IS NULL THEN NULL
                                   ELSE round((extract(epoch FROM (now() - f.oldest_seen_at)) / 3600.0)::numeric, 2) END
         )
    FROM f, k
$function$;

REVOKE ALL ON FUNCTION public.topshot_listed_census() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_listed_census() TO service_role;

-- 4. nothing read yet: zeros and a NULL age, one row
SELECT _assert_eq((SELECT count(*)::text FROM (SELECT public.topshot_listed_census() c) z WHERE c IS NOT NULL), '1', 'empty tables still answer one row');
SELECT _assert_eq(public.topshot_listed_census()->>'editions_known', '0', 'no editions known');
SELECT _assert_eq(public.topshot_listed_census()->>'copies_listed', '0', 'no copies when nothing was read');
SELECT _assert(public.topshot_listed_census()->>'age_hours' IS NULL, 'no age when nothing was read');
SELECT _assert(public.topshot_listed_census()->>'oldest_seen_at' IS NULL, 'no oldest stamp when nothing was read');

INSERT INTO public.topshot_atlas_edition_map VALUES
  ('00000000-0000-0000-0000-000000000001', '90:4045',     '1001'),
  ('00000000-0000-0000-0000-000000000002', '90:4045::17', '1002'),
  ('00000000-0000-0000-0000-000000000003', '91:5000',     '1003'),
  ('00000000-0000-0000-0000-000000000004', '92:6000',     '1004'),
  ('00000000-0000-0000-0000-000000000005', '93:7000',     '1005'),
  ('00000000-0000-0000-0000-000000000006', '94:8000',     '1006');
INSERT INTO public.topshot_atlas_edition_listed (atlas_edition_id, num_listed, seen_at) VALUES
  ('1001', 341, now() - interval '3 hours'),     -- fresh, the oldest fresh one
  ('1002',   3, now() - interval '20 minutes'),  -- fresh
  ('1003',  77, now() - interval '7 hours'),     -- too old: not summed, not read
  ('1005',   0, now() - interval '1 minute'),    -- fresh zero: read, not listed
  ('9999',  12, now() - interval '2 minutes');   -- fresh, Atlas edition RPC has not mapped
-- '1004' and '1006' have no count at all.

-- 2. coverage: 6 known, 3 read (1001, 1002, 1005)
SELECT _assert_eq(public.topshot_listed_census()->>'editions_known', '6', 'every mapped edition is known');
SELECT _assert_eq(public.topshot_listed_census()->>'editions_read', '3', 'only mapped editions with a fresh count are read');
-- listed: 1001 and 1002 (the zero and the unmapped edition are not)
SELECT _assert_eq(public.topshot_listed_census()->>'editions_listed', '2', 'a fresh zero and an unmapped edition are not listed editions');
-- 1 + 3. copies: 341 + 3 + 0 + 12; the 7-hour-old 77 adds nothing
SELECT _assert_eq(public.topshot_listed_census()->>'copies_listed', '356', 'fresh counts are summed, the unmapped edition included, the stale one not');
-- 5. age is the oldest fresh count's
SELECT _assert_eq(public.topshot_listed_census()->>'age_hours', '3.00', 'age is the oldest summed count');

-- 1. when every count ages out, the total goes back to zero with zero read: it cannot outlive the walk
UPDATE public.topshot_atlas_edition_listed SET seen_at = now() - interval '6 hours 1 minute';
SELECT _assert_eq(public.topshot_listed_census()->>'editions_read', '0', 'aged-out counts are not read');
SELECT _assert_eq(public.topshot_listed_census()->>'copies_listed', '0', 'aged-out counts are not summed');
SELECT _assert_eq(public.topshot_listed_census()->>'editions_known', '6', 'known editions do not age');
SELECT _assert(public.topshot_listed_census()->>'age_hours' IS NULL, 'no age once everything aged out');

-- 6. not callable by anon or authenticated
SELECT _assert(NOT has_function_privilege('anon', 'public.topshot_listed_census()', 'EXECUTE'), 'anon cannot execute');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.topshot_listed_census()', 'EXECUTE'), 'authenticated cannot execute');
SELECT _assert(has_function_privilege('service_role', 'public.topshot_listed_census()', 'EXECUTE'), 'service_role can execute');

ROLLBACK;
