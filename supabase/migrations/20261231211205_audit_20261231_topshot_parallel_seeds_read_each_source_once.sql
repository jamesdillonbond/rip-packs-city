-- 2026-12-31: the three functions that queue Top Shot Moments for the "is this a parallel?" check read their sources
-- the short way. Called daily by /api/admin/drain-conflated-subeditions (12:30 PM PT).
--
-- Why: seed_topshot_miskeyed_… (110 s) and seed_topshot_recent_base_… (120 s) were cut off by their own limit on most
-- days (12-28, 12-29, 12-31), and a cut-off queues nothing. 53,334 Moments on current-season Standard editions had never been
-- checked. Until a Moment is checked, a parallel can be priced as its Standard version.
--
-- What: the same Moments qualify; which ones go first under the limit was never ordered. The edition list is ANALYZEd,
-- each source is read once.
-- ⚠ Not enough by itself: with the LIMIT in the same SELECT the planner walked every sale in id order and the miskeyed
-- step still died at 2 minutes. 20261231211702, five minutes later, is the version that works.
--
-- anon-exec: unchanged (seed_topshot_miskeyed_subedition_targets) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (seed_topshot_recent_base_subedition_targets) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (seed_topshot_held_base_subedition_targets) — CREATE OR REPLACE of an existing fn; ACL preserved, asserted below.
--
-- Revert: re-apply the bodies from 20260704210000 (recent, md5 24ac02cf…) and 20261201004113 (held). The miskeyed body
-- was never committed; it is, word for word (md5 ec229aac…), at the end of this file.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.seed_topshot_miskeyed_subedition_targets(integer)'::regprocedure) <> 'ec229aac252aebcc5d457ece8c4a76a2'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.seed_topshot_recent_base_subedition_targets(integer,integer)'::regprocedure) <> '24ac02cf7fab3bba94a865cfe691fb89'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.seed_topshot_held_base_subedition_targets(integer)'::regprocedure) <> '4ce6a40b368f41867fc539a094225b93' THEN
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
  DROP TABLE IF EXISTS _sub_ed2;
  CREATE TEMP TABLE _sub_ed2 ON COMMIT DROP AS
  SELECT x.id, x.base
  FROM (SELECT id, split_part(external_id,'::',1) AS base
        FROM editions WHERE collection_id = v_ts AND external_id ~ '::') x
  WHERE x.base ~ '^[0-9]+:[0-9]+$';
  ANALYZE _sub_ed2;

  -- Sales with a serial: idx_sales_<year>_ts_edserial_collide alone. Its conditions are repeated literally.
  IF n < v_limit THEN
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (s.nft_id) s.nft_id, b.base, NULL::smallint
    FROM sales s JOIN _sub_ed2 b ON b.id = s.edition_id
    WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND s.serial_number > 0 AND s.nft_id IS NOT NULL
      AND s.nft_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = s.nft_id)
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- Sales with no serial (NULL or 0): idx_sales_<year>_serial_backfill_targets, a few thousand rows.
  IF n < v_limit THEN
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (s.nft_id) s.nft_id, b.base, NULL::smallint
    FROM sales s JOIN _sub_ed2 b ON b.id = s.edition_id
    WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (s.serial_number IS NULL OR s.serial_number = 0) AND s.nft_id IS NOT NULL
      AND s.nft_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = s.nft_id)
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- moments is 31,558 blocks: one pass and a hash, not a lookup per edition and row (over 55 s).
  IF n < v_limit THEN
    PERFORM set_config('enable_nestloop', 'off', true);
    PERFORM set_config('enable_mergejoin', 'off', true);
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (m.nft_id) m.nft_id, b.base, NULL::smallint
    FROM moments m JOIN _sub_ed2 b ON b.id = m.edition_id
    WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND m.nft_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = m.nft_id)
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
  v_min := COALESCE(p_min_series,
    GREATEST(7, (SELECT max(series) FROM editions WHERE collection_id = v_ts) - 1));

  DROP TABLE IF EXISTS _recent_base;
  CREATE TEMP TABLE _recent_base ON COMMIT DROP AS
    SELECT id, external_id::text AS base FROM editions
    WHERE collection_id = v_ts AND external_id ~ '^[0-9]+:[0-9]+$' AND series >= v_min;
  ANALYZE _recent_base;

  -- Sales with a serial: idx_sales_<year>_ts_edserial_collide alone. Its conditions are repeated literally.
  IF n < v_limit THEN
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (s.nft_id) s.nft_id, b.base, NULL::smallint
    FROM sales s JOIN _recent_base b ON b.id = s.edition_id
    WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND s.serial_number > 0 AND s.nft_id IS NOT NULL
      AND s.nft_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = s.nft_id)
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- Sales with no serial (NULL or 0): idx_sales_<year>_serial_backfill_targets, a few thousand rows.
  IF n < v_limit THEN
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (s.nft_id) s.nft_id, b.base, NULL::smallint
    FROM sales s JOIN _recent_base b ON b.id = s.edition_id
    WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND (s.serial_number IS NULL OR s.serial_number = 0) AND s.nft_id IS NOT NULL
      AND s.nft_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = s.nft_id)
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- Held Moments: idx_wmc_coll_ek_serial_cover alone.
  IF n < v_limit THEN
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (wm.moment_id) wm.moment_id, b.base, NULL::smallint
    FROM wallet_moments_cache wm JOIN _recent_base b ON b.base = wm.edition_key
    WHERE wm.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND wm.moment_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = wm.moment_id)
    LIMIT v_limit - n
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END IF;
  -- moments is 31,558 blocks: one pass and a hash, not a lookup per edition and row (over 55 s).
  IF n < v_limit THEN
    PERFORM set_config('enable_nestloop', 'off', true);
    PERFORM set_config('enable_mergejoin', 'off', true);
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (m.nft_id) m.nft_id, b.base, NULL::smallint
    FROM moments m JOIN _recent_base b ON b.id = m.edition_id
    WHERE m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND m.nft_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = m.nft_id)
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
  DROP TABLE IF EXISTS _par_base;
  CREATE TEMP TABLE _par_base ON COMMIT DROP AS
  SELECT DISTINCT x.base
  FROM (SELECT split_part(e.external_id, '::', 1) AS base
        FROM editions e WHERE e.collection_id = v_ts AND e.external_id LIKE '%::%') x
  WHERE x.base ~ '^[0-9]+:[0-9]+$';
  ANALYZE _par_base;

  -- Held Moments: idx_wmc_coll_ek_serial_cover alone.
  IF n < v_limit THEN
    INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
    SELECT DISTINCT ON (wm.moment_id) wm.moment_id, b.base, NULL::smallint
    FROM wallet_moments_cache wm JOIN _par_base b ON b.base = wm.edition_key
    WHERE wm.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND wm.moment_id ~ '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = wm.moment_id)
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

