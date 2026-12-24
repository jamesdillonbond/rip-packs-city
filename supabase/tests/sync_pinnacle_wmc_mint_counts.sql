-- DB invariant: public.sync_pinnacle_wmc_mint_counts — the catalogue route's own heal for the mint counts it
-- has just changed (app/api/admin/backfill-pinnacle-catalog). Before it, a Pinnacle wallet row followed a raised
-- pinnacle_catalog.total_minted only on its render's hour of the 24-slot drift rotation: up to 24 h behind
-- while a set was minting (2,314 rows behind on 2026-12-23).
--
-- Pins:
--   * only the NAMED renders are touched, and only Pinnacle rows whose mint_count differs from the catalog count
--     (a NULL mint_count is filled);
--   * a NULL catalog count is never written, a render with no catalog row is ignored;
--   * nothing but mint_count changes on a row;
--   * the return is {"picked", "written"}: rows found behind and rows the UPDATE wrote; a second call finds 0;
--   * at most `limit` rows a call, and repeated calls drain a render (picked = limit means "call again");
--   * the limit is clamped to 1-1000 and defaults to 200; an empty or NULL list does nothing.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261224031404_audit_20261223_pinnacle_wmc_mint_sync_and_trimmed_names.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.wallet_moments_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, moment_id text, render_id text,
  character_name text, set_name text, mint_count int);
CREATE TABLE public.pinnacle_catalog (render_id text PRIMARY KEY, character_name text, total_minted int);

-- >>> BEGIN verbatim sync_pinnacle_wmc_mint_counts (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.sync_pinnacle_wmc_mint_counts(p_render_ids text[], p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_limit   integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
  v_picked  integer := 0;
  v_written integer := 0;
BEGIN
  -- 2026-12-23: the catalogue route's own heal for the mint counts it has just changed. `picked` is the rows
  --   found behind (at most v_limit), `written` the UPDATE's own ROW_COUNT; picked = v_limit means "call again".
  --   The pick starts from the named catalog rows (primary key) and probes each render's wallet rows by
  --   idx_wmc_render_id; the OFFSET 0 fence keeps it a per-render probe, as in derive_pinnacle_wmc_drift_slot.
  --   A NULL catalog count is never written (the derive functions keep the row's own count there too).
  IF p_render_ids IS NULL OR cardinality(p_render_ids) = 0 THEN
    RETURN jsonb_build_object('picked', 0, 'written', 0);
  END IF;
  WITH pick AS MATERIALIZED (
    SELECT w0.id, c.total_minted
      FROM pinnacle_catalog c
      CROSS JOIN LATERAL (
        SELECT w1.id
          FROM wallet_moments_cache w1
         WHERE w1.render_id = c.render_id
           AND w1.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'
           AND w1.mint_count IS DISTINCT FROM c.total_minted
        OFFSET 0
      ) w0
     WHERE c.render_id = ANY (p_render_ids)
       AND c.total_minted IS NOT NULL
     LIMIT v_limit
  ),
  upd AS (
    UPDATE wallet_moments_cache w
       SET mint_count = p.total_minted
      FROM pick p
     WHERE w.id = p.id
       AND w.mint_count IS DISTINCT FROM p.total_minted
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM pick)::int, (SELECT count(*) FROM upd)::int INTO v_picked, v_written;
  RETURN jsonb_build_object('picked', v_picked, 'written', v_written);
END;
$function$;
-- <<< END verbatim sync_pinnacle_wmc_mint_counts <<<

\set pin '''7dd9dd11-e8b6-45c4-ac99-71331f959714'''
\set ts  '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''

INSERT INTO public.pinnacle_catalog VALUES
  ('R-A',     'Cinderella', 307),
  ('R-B',     'Snow White', 320),
  ('R-NULL',  'Simba',      NULL),
  ('R-OTHER', 'Dory',       99);

INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, character_name, set_name, mint_count) VALUES
  (:pin::uuid, 'a1', 'R-A',     'Cinderella', 'Gingerbread', 276),   -- behind
  (:pin::uuid, 'a2', 'R-A',     'Cinderella', 'Gingerbread', 276),   -- behind
  (:pin::uuid, 'a3', 'R-A',     NULL,           NULL,            NULL),  -- no count yet: filled
  (:pin::uuid, 'a4', 'R-A',     'Cinderella', 'Gingerbread', 307),   -- already current
  (:pin::uuid, 'b1', 'R-B',     'Snow White', 'Gingerbread', 278),   -- behind
  (:pin::uuid, 'n1', 'R-NULL',  'Simba',      'Pride Rock',  7),     -- the catalog has no count: kept
  (:pin::uuid, 'o1', 'R-OTHER', 'Dory',       'Reef',        90),    -- behind, but its render is NOT named
  (:pin::uuid, 'x1', 'R-GONE',  'Nobody',     'Nowhere',     5),     -- no catalog row
  (:ts::uuid,  't1', 'R-A',     'Cinderella', 'Gingerbread', 276);   -- not Pinnacle: untouched

SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-A', 'R-B', 'R-NULL', 'R-GONE', 'R-NOT-A-RENDER'])::text,
  '{"picked": 4, "written": 4}', 'the four rows behind on the named renders are picked and written');
SELECT _assert_eq((SELECT string_agg(moment_id || '=' || COALESCE(mint_count::text, 'null'), ',' ORDER BY moment_id) FROM public.wallet_moments_cache),
  'a1=307,a2=307,a3=307,a4=307,b1=320,n1=7,o1=90,t1=276,x1=5',
  'named renders follow the catalog; a NULL catalog count, an unnamed render, a render with no catalog row and a non-Pinnacle row are left alone');
SELECT _assert_eq((SELECT string_agg(moment_id || '=' || COALESCE(character_name, 'null') || '/' || COALESCE(set_name, 'null'), ',' ORDER BY moment_id)
                     FROM public.wallet_moments_cache WHERE moment_id IN ('a1', 'a3', 'b1')),
  'a1=Cinderella/Gingerbread,a3=null/null,b1=Snow White/Gingerbread', 'nothing but mint_count changes on a row');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-A', 'R-B', 'R-NULL', 'R-GONE'])::text,
  '{"picked": 0, "written": 0}', 'a second call finds nothing behind');

