-- 2026-12-12 (follow-up, same session) — the Top Shot offer-floor lane also pushes its lifted prices to
-- wallet holdings.
--
-- Why: 20261212215955 lifts the newest snapshot IN PLACE. edition pages and edition_fmv_current (its
-- incremental leg re-reads by updated_at) see that; wallet_moments_cache does not — its lane,
-- refresh_wmc_fmv_changed, selects snapshots by computed_at. After the first tick (2:04 PM PT, 67
-- editions lifted) Run It Back Mo Williams read $16 on its edition page and $15.48 in the 5,020 wallet
-- holder rows of the 67 editions.
--
-- What: a guarded second step in lift_topshot_fmv_to_open_offer(): every in-place _bidfloor correction
-- from the last day that is still its edition's newest snapshot and not yet in rwfc_applied is applied to
-- wallet_moments_cache (fmv_usd + fmv_confidence) and recorded in rwfc_applied — the same apply and record
-- the wallet-cache lane does. 200 editions per tick; lock_timeout 5 s; its own exception block.
--
-- Revert: CREATE OR REPLACE the function from 20261212215955 (drops the push; the lift stays).

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.lift_topshot_fmv_to_open_offer()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  c_topshot constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_started timestamptz := clock_timestamp();
  v_cand    int := 0;
  v_lifted  int := 0;
  v_usd     numeric := 0;
  v_rows    jsonb := '[]'::jsonb;
  v_result  jsonb;
  v_push_eds  int := 0;
  v_push_rows int := 0;
  v_push_err  text;
