-- audit_20261204_ufc_price_withdrawn_without_ask_or_sale_in_a_year
--
-- 2026-12-04 ~10:43 AM PT (Claude Code cloud). Trevor, on the open decision "UFC Strike prices during a silent
-- market": "Make decisions on these yourself based upon long term sustainability of the platform, the long term of
-- RPC, and with our users in mind."
--
-- THE RULE. A UFC Strike edition with NO live single ask on Aptos AND no sale in the trailing 365 days publishes no
-- price. Its snapshot is written as a withdrawn price (fmv_usd NULL, confidence NO_DATA, algo_version + '_silent').
--
-- WHY THIS RULE AND NOT A DAY COUNT ON EVERY EDITION. Measured 2026-12-04 ~10:30 AM PT on the 582 priced UFC editions:
--   * 435 have a live single ask (re-confirmed within 3 days). 20261126174033 already makes that ask the ceiling, and
--     anyone can buy at it today, so the price is testable whatever the age of the last sale. Untouched.
--   * 147 have no live ask. Their newest sale: 4 under 90 days, 67 at 90-180, 46 at 180-365, 30 over 365.
--   * 29 priced editions had neither an ask nor a sale in a year. They carried $13,717 of the $20,567 catalog sum
--     (67 %): a 1/1 at $6,300 on ONE sale 680 days old; a /10 at $4,500 on a sale 594 days old whose Moment had sold
--     for $0.01 the same day and went back to its seller's wallet. Those sales were on a Flow venue that closed
--     2026-05-13. Nobody can buy or sell at these numbers and nothing in a year has tested them.
-- A ceiling counted in days of collection-wide silence (the shape the roadmap item named) would withdraw the 435
-- prices that have a live ask behind them and is the wrong instrument: UFC clears about one sale a month, so silence
-- is its normal state. The 118 no-ask editions that DID sell inside a year keep their price; it is labelled STALE
-- internally as before.
--
-- WHAT A WITHDRAWN PRICE DOES DOWNSTREAM. It is the shape drain_fmv_cold_tail already writes for an edition with no
-- sales (43 UFC editions before this), so no reader meets a new state. Wallet readers keep a held Moment's last cached
-- price and move it from the headline to the stale line (20261110175500): 5 held Moments / $1,113 across 5 wallets.
-- Not self-perpetuating: both UFC writers reprice from `sales`, not from the previous snapshot, so a new sale or a
-- new live ask restores a price on the next pass.
--
-- FAIL-OPEN. The withdrawal needs the listings lane to be reporting (some ufc_aptos_listings row re-confirmed within
-- 3 days). With the lane dark, "no ask" is not a reading and nothing is withdrawn.
--
-- The function is the live body of 20261126174033 (prosrc md5 474cf26b… verified against that file before the write)
-- plus the ELSIF arm; after: md5 d2631063…. The INSERT below wrote 29 rows, all NULL / NO_DATA / '_silent'.
--
-- anon-exec: unchanged (fmv_snapshots_cap_ufc_to_aptos_ask) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
--
-- Revert: re-apply the function body in 20261126174033, then
--   DELETE FROM public.fmv_snapshots WHERE collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'
--      AND algo_version LIKE '%\_silent';
--   SELECT refresh_edition_fmv_current();   (the cache re-reads the newest remaining snapshot)

CREATE OR REPLACE FUNCTION public.fmv_snapshots_cap_ufc_to_aptos_ask()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- UFC Strike (collections.id). Scoped by measurement (2026-11-26, claude/ufc-aptos-status-2026-11-25.md).
  c_ufc constant uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  v_ask_apt numeric;
  v_apt_usd numeric;
  v_ask numeric;
