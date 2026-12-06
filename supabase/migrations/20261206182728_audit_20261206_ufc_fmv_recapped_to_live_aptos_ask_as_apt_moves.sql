-- audit_20261206_ufc_fmv_recapped_to_live_aptos_ask_as_apt_moves
--
-- 2026-12-06 ~10:27 AM PT (Cowork cloud). Trevor: "Do a full audit and QA on everything related to UFC Strike ...
-- Look for pipeline improvements. Fix anything you encounter."
--
-- THE DEFECT. fmv_snapshots_cap_ufc_to_aptos_ask (20261126174033) caps a UFC price at the cheapest live single
-- Rarible ask, converted to USD at the APT/USD close OF THE DAY THE SNAPSHOT IS WRITTEN. UFC snapshots are written
-- about weekly, the asks are fixed in APT, and APT moves daily. Measured 2026-12-06 ~10:20 AM PT:
--   * APT closed $0.3775 on 12-03 (the day 350 UFC snapshots were written) and $0.3156 / $0.3248 on 12-04 / 12-05.
--   * 367 of the 445 editions with a live single ask now carry an FMV ABOVE that ask (median 1.156x, max 1.19x);
--     347 of them are rows the cap itself wrote ('_aptoscap').
--   * /ufc/sniper therefore listed store-wallet asks as "-13.8 % ... net +$0.08 after 5% fee" deals. Nothing was
--     discounted; the dollar moved. The 11-26 statement "no UFC ask is below FMV" had stopped being true.
--
-- THE FIX. recap_ufc_fmv_to_live_aptos_ask() is the one-off INSERT of 20261126174138 made repeatable: for every UFC
-- edition whose newest snapshot (<= 45 days) is above its live single ask at the LATEST APT close, insert one fresh
-- snapshot copying that row with computed_at = clock time; the existing BEFORE INSERT trigger performs the cap. A
-- trailing '_aptoscap' is stripped from the copied algo_version first so the suffix never stacks. Insert only:
-- history is kept, and edition_fmv_current picks the new rows up on its hourly refresh.
--   * The cap only LOWERS (unchanged rule). When APT rises the price waits for the weekly writers, which reprice
--     from sales and are capped again on insert.
--   * Fail-closed inputs: no APT close within 3 days, or no listing re-confirmed within 3 days => nothing written,
--     logged with the reason (a dark price or listings lane is not a reading).
-- Scheduled 4x/day at :39 (pg_cron, as postgres; one statement, 625-edition read). Logged as pipeline
-- 'ufc-fmv-aptos-recap' (rows_found = editions above their ask, rows_written = snapshots inserted).
--
-- anon-exec: revoked (recap_ufc_fmv_to_live_aptos_ask) — new SECURITY DEFINER function; REVOKE FROM PUBLIC, anon, authenticated below.
--
-- Revert:
--   SELECT cron.unschedule('rpc-ufc-fmv-aptos-recap');
--   DROP FUNCTION public.recap_ufc_fmv_to_live_aptos_ask();
--   (rows it wrote: fmv_snapshots WHERE collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'
--    AND algo_version LIKE '%\_aptoscap' AND computed_at >= '2026-12-06 19:00:00+00' — ordinary capped history.)

CREATE OR REPLACE FUNCTION public.recap_ufc_fmv_to_live_aptos_ask()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_ufc constant uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  v_started timestamptz := clock_timestamp();
  v_apt_usd numeric;
  v_apt_day date;
  v_live integer;
  v_written integer := 0;
BEGIN
  SELECT d.usd, d.day INTO v_apt_usd, v_apt_day
    FROM public.apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1;
  SELECT count(*) INTO v_live
    FROM public.ufc_aptos_listings l
   WHERE l.kind = 'single' AND l.price_apt > 0 AND l.last_checked_at > now() - interval '3 days';

  IF v_apt_usd IS NULL OR v_apt_day < (now() AT TIME ZONE 'UTC')::date - 3 THEN
    PERFORM public.log_pipeline_run('ufc-fmv-aptos-recap', true,
      jsonb_build_object('skipped', 'apt_close_stale', 'apt_day', v_apt_day, 'live_single_asks', v_live));
    RETURN 0;
  END IF;
  IF v_live = 0 THEN
    PERFORM public.log_pipeline_run('ufc-fmv-aptos-recap', true,
      jsonb_build_object('skipped', 'no_listing_reconfirmed_in_3_days', 'apt_day', v_apt_day));
    RETURN 0;
  END IF;

  WITH latest AS (
    SELECT DISTINCT ON (s.edition_id) s.*
      FROM public.fmv_snapshots s
     WHERE s.collection_id = c_ufc
       AND s.computed_at > now() - interval '45 days'
     ORDER BY s.edition_id, s.computed_at DESC),
  fl AS (
    SELECT l.edition_id, min(l.price_apt) AS ask_apt
      FROM public.ufc_aptos_listings l
     WHERE l.kind = 'single' AND l.price_apt > 0 AND l.last_checked_at > now() - interval '3 days'
     GROUP BY l.edition_id)
  INSERT INTO public.fmv_snapshots (
    edition_id, collection_id, fmv_usd, floor_price_usd, asp_usd, confidence, top_shot_ask, flowty_ask, cross_market_ask,
    sales_count_7d, sales_count_30d, unique_buyers_30d, offer_count, listing_count, days_since_sale, velocity_factor,
    utility_factor, loan_factor, algo_version, computed_at, collection, liquidity_rating, asp_without_outliers,
    ask_proxy_fmv, basis_days_since_sale)
  SELECT
    l.edition_id, l.collection_id, l.fmv_usd, l.floor_price_usd, l.asp_usd, l.confidence, l.top_shot_ask, l.flowty_ask, l.cross_market_ask,
    l.sales_count_7d, l.sales_count_30d, l.unique_buyers_30d, l.offer_count, l.listing_count, l.days_since_sale, l.velocity_factor,
    l.utility_factor, l.loan_factor, regexp_replace(COALESCE(l.algo_version, ''), '(_aptoscap)+$', ''), clock_timestamp(),
    l.collection, l.liquidity_rating, l.asp_without_outliers, l.ask_proxy_fmv, l.basis_days_since_sale
    FROM latest l
    JOIN fl USING (edition_id)
   WHERE l.confidence <> 'NO_DATA'
     AND l.fmv_usd IS NOT NULL
     AND l.fmv_usd > round(fl.ask_apt * v_apt_usd, 2);
  GET DIAGNOSTICS v_written = ROW_COUNT;

  PERFORM public.log_pipeline_run('ufc-fmv-aptos-recap', v_started, v_written, v_written, 0, true, NULL, 'ufc_strike', NULL, NULL,
    jsonb_build_object('apt_usd', v_apt_usd, 'apt_day', v_apt_day, 'live_single_asks', v_live));
  RETURN v_written;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.recap_ufc_fmv_to_live_aptos_ask() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recap_ufc_fmv_to_live_aptos_ask() TO postgres, service_role;

COMMENT ON FUNCTION public.recap_ufc_fmv_to_live_aptos_ask() IS
  'UFC Strike: re-applies the live-Aptos-ask cap as APT/USD moves between the weekly FMV writes (insert-only; the BEFORE INSERT trigger fmv_snapshots_cap_ufc_to_aptos_ask does the cap). pg_cron rpc-ufc-fmv-aptos-recap, 4x/day. 20261206182728.';

SELECT cron.schedule('rpc-ufc-fmv-aptos-recap', '39 2,8,14,20 * * *', 'select public.recap_ufc_fmv_to_live_aptos_ask()');
