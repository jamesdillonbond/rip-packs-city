-- PREPARED 2026-12-29, NOT APPLIED. Waits for Trevor's yes.
-- compute_pack_ev_per_edition_weighted refuses a Top Shot pool whose editions all have the same number of copies left. That
-- guard is from the GraphQL days, when one weight meant lost counts. Atlas counts are real: 28 listed drops (13 unlisted) with
-- one, or 315, of each Moment left get no rip EV. The exemption needs an all-Atlas pool AND something left to pull.
-- Effect, read 7:40 PM PT: 41 drops priced, none above its ask (highest 0.83); two WNBA cases (8593, 8615) get an EV too;
-- 16 sealed packs in 7 saved wallets go from $165 to $389, mostly packs that count as $0 today. None are Trevor's.
-- TO APPLY: as audit_20261229_pack_ev_equal_atlas_counts; commit the full body as that migration, copy it and the fixtures
-- below into supabase/tests/compute_pack_ev_per_edition_weighted.sql, repoint the drift guard.
-- Proved on a scratch Postgres: green, the old body fails, five planted defects caught.
-- anon-exec: unchanged, CREATE OR REPLACE of an existing function.
-- REVERT: CREATE OR REPLACE from 20261018163817.

SET LOCAL lock_timeout = '3s';

DO $mig$
DECLARE
  f regprocedure := 'public.compute_pack_ev_per_edition_weighted(uuid,text,numeric,integer)';
  d text := pg_get_functiondef(f);
  e text[] := ARRAY[
    [$e$  v_live_distinct_weights   int;
$e$, $e$  v_live_distinct_weights   int;
  v_all_atlas               boolean;
$e$],
    [$e$    SELECT count(*), count(DISTINCT drop_weight), COALESCE(sum(drop_weight),0)
      INTO v_live_rows, v_live_distinct_weights, v_sum_dw
$e$, $e$    SELECT count(*), count(DISTINCT drop_weight), COALESCE(sum(drop_weight),0),
           bool_and(pool_source IS NOT DISTINCT FROM 'atlas')
      INTO v_live_rows, v_live_distinct_weights, v_sum_dw, v_all_atlas
$e$],
    [$e$    IF v_live_rows = 0 OR (v_live_rows > 1 AND v_live_distinct_weights <= 1) THEN
$e$, $e$    -- One weight for every edition used to mean a GraphQL pool that had lost its counts. An Atlas pool's
    -- weights ARE the copies left, so equal weights are a real pool: five Moments left, one of each
    -- (2026-12-29: 28 listed drops had no EV for it). Only while Atlas still counts something left: a
    -- sold-out drop keeps its last list, which nothing can be pulled from.
    IF v_live_rows = 0
       OR (v_live_rows > 1 AND v_live_distinct_weights <= 1
           AND NOT (v_all_atlas AND EXISTS (SELECT 1 FROM topshot_atlas_dists t
                                             WHERE t.dist_id = p_dist_id AND t.remaining_total > 0))) THEN
$e$]
  ];
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = f) <> '8a436b28337139743e36677259d84723' THEN RAISE EXCEPTION '% is not the expected body', f; END IF;
  FOR i IN 1 .. array_length(e, 1) LOOP
    IF length(d) - length(replace(d, e[i][1], '')) <> length(e[i][1]) THEN RAISE EXCEPTION 'edit % does not match exactly once', i; END IF;
    d := replace(d, e[i][1], e[i][2]);
  END LOOP;
  EXECUTE d;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = f) <> 'b1a1122aa20e8234e2703800c22b6bf5' THEN RAISE EXCEPTION 'result differs from the committed body'; END IF;
END $mig$;

-- ── Fixtures, before the last SELECT. pack_drop_pool gains `pool_source text`, and: ──
-- CREATE TABLE topshot_atlas_dists (dist_id text PRIMARY KEY, remaining_total bigint);
-- -- ── 2026-12-29: equal copies left, counted by Atlas, is a real pool ──────────
-- -- U1 Atlas, 2 of each left -> priced at the plain mean. U2 the same pool in a sold-out drop. U3 one row not from
-- -- Atlas. U4 Atlas, but no summary says anything is left. U5 a drained Atlas edition (weight 0) changes nothing.
-- INSERT INTO topshot_atlas_dists VALUES ('U1', 4), ('U2', 0), ('U3', 4), ('U5', 4);
-- INSERT INTO pack_drop_pool (collection_id, dist_id, edition_id, drop_weight, pool_source)
--   SELECT collection_id, u, edition_id, 0.5, CASE WHEN u = 'U3' AND rn = 2 THEN NULL ELSE 'atlas' END
--     FROM (SELECT *, row_number() OVER (ORDER BY edition_id) rn FROM pack_drop_pool
--            WHERE dist_id = 'D2' AND collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd') d, unnest(ARRAY['U1','U2','U3','U4','U5']) u;
-- INSERT INTO pack_drop_pool (collection_id, dist_id, edition_id, drop_weight, pool_source)
--   SELECT collection_id, 'U5', edition_id, 0, 'atlas' FROM pack_drop_pool WHERE dist_id = 'D2' LIMIT 1;
-- SELECT _assert_eq((compute_pack_ev_per_edition_weighted('95f28a17-224a-4025-96ad-adf8a4c63bfd','U1',10,2)->>'gross_ev'),
--   '110.00', 'U1 equal Atlas counts price at the plain mean: (10 + 100) / 2 x 2 Moments');
-- SELECT _assert_eq((compute_pack_ev_per_edition_weighted('95f28a17-224a-4025-96ad-adf8a4c63bfd','U5',10,2)->>'gross_ev'),
--   '110.00', 'U5 a sold-out edition beside them moves nothing');
-- SELECT _assert_eq((compute_pack_ev_per_edition_weighted('95f28a17-224a-4025-96ad-adf8a4c63bfd','U2',10,2)->>'reason'),
--   'no_varied_remaining_pool', 'U2 CONTROL: a sold-out drop is still refused');
-- SELECT _assert_eq((compute_pack_ev_per_edition_weighted('95f28a17-224a-4025-96ad-adf8a4c63bfd','U3',10,2)->>'reason'),
--   'no_varied_remaining_pool', 'U3 CONTROL: a pool not wholly from Atlas is still refused');
-- SELECT _assert_eq((compute_pack_ev_per_edition_weighted('95f28a17-224a-4025-96ad-adf8a4c63bfd','U4',10,2)->>'reason'),
--   'no_varied_remaining_pool', 'U4 CONTROL: no Atlas count of what is left, still refused');
