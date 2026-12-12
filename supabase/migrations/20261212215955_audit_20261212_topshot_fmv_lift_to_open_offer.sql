-- 2026-12-12 — Top Shot: a standing edition offer above the published FMV lifts the FMV between reprices.
--
-- Why: fmv_snapshots_floor_topshot_at_best_offer (BEFORE INSERT) holds a Top Shot price at the best open
-- edition offer (within 3x) — but only when a snapshot is WRITTEN. An offer that lands between reprices
-- was ignored until the next one, and some editions go days without one. Found on Run It Back Mo Williams
-- (25:369): FMV $15.48 written 12-06 8:28 PM PT against a $15 offer; a $16 offer posted 12-07 10:11 PM PT
-- sat above the published price for 5 days. 67 editions sat under an open offer (64 posted after their
-- latest snapshot), ~$373 in all.
--
-- What: lift_topshot_fmv_to_open_offer() applies THE SAME RULE as the insert trigger (same offer
-- predicate: offers, status open, offer_type 'edition', unexpired; same 3x bound) to each edition's LATEST
-- snapshot, in place, suffix _bidfloor. In-place UPDATE is the established correction path:
-- fmv_snapshots_touch_updated_at bumps updated_at and refresh_edition_fmv_current's incremental leg
-- re-reads rows by updated_at. Candidates come from the open-offer covering index + edition_fmv_current
-- (~0.3 s), then each is re-checked against its real latest snapshot and the exact unexpired offer.
--
-- Revert: SELECT cron.unschedule('rpc-ts-fmv-lift-to-open-offer');
--         DROP FUNCTION public.lift_topshot_fmv_to_open_offer();
--         (lifted rows: pipeline_runs 'topshot-fmv-lift-to-open-offer' extra.lifted lists edition, snapshot, old fmv)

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

  v_result := jsonb_build_object('candidates', v_cand, 'lifted_count', v_lifted, 'usd_lifted', v_usd,
                                 'lifted', v_rows,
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

-- anon-exec: revoked (lift_topshot_fmv_to_open_offer) — new SECDEF function that writes fmv_snapshots; service_role/postgres only.
REVOKE EXECUTE ON FUNCTION public.lift_topshot_fmv_to_open_offer() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lift_topshot_fmv_to_open_offer() TO postgres, service_role;

COMMENT ON FUNCTION public.lift_topshot_fmv_to_open_offer() IS
  '2026-12-12: applies the Top Shot bid floor (best open unexpired edition offer, within 3x) to each edition''s LATEST snapshot in place (_bidfloor), so an offer posted between reprices lifts the published FMV. pg_cron rpc-ts-fmv-lift-to-open-offer every 15 min; logs pipeline_runs topshot-fmv-lift-to-open-offer.';

SELECT cron.schedule('rpc-ts-fmv-lift-to-open-offer', '4,19,34,49 * * * *',
                     'SELECT public.lift_topshot_fmv_to_open_offer();');
