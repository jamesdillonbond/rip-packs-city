-- PREPARED 2026-12-29, NOT APPLIED. Waits for Trevor's yes.
-- Golazos ask-based prices: 75 % of the lowest ask instead of 90 %.
--
-- WHY: 355 Golazos sales in 60 days, each against the ask-based price in force a day earlier. Within +/-25 %:
-- 51.8 at 0.90, 82.0 at 0.80, 87.9 at 0.75, 85.9 at 0.70. Dollar-weighted error 0.305 -> 0.166. Median price
-- over sale 1.20 -> 1.00. Every cut agrees (last 20 days, earlier, under and over $1, the two main buyers, the
-- rest). Five buyers in all, so RE-READ before applying. Full table: docs/strategy/collections/laliga-golazos.md.
--
-- HOW: three writers apply 0.90 (this function, app/api/fmv-recalc, drain_fmv_cold_tail). One insert guard cuts
-- them all; the listings function is changed with it, because it re-prices any row that is not at its own
-- multiple of the ask and would otherwise rewrite every row on every run. The sales cap still applies after it.
--
-- SIDE EFFECT: Golazos prices fall about 17 % on ask-based editions as each is re-priced. Record that in
-- fmv_restatements (pattern: 20261229-fmv-restatements-topshot-1-9-0.sql) so it is not published as the market.
--
-- WHEN APPLIED: commit this as a migration, re-pin supabase/tests/refresh_golazos_ask_fmv_from_listings.sql
-- (9.00 -> 7.50, 3.60 -> 3.00, 7.20 -> 6.00; seed G5 at 7.50, not 9) and add a pin for the new trigger.
--
-- REVERT: DROP TRIGGER fmv_snapshots_a_golazos_ask_multiple_trg ON public.fmv_snapshots;
--         DROP FUNCTION public.fmv_snapshots_golazos_ask_multiple();
--         then the function body in 20260925224605_audit_20260925_golazos_ask_fmv_moves_off_flowty_onto_the_onchain_book.sql.
SET LOCAL lock_timeout = '3s';

-- anon-exec: unchanged (refresh_golazos_ask_fmv_from_listings) — CREATE OR REPLACE of an existing fn; read 12-28, anon=false.
CREATE OR REPLACE FUNCTION public.refresh_golazos_ask_fmv_from_listings()
 RETURNS TABLE(rescued integer, considered integer)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_coll        uuid := '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid;
  v_ceiling     numeric := 10000;
  -- A listing counts only if golazos-storefront-reconcile (every 2 h) confirmed it
  -- within this window, or the event indexer saw it listed within it. Three missed
  -- reconcile runs and the book stops pricing instead of re-publishing itself.
  v_max_age     interval := interval '6 hours';
  v_today_start timestamptz := date_trunc('day', now());
  v_today_end   timestamptz := date_trunc('day', now()) + interval '1 day';
  v_rescued     int := 0;
  v_considered  int := 0;
  v_recapped    int := 0;
  v_off_flowty  int := 0;
  v_tracked     int := 0;
  v_unverified  int := 0;
  v_started     timestamptz := clock_timestamp();
