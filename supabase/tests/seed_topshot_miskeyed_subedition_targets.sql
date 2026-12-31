-- DB invariant: public.seed_topshot_miskeyed_subedition_targets(integer) → integer
-- queues Top Shot Moments sitting on a parallel edition whose parallel was never confirmed on chain.
--
-- Pins:
--   1. A Moment sold or recorded on a parallel edition (base::N) and never checked is queued on its BASE key, unchecked.
--   2. A sale with no serial (NULL or 0) counts too: it is read separately, and dropping that read loses it.
--   3. A Moment found in several places is queued once; one already checked or already waiting is left as it is.
--   4. A Standard edition, a malformed base, a non-numeric or missing id and another collection are not queued.
--   5. The limit binds over all sources together.  6. It is at least one.  7. Planner switches are restored.
--
-- The function DDL below is a VERBATIM copy of the committed migration; __tests__/db-invariants-drift-guard.test.ts
-- fails CI if this copy drifts from it. Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE editions (id uuid PRIMARY KEY, collection_id uuid, external_id varchar, series int);
CREATE TABLE sales (collection_id uuid, edition_id uuid, nft_id varchar, serial_number int);
CREATE TABLE moments (collection_id uuid, edition_id uuid, nft_id varchar);
CREATE TABLE wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text, edition_key text);
CREATE TABLE topshot_moment_subeditions (nft_id text PRIMARY KEY, base_external_id text, subedition_id smallint);

-- >>> BEGIN verbatim seed_topshot_miskeyed_subedition_targets (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.seed_topshot_miskeyed_subedition_targets(p_limit integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '110s'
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
  DROP TABLE IF EXISTS _sub_ed2;
  CREATE TEMP TABLE _sub_ed2 ON COMMIT DROP AS
  SELECT x.id, x.base
  FROM (SELECT id, split_part(external_id,'::',1) AS base
        FROM editions WHERE collection_id = v_ts AND external_id ~ '::') x
  WHERE x.base ~ '^[0-9]+:[0-9]+$';
  ANALYZE _sub_ed2;

  -- Sales with a serial: idx_sales_<year>_ts_edserial_collide alone. Its conditions are repeated literally; OFFSET 0 keeps
  -- it to one lookup per edition (0.23M blocks) instead of every sale (1.7M).
  IF n < v_limit THEN
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (s.nft_id) s.nft_id AS nft_id, b.base AS base
      FROM _sub_ed2 b CROSS JOIN LATERAL (
        SELECT x.nft_id FROM sales x
        WHERE x.edition_id = b.id AND x.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
          AND x.serial_number > 0 AND x.nft_id IS NOT NULL OFFSET 0) s
      WHERE s.nft_id ~ '^[0-9]+$'
        AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = s.nft_id)
    )
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT f.nft_id, f.base, NULL::smallint FROM found f
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- Sales with no serial (NULL or 0): idx_sales_<year>_serial_backfill_targets, a few thousand rows.
  IF n < v_limit THEN
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (s.nft_id) s.nft_id AS nft_id, b.base AS base
      FROM sales s JOIN _sub_ed2 b ON b.id = s.edition_id
      WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (s.serial_number IS NULL OR s.serial_number = 0) AND s.nft_id IS NOT NULL
        AND s.nft_id ~ '^[0-9]+$'
        AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = s.nft_id)
    )
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT f.nft_id, f.base, NULL::smallint FROM found f
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- moments is 31,558 blocks: one pass and a hash, not a lookup per edition and row (over 55 s).
  IF n < v_limit THEN
    PERFORM set_config('enable_nestloop', 'off', true);
    PERFORM set_config('enable_mergejoin', 'off', true);
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (m.nft_id) m.nft_id AS nft_id, b.base AS base
      FROM moments m JOIN _sub_ed2 b ON b.id = m.edition_id
      WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND m.nft_id ~ '^[0-9]+$'
        AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = m.nft_id)
    )
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT f.nft_id, f.base, NULL::smallint FROM found f
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
    PERFORM set_config('enable_nestloop', 'on', true);
    PERFORM set_config('enable_mergejoin', 'on', true);
  END IF;
  RETURN n;
END
$function$;
-- <<< END verbatim seed_topshot_miskeyed_subedition_targets <<<

INSERT INTO editions VALUES
  ('00000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '10:1', 9),
  ('00000000-0000-0000-0000-000000000002', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '10:1::4', 9),
  ('00000000-0000-0000-0000-000000000003', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'bad::4', 9),
  ('00000000-0000-0000-0000-000000000004', 'dee28451-5d62-409e-a1ad-a83f763ac070', '10:1::5', 9);
INSERT INTO topshot_moment_subeditions VALUES
  ('900', '10:1', 0),
  ('901', '10:1', NULL);
INSERT INTO sales VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '900', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '901', 2),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '100', 3),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '100', 3),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '101', NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '102', 0),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '110', 3),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000004', '206', 3),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', NULL, 5),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', 'x9', 6),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '200', 7),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000003', '201', 8),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-000000000004', '202', 9),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-000000000002', '203', 9);
INSERT INTO moments VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '100'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '103'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', 'y9'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '204'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-000000000002', '205'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '900');

-- (5) the limit binds, across sources as well as inside one
SELECT _assert_eq(public.seed_topshot_miskeyed_subedition_targets(3)::text, '3', 'the limit binds');
SELECT _assert_eq((SELECT count(*)::text FROM topshot_moment_subeditions), '5', 'exactly the limit was queued');
DELETE FROM topshot_moment_subeditions WHERE nft_id NOT IN ('900','901');
SELECT _assert_eq(public.seed_topshot_miskeyed_subedition_targets(3)::text, '3', 'a later source only gets what the limit has left');
DELETE FROM topshot_moment_subeditions WHERE nft_id NOT IN ('900','901');
-- (6) a limit of 0 still queues one, as before
SELECT _assert_eq(public.seed_topshot_miskeyed_subedition_targets(0)::text, '1', 'the limit is at least one');
DELETE FROM topshot_moment_subeditions WHERE nft_id NOT IN ('900','901');
-- (1)-(4) every source, each Moment once, on its base key, nothing else; existing rows untouched
SELECT _assert_eq(public.seed_topshot_miskeyed_subedition_targets(100)::text, '5', 'the count is Moments queued, each once');
SELECT _assert_eq((SELECT string_agg(nft_id||'@'||base_external_id||'@'||coalesce(subedition_id::text,'NULL'), ',' ORDER BY nft_id) FROM topshot_moment_subeditions),
  '100@10:1@NULL,101@10:1@NULL,102@10:1@NULL,103@10:1@NULL,110@10:1@NULL,900@10:1@0,901@10:1@NULL', 'exactly the unchecked Moments on a parallel key');
SELECT _assert_eq(public.seed_topshot_miskeyed_subedition_targets(100)::text, '0', 'a re-run queues nothing');
-- (7) the planner switches do not leak out of the call
SELECT _assert_eq(current_setting('enable_nestloop')||current_setting('enable_mergejoin'), 'onon', 'planner switches are back on');

SELECT '✓ seed_topshot_miskeyed_subedition_targets invariants pass' AS result;

ROLLBACK;
