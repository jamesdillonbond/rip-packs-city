-- DB invariant: public.refresh_pack_special_serials (2026-12-30): what the #1s, jersey matches and last mints still in a drop's
-- packs are worth over ordinary copies. Claims it must keep:
--
--   1. The premium is the model's estimate minus the edition's FMV, once per SERIAL (a #1 that is also the jersey match, or the
--      last mint, is one Moment), and never below 0.
--   2. A drop with any edition whose flags were never read has NO row: "not read" is not "none left".
--   3. A read drop with no special serial left has a row at 0.
--   4. Only the current Atlas pass counts; a sold-through or unpriced edition adds nothing; a 1/1 is its own FMV.
--   5. A drop that stops qualifying retires its row; an unchanged one is not rewritten.
--
-- The function DDL below is VERBATIM from the committed migration.
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.topshot_atlas_dists (dist_id text PRIMARY KEY, editions_pass bigint, editions_done_at timestamptz);
CREATE TABLE public.topshot_atlas_dist_editions (dist_id text, atlas_edition_id text, pass bigint, remaining_count bigint, fetched_at timestamptz,
  serial_one boolean, jersey_left boolean, last_mint boolean);
CREATE TABLE public.topshot_atlas_edition_map (atlas_edition_id text PRIMARY KEY, rpc_edition_id uuid);
CREATE TABLE public.pack_drop_pool (collection_id uuid, dist_id text, edition_id uuid, pool_source text, remaining_count int, special_left smallint,
  last_refreshed_at timestamptz);
CREATE TABLE public.editions (id uuid PRIMARY KEY, circulation_count int, tier text, jersey_number int);
CREATE TABLE public.edition_fmv_current (edition_id uuid PRIMARY KEY, fmv_usd numeric, confidence text);
CREATE TABLE public.pipeline_runs_stub (pipeline text, ok boolean, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found int, p_rows_written int,
  p_rows_skipped int, p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.pipeline_runs_stub VALUES (p_pipeline, p_ok, p_extra) RETURNING 1::bigint $$;
-- the model, stubbed: a #1 is worth 10x, a last mint 3x, any other special 2x; one edition has no estimate, one estimates low
CREATE FUNCTION public.serial_fmv_estimate(p_cid uuid, p_serial int, p_circ int, p_tier text, p_fmv numeric, p_conf text, p_jersey int, p_edition uuid)
RETURNS jsonb LANGUAGE sql AS $$ SELECT CASE p_tier WHEN 'NOEST' THEN NULL WHEN 'LOWEST' THEN jsonb_build_object('estimate_usd', p_fmv / 2)
  ELSE jsonb_build_object('estimate_usd', p_fmv * CASE WHEN p_serial = 1 THEN 10 WHEN p_serial = p_circ THEN 3 ELSE 2 END) END $$;
CREATE TABLE IF NOT EXISTS public.pack_special_serials_left (
  collection_id uuid NOT NULL,
  dist_id text NOT NULL,
  copies_priced bigint NOT NULL,
  base_value_usd numeric NOT NULL,
  specials_left integer NOT NULL,
  premium_usd numeric NOT NULL,
  read_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, dist_id)
);

