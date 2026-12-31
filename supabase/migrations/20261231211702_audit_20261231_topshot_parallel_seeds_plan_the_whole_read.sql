-- 2026-12-31: follow-up to 20261231211205. The three functions that queue Top Shot Moments for the "is this a parallel?"
-- check now plan each read for the whole set.
--
-- Why: that migration measured the read alone, with a limit of 15,000 on another list. Inside the function, with DISTINCT ON
-- and LIMIT 5,000 in one SELECT, the planner took the walk that yields rows in id order, over every sale, and was cut off at
-- 2 minutes. The read is now a MATERIALIZED step and the LIMIT is applied to its result; the sales read is one index-only
-- lookup per edition.
--
-- Measured by running the live functions from cold: miskeyed 43.6 s, 341k blocks, 780 Moments queued (was cut off at 110 s,
-- 4.0M blocks a call); recent, limit 1,500: 50.8 s, 838k blocks, 1,500 queued (was cut off at 120 s, 2.1M a call).
--
-- anon-exec: unchanged (seed_topshot_miskeyed_subedition_targets) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (seed_topshot_recent_base_subedition_targets) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (seed_topshot_held_base_subedition_targets) — CREATE OR REPLACE of an existing fn; ACL preserved, asserted below.
--
-- Revert: the bodies from before today: 20260704210000 (recent), 20261201004113 (held), and for miskeyed the copy at the
-- end of 20261231211205.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.seed_topshot_miskeyed_subedition_targets(integer)'::regprocedure) <> 'dd0ca644cc3abf1f46bd18beb16ab6a3'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.seed_topshot_recent_base_subedition_targets(integer,integer)'::regprocedure) <> '1b085c7a3e350ce5229eb3ef2dcc28cf'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.seed_topshot_held_base_subedition_targets(integer)'::regprocedure) <> '6d0cc537e8adff6f30ee9ff91f6b3697' THEN
    RAISE EXCEPTION 'a seed function changed since this was written';
  END IF;
END
$guard$;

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

DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
             AND proname IN ('seed_topshot_miskeyed_subedition_targets','seed_topshot_recent_base_subedition_targets','seed_topshot_held_base_subedition_targets')
             AND has_function_privilege('anon', oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'anon can execute a seed function';
  END IF;
END
$check$;