-- The miskeyed body this replaced:
-- CREATE OR REPLACE  FUNCTION public.seed_topshot_miskeyed_subedition_targets(p_limit integer DEFAULT 5000)
--  RETURNS integer
--  LANGUAGE plpgsql
--  SECURITY DEFINER
--  SET search_path TO 'public'
--  SET statement_timeout TO '110s'
-- AS $function$
-- DECLARE
--   v_ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
--   n integer := 0;
-- BEGIN
--   DROP TABLE IF EXISTS _sub_ed2;
--   CREATE TEMP TABLE _sub_ed2 ON COMMIT DROP AS
--   SELECT id, split_part(external_id,'::',1) AS base
--   FROM editions WHERE collection_id = v_ts AND external_id ~ '::';
--   INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
--   SELECT cur.nft_id, cur.base, NULL::smallint
--   FROM (
--     SELECT DISTINCT m.nft_id, se.base
--     FROM moments m JOIN _sub_ed2 se ON se.id = m.edition_id
--     WHERE m.collection_id = v_ts AND m.nft_id ~ '^[0-9]+$' AND se.base ~ '^[0-9]+:[0-9]+$'
--     UNION
--     SELECT DISTINCT s.nft_id, se.base
--     FROM sales s JOIN _sub_ed2 se ON se.id = s.edition_id
--     WHERE s.collection_id = v_ts AND s.nft_id ~ '^[0-9]+$' AND se.base ~ '^[0-9]+:[0-9]+$'
--   ) cur
--   WHERE NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions t WHERE t.nft_id = cur.nft_id)
--   LIMIT greatest(1, p_limit)
--   ON CONFLICT (nft_id) DO NOTHING;
--   GET DIAGNOSTICS n = ROW_COUNT;
--   RETURN n;
-- END
-- $function$;