BEGIN
  WITH bid AS MATERIALIZED (
    -- index-only on idx_offers_open_edition_rollup_v2; expiry re-checked below for the few candidates
    SELECT o.edition_id, max(o.offer_amount_usd) AS bid
      FROM offers o
     WHERE o.collection_id = c_topshot AND o.status = 'open' AND o.offer_type = 'edition'
     GROUP BY o.edition_id
  ),
  cand AS MATERIALIZED (
    SELECT b.edition_id
      FROM bid b
      JOIN edition_fmv_current c ON c.edition_id = b.edition_id
     WHERE c.fmv_usd > 0 AND b.bid > c.fmv_usd
  ),
  exact AS MATERIALIZED (
    SELECT c.edition_id,
           (SELECT max(o.offer_amount_usd) FROM offers o
             WHERE o.collection_id = c_topshot AND o.edition_id = c.edition_id
               AND o.status = 'open' AND o.offer_type = 'edition'
               AND (o.expires_at IS NULL OR o.expires_at > now())) AS bid
      FROM cand c
  ),
  latest AS MATERIALIZED (
    SELECT x.edition_id, round(x.bid, 2) AS new_fmv, s.id, s.computed_at, s.fmv_usd AS old_fmv
      FROM exact x
      CROSS JOIN LATERAL (
        SELECT fs.id, fs.computed_at, fs.fmv_usd
          FROM fmv_snapshots fs
         WHERE fs.edition_id = x.edition_id
         ORDER BY fs.computed_at DESC
         LIMIT 1
      ) s
     WHERE x.bid IS NOT NULL
       AND s.fmv_usd > 0
       AND round(x.bid, 2) > s.fmv_usd
       AND x.bid <= 3 * s.fmv_usd
  ),
  upd AS (
    UPDATE fmv_snapshots fs
       SET fmv_usd = l.new_fmv,
           algo_version = CASE WHEN coalesce(fs.algo_version, '') ~ '_bidfloor$' THEN fs.algo_version
                               ELSE coalesce(fs.algo_version, '') || '_bidfloor' END
      FROM latest l
     WHERE fs.id = l.id AND fs.computed_at = l.computed_at
       AND fs.edition_id = l.edition_id AND fs.collection_id = c_topshot
    RETURNING l.edition_id, l.computed_at, l.old_fmv, l.new_fmv
  )
  SELECT (SELECT count(*) FROM cand),
         count(*),
         coalesce(sum(u.new_fmv - u.old_fmv), 0),
         coalesce(jsonb_agg(jsonb_build_object('edition_id', u.edition_id, 'computed_at', u.computed_at,
                                               'old_fmv', u.old_fmv, 'new_fmv', u.new_fmv)), '[]'::jsonb)
    INTO v_cand, v_lifted, v_usd, v_rows
    FROM upd u;


  -- Push lifted prices to wallet holdings. refresh_wmc_fmv_changed (the wallet-cache lane) reads
  -- snapshots by computed_at, so an in-place correction never reaches wallet_moments_cache through
  -- it. Same apply as that lane (fmv_usd + fmv_confidence, recorded in rwfc_applied in the same
  -- statement). Selected from the snapshots themselves — every in-place _bidfloor correction in the
  -- last day that is still its edition's newest and not yet applied — so a push that fails here is
  -- retried next tick. Its own block: a wmc lock wait can never roll back the lift above.
  BEGIN
    PERFORM set_config('lock_timeout', '5s', true);
    WITH fixed AS MATERIALIZED (
      SELECT DISTINCT ON (s.edition_id) s.edition_id, s.fmv_usd, s.confidence, s.computed_at
        FROM fmv_snapshots s
       WHERE s.collection_id = c_topshot
         AND s.updated_at > now() - interval '1 day'
         AND s.updated_at > s.computed_at + interval '1 minute'
         AND s.algo_version ~ '_bidfloor$'
         AND s.fmv_usd IS NOT NULL
       ORDER BY s.edition_id, s.computed_at DESC
    ),
    todo AS MATERIALIZED (
      SELECT f.edition_id, f.fmv_usd, f.confidence, e.external_id
        FROM fixed f
        JOIN editions e ON e.id = f.edition_id AND e.collection_id = c_topshot
       WHERE NOT EXISTS (SELECT 1 FROM fmv_snapshots n
                          WHERE n.edition_id = f.edition_id AND n.computed_at > f.computed_at)
         AND NOT EXISTS (SELECT 1 FROM rwfc_applied a
                          WHERE a.edition_id = f.edition_id AND a.fmv_usd = f.fmv_usd
                            AND a.confidence IS NOT DISTINCT FROM f.confidence)
       LIMIT 200
    ),
    pushed AS (
      UPDATE wallet_moments_cache w
         SET fmv_usd = t.fmv_usd, fmv_confidence = t.confidence
        FROM todo t
       WHERE w.collection_id = c_topshot AND w.edition_key = t.external_id
         AND (w.fmv_usd IS DISTINCT FROM t.fmv_usd OR w.fmv_confidence IS DISTINCT FROM t.confidence)
      RETURNING 1
    ),
    recorded AS (
      INSERT INTO rwfc_applied (edition_id, fmv_usd, confidence, applied_at)
      SELECT t.edition_id, t.fmv_usd, t.confidence, now() FROM todo t
      ON CONFLICT (edition_id) DO UPDATE
        SET fmv_usd = EXCLUDED.fmv_usd, confidence = EXCLUDED.confidence, applied_at = EXCLUDED.applied_at
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM recorded), (SELECT count(*) FROM pushed) INTO v_push_eds, v_push_rows;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    -- bounded: one assignment; the lift stays committed and the push is retried next tick
    v_push_err := SQLERRM;
  END;

  v_result := jsonb_build_object('candidates', v_cand, 'lifted_count', v_lifted, 'usd_lifted', v_usd,
                                 'lifted', v_rows,
                                 'wmc_pushed_editions', v_push_eds, 'wmc_pushed_rows', v_push_rows, 'wmc_push_error', v_push_err,
                                 'duration_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::int);
  PERFORM log_pipeline_run('topshot-fmv-lift-to-open-offer', v_started, v_cand, v_lifted, v_cand - v_lifted,
                           true, NULL, 'nba_top_shot', NULL, NULL, v_result);
  RETURN v_result;
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- bounded after the catch: one log write, then return
  PERFORM log_pipeline_run('topshot-fmv-lift-to-open-offer', v_started, 0, 0, 0, false, SQLERRM,
                           'nba_top_shot', NULL, NULL, jsonb_build_object('sqlstate', SQLSTATE));
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$fn$;
-- anon-exec: unchanged (lift_topshot_fmv_to_open_offer) — CREATE OR REPLACE of the function created in 20261212215955; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
