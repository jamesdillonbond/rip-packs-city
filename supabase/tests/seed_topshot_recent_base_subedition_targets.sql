-- DB invariant: public.seed_topshot_recent_base_subedition_targets(integer, integer) → integer
-- queues never-checked Top Shot Moments on current-season Standard editions.
--
-- Pins:
--   1. A Moment sold, held or recorded on a Standard edition of the newest two series and never checked is queued, unchecked.
--   2. A sale with no serial (NULL or 0) counts too.
--   3. A Moment found in several places is queued once; one already checked or already waiting is left as it is.
--   4. A parallel edition, an older or unknown series, a malformed key, a non-numeric id and another collection are not queued.
--   5. The limit binds over all sources together and is at least one.
--   6. p_min_series sets the first series.  7. The default never goes below series 7; planner switches are restored.
--
-- The function DDL below is a VERBATIM copy of the committed migration; __tests__/db-invariants-drift-guard.test.ts
-- fails CI if this copy drifts from it. Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE editions (id uuid PRIMARY KEY, collection_id uuid, external_id varchar, series int);
CREATE TABLE sales (collection_id uuid, edition_id uuid, nft_id varchar, serial_number int);
CREATE TABLE moments (collection_id uuid, edition_id uuid, nft_id varchar);
CREATE TABLE wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text, edition_key text);
CREATE TABLE topshot_moment_subeditions (nft_id text PRIMARY KEY, base_external_id text, subedition_id smallint);

-- >>> BEGIN verbatim seed_topshot_recent_base_subedition_targets (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.seed_topshot_recent_base_subedition_targets(p_limit integer DEFAULT 15000, p_min_series integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_min int;
  v_limit integer := greatest(1, p_limit);
  n integer := 0;
  k integer := 0;
BEGIN
  -- 2026-12-31: the list of editions is ANALYZEd. Without counts the planner took it for a handful, and did one lookup
  -- per row in the sales, the holdings and the 3.1M-row queue: up to 4.0M blocks, past this function's own limit on most days.
  -- One read per source, each stopping when the limit is reached; a Moment found twice is queued once.
  -- Each read is MATERIALIZED on purpose: with the LIMIT beside it the planner walks every sale in id order (over 2 min).
  v_min := COALESCE(p_min_series,
    GREATEST(7, (SELECT max(series) FROM editions WHERE collection_id = v_ts) - 1));

  DROP TABLE IF EXISTS _recent_base;
  CREATE TEMP TABLE _recent_base ON COMMIT DROP AS
    SELECT id, external_id::text AS base FROM editions
    WHERE collection_id = v_ts AND external_id ~ '^[0-9]+:[0-9]+$' AND series >= v_min;
  ANALYZE _recent_base;

  -- Sales with a serial: idx_sales_<year>_ts_edserial_collide alone. Its conditions are repeated literally; OFFSET 0 keeps
  -- it to one lookup per edition (0.23M blocks) instead of every sale (1.7M).
  IF n < v_limit THEN
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (s.nft_id) s.nft_id AS nft_id, b.base AS base
      FROM _recent_base b CROSS JOIN LATERAL (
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
      FROM sales s JOIN _recent_base b ON b.id = s.edition_id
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
  -- Held Moments: idx_wmc_coll_ek_serial_cover alone.
  IF n < v_limit THEN
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (wm.moment_id) wm.moment_id AS nft_id, b.base AS base
      FROM wallet_moments_cache wm JOIN _recent_base b ON b.base = wm.edition_key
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
  -- moments is 31,558 blocks: one pass and a hash, not a lookup per edition and row (over 55 s).
  IF n < v_limit THEN
    PERFORM set_config('enable_nestloop', 'off', true);
    PERFORM set_config('enable_mergejoin', 'off', true);
    WITH found AS MATERIALIZED (
      SELECT DISTINCT ON (m.nft_id) m.nft_id AS nft_id, b.base AS base
      FROM moments m JOIN _recent_base b ON b.id = m.edition_id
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
-- <<< END verbatim seed_topshot_recent_base_subedition_targets <<<

INSERT INTO editions VALUES
  ('00000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '10:1', 9),
  ('00000000-0000-0000-0000-000000000002', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '10:1::4', 9),
  ('00000000-0000-0000-0000-000000000003', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '11:1', 8),
  ('00000000-0000-0000-0000-000000000004', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '12:1', 7),
  ('00000000-0000-0000-0000-000000000005', 'dee28451-5d62-409e-a1ad-a83f763ac070', '13:1', 9),
  ('00000000-0000-0000-0000-000000000006', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'junk', 9),
  ('00000000-0000-0000-0000-000000000007', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '14:1', NULL);
INSERT INTO topshot_moment_subeditions VALUES
  ('900', '10:1', 0),
  ('901', '10:1', NULL);
INSERT INTO sales VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '900', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '901', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '100', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000003', '101', NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000003', '102', 0),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', 'x1', 4),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', NULL, 4),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000002', '200', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000004', '201', 1),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-000000000005', '202', 1),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-000000000001', '203', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000006', '204', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000007', '205', 1),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000005', '210', 1);
INSERT INTO wallet_moments_cache VALUES
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '100', '10:1'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '103', '10:1'),
  ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '103', '10:1'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'x2', '10:1'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '206', '12:1'),
  ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', '207', '10:1');
INSERT INTO moments VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '103'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000003', '104'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000003', 'y2'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000004', '208'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-000000000001', '209'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-000000000001', '901');

-- (5) the limit binds over all sources together
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(4)::text, '4', 'the limit binds');
SELECT _assert_eq((SELECT count(*)::text FROM topshot_moment_subeditions), '6', 'exactly the limit was queued');
DELETE FROM topshot_moment_subeditions WHERE nft_id NOT IN ('900','901');
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(2)::text, '2', 'a later source only gets what the limit has left');
DELETE FROM topshot_moment_subeditions WHERE nft_id NOT IN ('900','901');
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(0)::text, '1', 'the limit is at least one');
DELETE FROM topshot_moment_subeditions WHERE nft_id NOT IN ('900','901');
-- (1)-(4) the newest two series, every source, each once
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(100)::text, '5', 'the count is Moments queued, each once');
SELECT _assert_eq((SELECT string_agg(nft_id||'@'||base_external_id||'@'||coalesce(subedition_id::text,'NULL'), ',' ORDER BY nft_id) FROM topshot_moment_subeditions),
  '100@10:1@NULL,101@11:1@NULL,102@11:1@NULL,103@10:1@NULL,104@11:1@NULL,900@10:1@0,901@10:1@NULL', 'exactly the unchecked Moments on a recent Standard key');
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(100)::text, '0', 'a re-run queues nothing');
-- (6) an explicit first series widens or narrows the window
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(100, 7)::text, '3', 'p_min_series 7 adds the older series');
SELECT _assert_eq((SELECT string_agg(nft_id, ',' ORDER BY nft_id) FROM topshot_moment_subeditions WHERE base_external_id = '12:1'), '201,206,208', 'from every source');
-- (7) the default never goes below series 7
UPDATE editions SET series = 5 WHERE series IN (8, 9);
UPDATE editions SET series = 6 WHERE external_id = '12:1';
DELETE FROM topshot_moment_subeditions;
SELECT _assert_eq(public.seed_topshot_recent_base_subedition_targets(100)::text, '0', 'series 6 and below stay out by default');
SELECT _assert_eq(current_setting('enable_nestloop')||current_setting('enable_mergejoin'), 'onon', 'planner switches are back on');

SELECT '✓ seed_topshot_recent_base_subedition_targets invariants pass' AS result;

ROLLBACK;
