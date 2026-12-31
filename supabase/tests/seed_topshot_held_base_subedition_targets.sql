-- DB invariant: public.seed_topshot_held_base_subedition_targets(integer) → integer
-- — queues never-checked HELD Top Shot Moments on a Standard key whose edition has parallels
-- (2026-11-30: 17 % of such held rows were never checked; 35/100 of a chain sample were parallels).
--
-- Pins:
--   1. A held Moment on a Standard key that HAS a ::N sibling edition, absent from the queue, is
--      queued (subedition_id NULL, base_external_id = its key).
--   2. A held Moment on a Standard key with NO parallel edition is NOT queued — the seed stays on
--      the population that can be wrong, not the whole cache.
--   3. A Moment already in topshot_moment_subeditions (resolved OR pending) is NOT re-queued, and its
--      existing row is untouched.
--   4. A non-canonical key or non-numeric id is NOT queued (the resolver reads numeric nft ids).
--   5. The limit binds, and a re-run queues only what is still missing (then 0).
--   6. Another collection's rows are ignored.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261231211702_audit_20261231_topshot_parallel_seeds_plan_the_whole_read.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE editions (
  collection_id uuid,
  external_id   text
);

CREATE TABLE wallet_moments_cache (
  wallet_address text,
  collection_id  uuid,
  moment_id      text,
  edition_key    text
);

CREATE TABLE topshot_moment_subeditions (
  nft_id           text PRIMARY KEY,
  base_external_id text,
  subedition_id    smallint
);

-- >>> BEGIN verbatim seed_topshot_held_base_subedition_targets (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.seed_topshot_held_base_subedition_targets(p_limit integer DEFAULT 8000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_limit integer := greatest(1, p_limit);
  n integer := 0;
  k integer := 0;
BEGIN
  -- 2026-12-31: the list of editions is ANALYZEd. Without counts the planner took it for a handful, and did one lookup
  -- per row in the sales, the holdings and the 3.1M-row queue: up to 4.0M blocks, past this function's own limit on most days.
  -- One read per source, each stopping when the limit is reached; a Moment found twice is queued once.
  -- Each read is MATERIALIZED on purpose: with the LIMIT beside it the planner walks every sale in id order (over 2 min).
  DROP TABLE IF EXISTS _par_base;
  CREATE TEMP TABLE _par_base ON COMMIT DROP AS
  SELECT DISTINCT x.base
  FROM (SELECT split_part(e.external_id, '::', 1) AS base
        FROM editions e WHERE e.collection_id = v_ts AND e.external_id LIKE '%::%') x
  WHERE x.base ~ '^[0-9]+:[0-9]+$';
  ANALYZE _par_base;

  -- Held Moments: idx_wmc_coll_ek_serial_cover alone.
  IF n < v_limit THEN
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (wm.moment_id) wm.moment_id AS nft_id, b.base AS base
      FROM wallet_moments_cache wm JOIN _par_base b ON b.base = wm.edition_key
      WHERE wm.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND wm.moment_id ~ '^[0-9]+$'
        AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = wm.moment_id)
    )
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT f.nft_id, f.base, NULL::smallint FROM found f
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  RETURN n;
END
$function$;
-- <<< END verbatim seed_topshot_held_base_subedition_targets <<<

INSERT INTO editions VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '90:3186'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '90:3186::4'),   -- 90:3186 has a parallel
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2:47'),         -- 2:47 has none
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '7:7'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '7:7::1');       -- All Day, must be ignored

INSERT INTO topshot_moment_subeditions VALUES
  ('300', '90:3186', 0),     -- resolved Standard
  ('301', '90:3186', NULL);  -- already pending

-- Already-queued and excluded rows come FIRST, so a limit that counted them (no NOT EXISTS, or
-- no scope) would be spent on them and the "the limit binds" assertion below would fail.
INSERT INTO wallet_moments_cache VALUES
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '300', '90:3186'),   -- (3) resolved already
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '301', '90:3186'),   -- (3) pending already
  ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', '400', '90:3186'),   -- (6) other collection, SAME key string
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '200', '2:47'),      -- (2) no parallel edition
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'x99', '90:3186'),   -- (4) non-numeric id
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '100', '90:3186'),   -- (1) queue
  ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '101', '90:3186'),   -- (1) queue
  ('0xc', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '102', '90:3186');   -- (1) queue

-- (5) the limit binds
SELECT _assert_eq(public.seed_topshot_held_base_subedition_targets(2)::text, '2', 'the limit binds');
-- (5) a re-run queues only what is still missing
SELECT _assert_eq(public.seed_topshot_held_base_subedition_targets(100)::text, '1', 're-run queues the remaining one');
SELECT _assert_eq(public.seed_topshot_held_base_subedition_targets(100)::text, '0', 'then nothing');

-- (1) the three held parallel-capable Moments are queued as pending with their base key
SELECT _assert_eq((SELECT string_agg(nft_id||'@'||base_external_id||'@'||coalesce(subedition_id::text,'NULL'), ',' ORDER BY nft_id)
                   FROM topshot_moment_subeditions WHERE nft_id IN ('100','101','102')),
  '100@90:3186@NULL,101@90:3186@NULL,102@90:3186@NULL', 'held Moments on a parallel-capable Standard key are queued');
-- (2) (4) (6) not queued
SELECT _assert_eq((SELECT count(*)::text FROM topshot_moment_subeditions WHERE nft_id IN ('200','x99','400')), '0',
  'no parallel edition / non-numeric id / other collection are not queued');
-- (3) existing rows untouched
SELECT _assert_eq((SELECT string_agg(nft_id||'@'||coalesce(subedition_id::text,'NULL'), ',' ORDER BY nft_id)
                   FROM topshot_moment_subeditions WHERE nft_id IN ('300','301')),
  '300@0,301@NULL', 'already-resolved and already-pending rows are untouched');

SELECT '✓ seed_topshot_held_base_subedition_targets invariants pass' AS result;

ROLLBACK;
