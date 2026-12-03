-- audit_20261203_pinnacle_priced_fmv_capped_at_live_ask
--
-- WHY (2026-12-02 ~6:10 PM PT, Cowork cloud autonomous pass; Trevor's standing delegation to make
-- pricing decisions on measured evidence, 10-03 / 11-02):
-- A Pinnacle HIGH / MEDIUM / LOW price above the pin's own lowest live ask is a price nobody has to pay.
-- Measured twice, the same rows scored against the price and the ask in force a day before each sale:
--   * 11-24 read (disney-pinnacle.md, n 4,207 priced sales since 10-21): min(FMV, ask) beat the
--     published FMV on every priced tier, +0.8 to +2.3 pts within +/-25 %, WAPE -2.6 to -3.8 pts.
--     Left unshipped as "gated on #193" — #193 shipped 10-23, so the gate was already met.
--   * 12-02 OUT-OF-SAMPLE re-read (sales since 11-24 7:10 PM PT, n 827 priced):
--       HIGH   n 396: within25 80.6 -> 82.3, WAPE 24.3 -> 22.3 (20 rows capped)
--       MEDIUM n 289: within25 81.7 -> 84.8, WAPE 35.9 -> 29.2 (21 capped)
--       LOW    n 142: within25 71.1 -> 71.1, WAPE 25.5 -> 22.9 (7 capped)
--     Never worse on any tier. ASK_ONLY is unaffected by construction (its price comes from the ask).
-- Shape: a CEILING (Top Shot's Step-4 `_askcap` pattern), never a blend. The suffix `_askcap` is already
-- explained on the site and by the concierge (lib/fmv-basis.ts: "held to the lowest live ask, because the
-- sales-based price was above it"), so no reader changes.
-- At apply time the live catalog had 80 pins above their ask (15 HIGH, 15 MEDIUM, 50 LOW, ~$2,350 total);
-- they are capped by the real writer on its next recalc (job 200 every 3 h, plus the route), not here.
--
-- RULE: on INSERT, or an UPDATE of fmv_usd / fmv_confidence / floor_ask, a HIGH / MEDIUM / LOW price
-- strictly above a positive floor_ask observed within 7 days is set to the ask and fmv_algo_version gains
-- `_askcap` once. An ask older than 7 days, or none, leaves the price alone (unknown is not a ceiling).
--
-- FALSIFIER (read from ~12-09): re-run the 12-02 scoring on sales after this apply; if published
-- within25 or WAPE is worse than the uncapped counterfactual on HIGH or MEDIUM, revert.
--
-- anon-exec: revoked (pinnacle_catalog_cap_priced_at_live_ask) — new trigger function; REVOKE FROM PUBLIC, anon, authenticated below.
--
-- REVERT: DROP TRIGGER pinnacle_catalog_cap_priced_at_live_ask_trg ON public.pinnacle_catalog;
--         DROP FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask();
--         (capped rows re-price uncapped on the next recalc; fmv_algo_version suffix is rewritten by it.)

SET lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- A sales-based Pinnacle price (HIGH / MEDIUM / LOW) above the pin's own live floor ask is held to
  -- that ask and marked _askcap. Only a fresh ask (<= 7 days) is a ceiling; no ask leaves it alone.
  IF NEW.fmv_confidence::text IN ('HIGH', 'MEDIUM', 'LOW')
     AND NEW.fmv_usd IS NOT NULL
     AND NEW.floor_ask IS NOT NULL AND NEW.floor_ask > 0
     AND NEW.floor_ask_updated_at IS NOT NULL
     AND NEW.floor_ask_updated_at > now() - interval '7 days'
     AND NEW.fmv_usd > NEW.floor_ask THEN
    NEW.fmv_usd := NEW.floor_ask;
    IF coalesce(NEW.fmv_algo_version, '') NOT LIKE '%\_askcap%' THEN
      NEW.fmv_algo_version := coalesce(NEW.fmv_algo_version, '') || '_askcap';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS pinnacle_catalog_cap_priced_at_live_ask_trg ON public.pinnacle_catalog;
CREATE TRIGGER pinnacle_catalog_cap_priced_at_live_ask_trg
  BEFORE INSERT OR UPDATE OF fmv_usd, fmv_confidence, floor_ask ON public.pinnacle_catalog
  FOR EACH ROW EXECUTE FUNCTION public.pinnacle_catalog_cap_priced_at_live_ask();