BEGIN
  DROP TABLE IF EXISTS _gz_ask;
  CREATE TEMP TABLE _gz_ask ON COMMIT DROP AS
  SELECT cl.edition_id, MIN(cl.price_usd) AS low_ask, COUNT(*)::int AS n
  FROM cached_listings_v2 cl
  WHERE cl.collection_id = v_coll
    AND cl.edition_id IS NOT NULL
    AND cl.source IN ('direct_v2', 'storefront_v2')
    AND cl.price_usd IS NOT NULL AND cl.price_usd > 0 AND cl.price_usd <= v_ceiling
    AND cl.completed_at IS NULL
    AND (cl.expiry_at IS NULL OR cl.expiry_at > now())
    AND COALESCE(cl.verified_at, cl.listed_at) > now() - v_max_age
  GROUP BY cl.edition_id;

  -- Open listings excluded ONLY for being unconfirmed — reported so a stalled
  -- reconciler reads as a stalled reconciler, not as a quiet market.
  SELECT count(*) INTO v_unverified
  FROM cached_listings_v2 cl
  WHERE cl.collection_id = v_coll
    AND cl.edition_id IS NOT NULL
    AND cl.source IN ('direct_v2', 'storefront_v2')
    AND cl.price_usd IS NOT NULL AND cl.price_usd > 0 AND cl.price_usd <= v_ceiling
    AND cl.completed_at IS NULL
    AND (cl.expiry_at IS NULL OR cl.expiry_at > now())
    AND COALESCE(cl.verified_at, cl.listed_at, '-infinity'::timestamptz) <= now() - v_max_age;

  -- Which editions to (re)price. Never a sales-backed HIGH/MEDIUM/LOW row.
  --   STALE / NO_DATA                  → rescue from the live ask
  --   ASK_ONLY above the live ask      → re-cap (the ask-ceiling rule)
  --   ASK_ONLY from Flowty (ask_only_v2*) → move onto the on-chain book
  --   this lane's own row, floor moved → track the floor both ways
  DROP TABLE IF EXISTS _gz_targets;
  CREATE TEMP TABLE _gz_targets ON COMMIT DROP AS
  SELECT a.edition_id, a.low_ask, a.n, latest.conf, latest.algo, latest.fmv
  FROM _gz_ask a
  JOIN LATERAL (
    SELECT fs.confidence::text AS conf, fs.fmv_usd AS fmv, fs.algo_version AS algo
    FROM fmv_snapshots fs
    WHERE fs.edition_id = a.edition_id
    ORDER BY fs.computed_at DESC
    LIMIT 1
  ) latest ON true
  WHERE latest.conf IN ('STALE', 'NO_DATA')
     OR (latest.conf = 'ASK_ONLY' AND latest.fmv > a.low_ask)
     OR (latest.conf = 'ASK_ONLY' AND latest.algo LIKE 'ask_only_v2%')
     OR (latest.conf = 'ASK_ONLY' AND latest.algo = 'golazos-listing-ask-v1'
         AND abs(latest.fmv - round(a.low_ask * 0.75, 2)) >= 0.01);

  v_considered := (SELECT count(*) FROM _gz_targets);
  v_recapped   := (SELECT count(*) FROM _gz_targets WHERE conf = 'ASK_ONLY' AND fmv > low_ask);
  v_off_flowty := (SELECT count(*) FROM _gz_targets WHERE algo LIKE 'ask_only_v2%');
  v_tracked    := (SELECT count(*) FROM _gz_targets WHERE algo = 'golazos-listing-ask-v1');

  IF v_considered > 0 THEN
    -- Today's non-sales rows only: a sales-backed row is never deleted here.
    DELETE FROM fmv_snapshots fs
    USING _gz_targets t
    WHERE fs.edition_id    = t.edition_id
      AND fs.collection_id = v_coll
      AND fs.computed_at  >= v_today_start
      AND fs.computed_at  <  v_today_end
      AND fs.confidence IN ('STALE'::fmv_confidence, 'NO_DATA'::fmv_confidence, 'ASK_ONLY'::fmv_confidence);

    -- Same shape as the All Day lane (allday-listing-ask-v1, 90%): FMV 75% of the
    -- cheapest live ask, the ask itself recorded as the floor. FMV != floor, so the
    -- thin-sale haircut (which only touches fmv ≈ floor) does not cut it again.
    INSERT INTO fmv_snapshots (
      edition_id, collection_id, fmv_usd, floor_price_usd,
      asp_usd, ask_proxy_fmv, cross_market_ask,
      confidence, listing_count, algo_version, computed_at, collection,
      sales_count_7d, sales_count_30d
    )
    SELECT
      t.edition_id, v_coll,
      round(t.low_ask * 0.75, 2), round(t.low_ask, 2),
      round(t.low_ask * 0.75, 2), round(t.low_ask * 0.75, 2), round(t.low_ask, 2),
      'ASK_ONLY'::fmv_confidence, t.n, 'golazos-listing-ask-v1', now(), 'laliga_golazos',
      0, 0
    FROM _gz_targets t;
    GET DIAGNOSTICS v_rescued = ROW_COUNT;
  END IF;

  INSERT INTO pipeline_runs (pipeline, collection_slug, ok, started_at, finished_at, rows_found, rows_written, extra)
  VALUES ('golazos-listing-ask-fmv', 'laliga_golazos', true, v_started, clock_timestamp(), v_considered, v_rescued,
          jsonb_build_object('priced', v_rescued, 'considered', v_considered,
                             'editions_with_fresh_ask', (SELECT count(*) FROM _gz_ask),
                             'recapped_above_live_ask', v_recapped,
                             'moved_off_flowty', v_off_flowty,
                             'tracked_floor_change', v_tracked,
                             'open_listings_unverified', v_unverified));

  RETURN QUERY SELECT v_rescued, v_considered;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fmv_snapshots_golazos_ask_multiple()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE
  c_golazos constant uuid := '06248cc4-b85f-47cd-af67-1855d14acd75';
  v_new numeric;
BEGIN
  IF NEW.collection_id = c_golazos AND NEW.confidence = 'ASK_ONLY'
     AND NEW.fmv_usd > 0 AND NEW.floor_price_usd > 0
  THEN
    v_new := greatest(round(NEW.floor_price_usd * 0.75, 2), 0.01);
    IF NEW.fmv_usd > v_new THEN
      NEW.fmv_usd := v_new;
      NEW.algo_version := COALESCE(NEW.algo_version, '') || '_ask75';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE EXECUTE ON FUNCTION public.fmv_snapshots_golazos_ask_multiple() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fmv_snapshots_golazos_ask_multiple() TO postgres, service_role;

-- Last, because it takes a lock on fmv_snapshots. Triggers fire in name order: this runs before the sales cap.
CREATE TRIGGER fmv_snapshots_a_golazos_ask_multiple_trg
  BEFORE INSERT ON public.fmv_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.fmv_snapshots_golazos_ask_multiple();
