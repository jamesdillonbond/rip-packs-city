-- audit_20261216_topshot_ask_only_bid_floor_corroborated_past_3x
-- APPLIED 2026-12-16 11:17 AM PT (attended; Trevor: "Do all you can and take care of these", deep-audit C-1).
-- Applied as an md5-premised catalog splice (premises: trigger fn 7331f8663da5f26906184ec700b57d7c,
-- lift fn 5f86282019417ebdf0a07578b4d7f28a); the LITERAL resulting DDL is committed below and
-- verified byte-identical to live prosrc (trigger fn 0acc60185d94a07450e140aea16a1172,
-- lift fn 5feb793ab51cf83e09879261a96907f3).
--
-- C-1 (deep audit 2026-12-15, P1): Top Shot 8:62 (Giannis, Cosmic Legendary /49) published FMV $2.00
-- (ASK_ONLY, cold-tail-1.0_histcap) beside open edition bids of $501 / $500 / $355 from distinct buyers.
-- Both bid-floor paths (the BEFORE INSERT trigger and the 15-min in-place lift, pg_cron job 1017) ignore
-- an offer above 3x the price — the 2026-11-04 troll/unfunded bound, backtested on SALES-BACKED prices.
-- An ASK_ONLY price has no sale behind it, so the bound protects nothing there and let a $2 stand.
--
-- Change (both paths, ASK_ONLY only, bid > 3x): floor at the SECOND distinct buyer's best open
-- edition bid, and only when two distinct buyers are bidding (one troll offer still moves nothing).
-- Everything <= 3x is unchanged; HIGH / MEDIUM / LOW / STALE are unchanged.
-- Population at apply time (Top Shot, open unexpired edition bids, edition_fmv_current): 2 editions —
--   8:62 Giannis      $2.00 -> $500.00 (5 buyers; top $501)
--   102:3915 Utah Jazz $9.32 -> $31.00 (3 buyers; top $32)
-- (226:7556 Westbrook, bid $4 on $1, is LOW and stays out.)
--
-- REVERT: re-apply the two bodies from
--   20261105033000_audit_20261104_topshot_fmv_floor_at_best_offer.sql (trigger fn) and
--   20261212220646_audit_20261212_topshot_fmv_lift_pushes_wallet_holdings.sql (lift fn);
--   lifted rows are marked algo_version …_bidfloor and the next weekly snapshot re-prices them.
-- anon-exec: intentional — trigger function (RETURNS trigger), never callable through PostgREST; snapshot, CREATE OR REPLACE keeps its ACL (fmv_snapshots_floor_topshot_at_best_offer)
-- anon-exec: intentional — snapshot of an existing function; CREATE OR REPLACE keeps its ACL (service_role/postgres only, anon asserted false at apply) (lift_topshot_fmv_to_open_offer)

CREATE OR REPLACE FUNCTION public.fmv_snapshots_floor_topshot_at_best_offer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_topshot constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_bid numeric;
  v_bid2 numeric;
  v_buyers int;
BEGIN
  IF NEW.collection_id = c_topshot
     AND NEW.fmv_usd IS NOT NULL
     AND NEW.fmv_usd > 0
     AND NEW.edition_id IS NOT NULL
  THEN
    SELECT max(o.offer_amount_usd)
      INTO v_bid
      FROM public.offers o
     WHERE o.collection_id = c_topshot
       AND o.edition_id = NEW.edition_id
       AND o.status = 'open'
       AND o.offer_type = 'edition'
       AND (o.expires_at IS NULL OR o.expires_at > now());
    IF v_bid IS NOT NULL AND v_bid > NEW.fmv_usd AND v_bid <= 3 * NEW.fmv_usd THEN
      NEW.fmv_usd := round(v_bid, 2);
      NEW.algo_version := COALESCE(NEW.algo_version, '') || '_bidfloor';
    ELSIF v_bid IS NOT NULL AND v_bid > 3 * NEW.fmv_usd AND NEW.confidence = 'ASK_ONLY' THEN
      -- C-1 (2026-12-16): an ASK_ONLY price has no sales behind it, so the 3x troll bound is
      -- replaced by CORROBORATION: two distinct buyers, floored at the SECOND buyer's best bid.
      SELECT min(t.b), count(*) INTO v_bid2, v_buyers FROM (
        SELECT o.buyer_address, max(o.offer_amount_usd) AS b
          FROM public.offers o
         WHERE o.collection_id = c_topshot AND o.edition_id = NEW.edition_id
           AND o.status = 'open' AND o.offer_type = 'edition'
           AND (o.expires_at IS NULL OR o.expires_at > now())
         GROUP BY o.buyer_address ORDER BY 2 DESC LIMIT 2) t;
      IF v_buyers = 2 AND v_bid2 > NEW.fmv_usd THEN
        NEW.fmv_usd := round(v_bid2, 2);
        NEW.algo_version := COALESCE(NEW.algo_version, '') || '_bidfloor';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.lift_topshot_fmv_to_open_offer()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
               AND (o.expires_at IS NULL OR o.expires_at > now())) AS bid,
           bb.bid2, bb.n_buyers
      FROM cand c
      -- C-1 (2026-12-16): second-best DISTINCT buyer, the corroborated floor for an ASK_ONLY price past 3x
      CROSS JOIN LATERAL (
        SELECT min(t.b) AS bid2, count(*) AS n_buyers FROM (
          SELECT o.buyer_address, max(o.offer_amount_usd) AS b FROM offers o
           WHERE o.collection_id = c_topshot AND o.edition_id = c.edition_id
             AND o.status = 'open' AND o.offer_type = 'edition'
             AND (o.expires_at IS NULL OR o.expires_at > now())
           GROUP BY o.buyer_address ORDER BY 2 DESC LIMIT 2) t
      ) bb
  ),
  latest AS MATERIALIZED (
    SELECT x.edition_id, round(CASE WHEN x.bid <= 3 * s.fmv_usd THEN x.bid ELSE x.bid2 END, 2) AS new_fmv,
           s.id, s.computed_at, s.fmv_usd AS old_fmv
      FROM exact x
      CROSS JOIN LATERAL (
        SELECT fs.id, fs.computed_at, fs.fmv_usd, fs.confidence
          FROM fmv_snapshots fs
         WHERE fs.edition_id = x.edition_id
         ORDER BY fs.computed_at DESC
         LIMIT 1
      ) s
     WHERE x.bid IS NOT NULL
       AND s.fmv_usd > 0
       AND (x.bid <= 3 * s.fmv_usd
            OR (s.confidence = 'ASK_ONLY' AND x.n_buyers = 2))
       AND round(CASE WHEN x.bid <= 3 * s.fmv_usd THEN x.bid ELSE x.bid2 END, 2) > s.fmv_usd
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
$function$;
