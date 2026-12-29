-- DB invariant: public.fill_topshot_pack_slots_from_atlas — a drop with no Moments-per-pack count gets it from Atlas.
-- Pins the 2026-12-28 finding: 425 drops held the key with a JSON null in it, `? 'number_of_pack_slots'` read that as filled,
-- and their expected value was computed for one Moment a pack. A null value is filled now; a real count is never replaced.
-- VERBATIM from the migration; __tests__/db-invariants-drift-guard.test.ts fails CI on drift. Rolled back: no residue.
BEGIN;
CREATE TABLE topshot_atlas_dists (dist_id text, summary_fetched_at timestamptz, total_pack_count bigint, original_by_tier jsonb);
CREATE TABLE pack_distributions (collection_id uuid, dist_id text, metadata jsonb, updated_at timestamptz);
CREATE TABLE runs (extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p text, ok boolean, extra jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO runs VALUES (extra) $$;
CREATE OR REPLACE FUNCTION public.fill_topshot_pack_slots_from_atlas()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_ids   text[];
  v_extra jsonb;
BEGIN
  WITH src AS (
    SELECT a.dist_id,
           round((SELECT sum(v::numeric) FROM jsonb_each_text(a.original_by_tier) t(k, v))
                 / a.total_pack_count)::int AS slots
      FROM public.topshot_atlas_dists a
     WHERE a.summary_fetched_at IS NOT NULL
       AND a.total_pack_count > 0
       AND a.original_by_tier IS NOT NULL
  ), upd AS (
    UPDATE public.pack_distributions pd
       SET metadata = COALESCE(pd.metadata, '{}'::jsonb)
                      || jsonb_build_object('number_of_pack_slots', s.slots, 'slots_source', 'atlas_counts'),
           updated_at = now()
      FROM src s
     WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND pd.dist_id = s.dist_id
       AND s.slots >= 1
       AND pd.metadata->>'number_of_pack_slots' IS NULL
    RETURNING pd.dist_id
  )
  SELECT array_agg(u.dist_id ORDER BY u.dist_id) INTO v_ids FROM upd u;

  v_extra := jsonb_build_object('filled', coalesce(cardinality(v_ids), 0),
                                'dist_ids', coalesce(to_jsonb(v_ids), '[]'::jsonb));
  PERFORM public.log_pipeline_run('topshot-pack-slots-from-atlas', true, v_extra);
  RETURN jsonb_build_object('ok', true) || v_extra;
END
$function$;
INSERT INTO topshot_atlas_dists SELECT d, now(), 10, '{"common":"40","rare":"10"}' FROM unnest(ARRAY['1','2','3','4']) d;
INSERT INTO pack_distributions VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '1', '{"number_of_pack_slots": null, "k": 1}'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2', NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '3', '{"number_of_pack_slots": 7}'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '4', '{"k": 2}'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '5', '{"number_of_pack_slots": null}');
SELECT _assert_eq((fill_topshot_pack_slots_from_atlas() -> 'dist_ids')::text, '["1", "2", "4"]', 'null value, no metadata and no key are filled');
SELECT _assert_eq((SELECT string_agg(dist_id || ':' || coalesce(metadata ->> 'number_of_pack_slots', 'null'), ' ' ORDER BY dist_id) FROM pack_distributions),
  '1:5 2:5 3:7 4:5 5:null', 'a real count stands; a drop Atlas never answered for stays unknown');
SELECT _assert_eq((SELECT metadata ->> 'k' FROM pack_distributions WHERE dist_id = '1'), '1', 'the rest of the metadata is kept');
SELECT _assert_eq(fill_topshot_pack_slots_from_atlas() ->> 'filled', '0', 'a second run has nothing to do');
SELECT '✓ fill_topshot_pack_slots_from_atlas invariants pass' AS result;
ROLLBACK;