BEGIN
  IF NEW.collection_id = c_ufc
     AND NEW.confidence IS DISTINCT FROM 'NO_DATA'
     AND NEW.fmv_usd IS NOT NULL
     AND NEW.edition_id IS NOT NULL
  THEN
    SELECT min(l.price_apt)
      INTO v_ask_apt
      FROM public.ufc_aptos_listings l
     WHERE l.edition_id = NEW.edition_id
       AND l.kind = 'single'
       AND l.price_apt > 0
       AND l.last_checked_at > now() - interval '3 days';
    IF v_ask_apt IS NOT NULL THEN
      SELECT d.usd INTO v_apt_usd FROM public.apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1;
      v_ask := round(v_ask_apt * v_apt_usd, 2);
      IF v_ask IS NOT NULL AND v_ask > 0 AND NEW.fmv_usd > v_ask THEN
        NEW.fmv_usd := v_ask;
        NEW.algo_version := COALESCE(NEW.algo_version, '') || '_aptoscap';
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.ufc_aptos_listings k WHERE k.last_checked_at > now() - interval '3 days')
      AND NOT EXISTS (SELECT 1 FROM public.sales s
                       WHERE s.edition_id = NEW.edition_id
                         AND s.sold_at > now() - interval '365 days')
    THEN
      -- 2026-12-04: no live single ask on the one venue UFC trades on (and the listings lane IS reporting, so
      -- "no ask" is a reading, not a dark lane), and no sale of this edition in a year. Nothing current stands
      -- behind a price, so none is published: the row is written as a withdrawn price (NULL / NO_DATA), the
      -- shape the cold-tail writer already uses and every wallet reader already treats as "last price, stale".
      NEW.fmv_usd := NULL;
      NEW.confidence := 'NO_DATA';
      NEW.algo_version := COALESCE(NEW.algo_version, '') || '_silent';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Convergence: the two UFC writers reprice an edition only when its newest snapshot is over 7 days old, so without this
-- the rule would reach the published prices over the next week. ONE fresh snapshot per UFC edition that the rule covers
-- today, copied from its newest snapshot with computed_at = now(); the BEFORE INSERT trigger above writes it as withdrawn.
-- Insert only: history is kept, and edition_fmv_current picks the new rows up on its hourly refresh.
WITH latest AS (
  SELECT DISTINCT ON (s.edition_id) s.*
    FROM public.fmv_snapshots s
   WHERE s.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'
     AND s.computed_at > now() - interval '45 days'
   ORDER BY s.edition_id, s.computed_at DESC)
INSERT INTO public.fmv_snapshots (
  edition_id, collection_id, fmv_usd, floor_price_usd, asp_usd, confidence, top_shot_ask, flowty_ask, cross_market_ask,
  sales_count_7d, sales_count_30d, unique_buyers_30d, offer_count, listing_count, days_since_sale, velocity_factor,
  utility_factor, loan_factor, algo_version, computed_at, collection, liquidity_rating, asp_without_outliers,
  ask_proxy_fmv, basis_days_since_sale)
SELECT
  l.edition_id, l.collection_id, l.fmv_usd, l.floor_price_usd, l.asp_usd, l.confidence, l.top_shot_ask, l.flowty_ask, l.cross_market_ask,
  l.sales_count_7d, l.sales_count_30d, l.unique_buyers_30d, l.offer_count, l.listing_count, l.days_since_sale, l.velocity_factor,
  l.utility_factor, l.loan_factor, l.algo_version, now(), l.collection, l.liquidity_rating, l.asp_without_outliers,
  l.ask_proxy_fmv, l.basis_days_since_sale
  FROM latest l
 WHERE l.confidence <> 'NO_DATA'
   AND l.fmv_usd IS NOT NULL
   AND EXISTS (SELECT 1 FROM public.ufc_aptos_listings k WHERE k.last_checked_at > now() - interval '3 days')
   AND NOT EXISTS (SELECT 1 FROM public.ufc_aptos_listings a
                    WHERE a.edition_id = l.edition_id AND a.kind = 'single' AND a.price_apt > 0
                      AND a.last_checked_at > now() - interval '3 days')
   AND NOT EXISTS (SELECT 1 FROM public.sales s
                    WHERE s.edition_id = l.edition_id AND s.sold_at > now() - interval '365 days');