-- >>> BEGIN verbatim refresh_pack_special_serials (body byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.refresh_pack_special_serials()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ts constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_started timestamptz := clock_timestamp();
  v_drops int;
  v_written int;
  v_retired int;
  v_extra jsonb;
BEGIN
  -- What the #1s, jersey matches and last mints STILL IN A DROP'S PACKS are worth over an ordinary copy, by the calibrated
  -- serial model (serial_fmv_estimate). Atlas flags each one per edition while it is unopened. A drop with any edition whose
  -- flags were never read is left out: "not read" is not "none left". Not part of any published EV yet (2026-12-30).
  CREATE TEMP TABLE _sp ON COMMIT DROP AS
  WITH src AS (
    SELECT v_ts AS cid, d.dist_id, m.rpc_edition_id AS edition_id, d.remaining_count::numeric AS r,
           d.serial_one AS s1, d.jersey_left AS sj, d.last_mint AS sl, d.fetched_at AS read_at
      FROM topshot_atlas_dists t
      JOIN topshot_atlas_dist_editions d ON d.dist_id = t.dist_id AND d.pass = t.editions_pass AND d.remaining_count > 0
      LEFT JOIN topshot_atlas_edition_map m ON m.atlas_edition_id = d.atlas_edition_id
     WHERE t.editions_done_at IS NOT NULL
    UNION ALL
    SELECT v_ad, p.dist_id, p.edition_id, p.remaining_count, (p.special_left & 1) > 0, (p.special_left & 2) > 0,
           (p.special_left & 4) > 0, p.last_refreshed_at
      FROM pack_drop_pool p
     WHERE p.collection_id = v_ad AND p.pool_source = 'atlas_remaining' AND p.remaining_count > 0
  ), read_drops AS (
    SELECT cid, dist_id FROM src GROUP BY 1, 2 HAVING bool_and(s1 IS NOT NULL)
  ), priced AS (
    SELECT s.*, e.circulation_count AS c, e.tier::text AS tier, e.jersey_number AS j, f.fmv_usd AS fmv, f.confidence::text AS cf
      FROM src s
      JOIN read_drops USING (cid, dist_id)
      JOIN editions e ON e.id = s.edition_id
      JOIN edition_fmv_current f ON f.edition_id = e.id AND f.fmv_usd > 0
  )
  SELECT p.cid AS collection_id, p.dist_id, sum(p.r)::bigint AS copies_priced, round(sum(p.r * p.fmv), 2) AS base_value_usd,
         COALESCE(sum(x.n), 0)::int AS specials_left, round(COALESCE(sum(x.premium), 0), 2) AS premium_usd, min(p.read_at) AS read_at
    FROM priced p
    LEFT JOIN LATERAL (
      -- one row per SERIAL: a #1 that is also the jersey match, or the last mint, is one Moment
      SELECT count(*) AS n, sum(GREATEST(COALESCE((public.serial_fmv_estimate(p.cid, z.sn, p.c, p.tier, p.fmv, p.cf, p.j, p.edition_id)
                                                   ->> 'estimate_usd')::numeric, p.fmv) - p.fmv, 0)) AS premium
        FROM (SELECT DISTINCT v.sn FROM (VALUES (CASE WHEN p.s1 THEN 1 END), (CASE WHEN p.sj THEN p.j END), (CASE WHEN p.sl THEN p.c END)) v(sn)
               WHERE v.sn BETWEEN 1 AND p.c) z
    ) x ON p.c > 1 AND (p.s1 OR p.sj OR p.sl)
   GROUP BY 1, 2;
  SELECT count(*) INTO v_drops FROM _sp;

  INSERT INTO pack_special_serials_left AS t
         (collection_id, dist_id, copies_priced, base_value_usd, specials_left, premium_usd, read_at, updated_at)
  SELECT collection_id, dist_id, copies_priced, base_value_usd, specials_left, premium_usd, read_at, now() FROM _sp
  ON CONFLICT (collection_id, dist_id) DO UPDATE
     SET copies_priced = EXCLUDED.copies_priced, base_value_usd = EXCLUDED.base_value_usd, specials_left = EXCLUDED.specials_left,
         premium_usd = EXCLUDED.premium_usd, read_at = EXCLUDED.read_at, updated_at = now()
   WHERE (t.copies_priced, t.base_value_usd, t.specials_left, t.premium_usd, t.read_at)
         IS DISTINCT FROM (EXCLUDED.copies_priced, EXCLUDED.base_value_usd, EXCLUDED.specials_left, EXCLUDED.premium_usd, EXCLUDED.read_at);
  GET DIAGNOSTICS v_written = ROW_COUNT;
  DELETE FROM pack_special_serials_left t
   WHERE NOT EXISTS (SELECT 1 FROM _sp s WHERE s.collection_id = t.collection_id AND s.dist_id = t.dist_id);
  GET DIAGNOSTICS v_retired = ROW_COUNT;
  DROP TABLE _sp;

  v_extra := jsonb_build_object('drops', v_drops, 'written', v_written, 'retired', v_retired,
                                'ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000));
  PERFORM public.log_pipeline_run('pack-special-serials-left', v_started, v_drops, v_written, 0, true, NULL,
                                  NULL, NULL, NULL, v_extra);
  RETURN v_extra;
END;
$function$;
-- <<< END verbatim refresh_pack_special_serials <<<

CREATE FUNCTION pg_temp.e(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
INSERT INTO public.editions VALUES (pg_temp.e(1), 100, 'COMMON', 23), (pg_temp.e(2), 50, 'COMMON', 1), (pg_temp.e(3), 1, 'ULTIMATE', 7),
  (pg_temp.e(4), 100, 'COMMON', NULL), (pg_temp.e(5), 100, 'NOEST', 5), (pg_temp.e(6), 100, 'LOWEST', 5), (pg_temp.e(7), 100, 'COMMON', 5);
INSERT INTO public.edition_fmv_current SELECT pg_temp.e(n), f, 'HIGH' FROM (VALUES (1, 2), (2, 5), (3, 900), (4, 1), (5, 4), (6, 4)) v(n, f);  -- 7 has no price
INSERT INTO public.topshot_atlas_edition_map SELECT 'a' || n, pg_temp.e(n) FROM generate_series(1, 7) n;
INSERT INTO public.topshot_atlas_dists VALUES ('T1', 10, now()), ('OLD', 10, now()), ('MIX', 10, now()), ('NONE', 10, now()), ('OPEN', 10, NULL);
INSERT INTO public.topshot_atlas_dist_editions VALUES
  ('T1', 'a1', 10, 40, now(), true, true, true),     -- $2: #1 +18, #23 +2, #100 +4 = 24
  ('T1', 'a2', 10, 5, now(), true, true, false),     -- $5: jersey 1 IS the #1: +45 once
  ('T1', 'a3', 10, 1, now(), true, false, true),     -- a 1/1 is its FMV
  ('T1', 'a4', 10, 9, now(), false, true, false),    -- jersey unknown: nothing to price
  ('T1', 'a5', 10, 2, now(), true, false, false),    -- the model has no estimate
  ('T1', 'a6', 10, 2, now(), true, false, false),    -- an estimate under FMV is no premium, not a loss
  ('T1', 'a7', 10, 2, now(), true, false, false),    -- no price: left out
  ('T1', 'a1', 9, 99, now(), true, true, true),      -- an older pass
  ('OLD', 'a1', 10, 5, now(), NULL, NULL, NULL),
  ('MIX', 'a1', 10, 5, now(), true, false, false), ('MIX', 'a2', 10, 5, now(), NULL, NULL, NULL),
  ('NONE', 'a1', 10, 5, now(), false, false, false),
  ('OPEN', 'a1', 10, 5, now(), true, false, false);
INSERT INTO public.pack_drop_pool VALUES
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A1', pg_temp.e(1), 'atlas_remaining', 10, 5, now()),      -- #1 and last mint: 18 + 4
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A1', pg_temp.e(4), 'atlas_remaining', 0, 7, now()),       -- none left
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A2', pg_temp.e(1), 'gql', NULL, NULL, now()),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A3', pg_temp.e(1), 'atlas_remaining', 10, NULL, now());

DO $$
DECLARE v jsonb;
BEGIN
  v := public.refresh_pack_special_serials();
  PERFORM _assert_eq((SELECT string_agg(dist_id || ':' || specials_left || ':' || premium_usd, ' ' ORDER BY dist_id) FROM public.pack_special_serials_left),
    'A1:2:22.00 NONE:0:0.00 T1:6:69.00', 'one premium per serial; a drop not fully read has no row, one with none left has 0');
  PERFORM _assert_eq((SELECT copies_priced || '/' || base_value_usd FROM public.pack_special_serials_left WHERE dist_id = 'T1'), '59/1030.00',
    'the ordinary value beside it: priced copies of the current pass only');
  v := public.refresh_pack_special_serials();
  PERFORM _assert_eq(v->>'written', '0', 'an unchanged drop is not rewritten');
  UPDATE public.topshot_atlas_dists SET editions_done_at = NULL WHERE dist_id = 'NONE';
  v := public.refresh_pack_special_serials();
  PERFORM _assert_eq(v->>'retired', '1', 'a drop being re-read has no row until its pass closes');
  RAISE NOTICE '✓ special serials left';
END $$;

ROLLBACK;