-- A count that went DOWN in the catalog is followed too (the catalog is the source; the route only ever raises it).
UPDATE public.pinnacle_catalog SET total_minted = 300 WHERE render_id = 'R-A';
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-A'])::text, '{"picked": 4, "written": 4}', 'every Pinnacle row of the render follows a changed count');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE render_id = 'R-A' AND collection_id = :pin::uuid AND mint_count = 300), '4', 'all four read the new count');
SELECT _assert_eq((SELECT mint_count::text FROM public.wallet_moments_cache WHERE moment_id = 't1'), '276', 'the non-Pinnacle row on the same render is still untouched');

-- The row bound. 450 rows behind on one render: 200, 200, then 50 (picked < limit means done), then nothing.
INSERT INTO public.pinnacle_catalog VALUES ('R-BIG', 'Stitch', 1000);
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, mint_count)
  SELECT :pin::uuid, 'big-' || g, 'R-BIG', 900 FROM generate_series(1, 450) g;
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG', 'R-A'])::text, '{"picked": 200, "written": 200}', 'the default limit is 200 rows a call');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE render_id = 'R-BIG' AND mint_count = 900), '250', 'the rows past the limit wait for the next call');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG', 'R-A'], 200)::text, '{"picked": 200, "written": 200}', 'the next call starts on what is left');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG', 'R-A'], 200)::text, '{"picked": 50, "written": 50}', 'the last call comes back short of the limit');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE render_id = 'R-BIG' AND mint_count = 1000), '450', 'three calls drain the render');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG', 'R-A'], 200)::text, '{"picked": 0, "written": 0}', 'and a fourth finds nothing');

-- The limit is clamped to 1-1000, and a NULL limit is the default.
UPDATE public.pinnacle_catalog SET total_minted = 1001 WHERE render_id = 'R-BIG';
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG'], 0)::text, '{"picked": 1, "written": 1}', 'a limit below 1 is 1');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG'], -5)::text, '{"picked": 1, "written": 1}', 'a negative limit is 1');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG'], NULL)::text, '{"picked": 200, "written": 200}', 'a NULL limit is the default');
INSERT INTO public.wallet_moments_cache (collection_id, moment_id, render_id, mint_count)
  SELECT :pin::uuid, 'more-' || g, 'R-BIG', 900 FROM generate_series(1, 1200) g;
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY['R-BIG'], 50000)::text, '{"picked": 1000, "written": 1000}', 'a limit above 1000 is 1000');

-- An empty or NULL list does nothing (and says so in the same shape).
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(ARRAY[]::text[])::text, '{"picked": 0, "written": 0}', 'an empty list writes nothing');
SELECT _assert_eq(public.sync_pinnacle_wmc_mint_counts(NULL)::text, '{"picked": 0, "written": 0}', 'a NULL list writes nothing');
SELECT _assert_eq((SELECT count(*)::text FROM public.wallet_moments_cache WHERE render_id = 'R-BIG' AND mint_count <> 1001), '448', 'the rows the clamped calls did not reach are still behind');

SELECT '✓ sync_pinnacle_wmc_mint_counts: all assertions passed' AS result;

ROLLBACK;
