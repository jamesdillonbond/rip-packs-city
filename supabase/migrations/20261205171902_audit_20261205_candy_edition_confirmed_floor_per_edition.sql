-- audit_20261205_candy_edition_confirmed_floor_per_edition
--
-- Cowork (cloud, attended), written 2026-12-05 ~9:15 AM PT. One function: candy_edition_confirmed_floor(uuid),
-- called on every Candy edition page through get_edition_market_bundle -> get_edition_high_offer.
--
-- WHY. Vercel's #1 error group (24 h, 12-05): `[edition] market_bundle canceling statement due to statement
-- timeout`, 4 events, all at 3:06:23 AM PT from a crawler burst on four Candy edition pages (two regions,
-- one second). The bundle measured 131 ms / 32,536 buffers for one Candy edition with NO listing; 30,049 of
-- them are this helper, which reads the candy_listing_floor VIEW, whose first CTE builds a percentile
-- median of every Candy edition's FMV per tier on every call. 18,917 of 21,552 Candy editions have no
-- active listing, so nearly every Candy edition page paid that for nothing.
-- WHAT. The same rule, computed for the one edition: return at once for a non-Candy edition or one with no
-- active priced listing; read the edition's FMV; compute the tier median only when some listing is above
-- 10 x that FMV (the median can only RAISE the ceiling, so otherwise it cannot change the answer); then the
-- 12 h confirmed floor under the ceiling, stamped with the newest last_seen_at. The view is unchanged
-- (fmv-recalc reads it, lib/fmv-candy-ceiling.ts).
-- Proof: equal to the view on all 2,139 Candy editions with a confirmed floor (0 differences in floor or
-- stamp; one statement, production, ~9:15 AM PT); 30,049 -> 1,123 buffers for the no-listing edition from
-- the burst. New pin supabase/tests/candy_edition_confirmed_floor.sql (hand-checked cases + equality with a
-- verbatim copy of the view); two planted defects (median never computed; stamp from in-ceiling listings
-- only) each fail it.
-- anon-exec: revoked (candy_edition_confirmed_floor) — unchanged: CREATE OR REPLACE keeps the ACL; the REVOKE/GRANT pair of 20261021062127 is restated below.
-- Pin: supabase/tests/candy_edition_confirmed_floor.sql.
-- REVERT: re-apply candy_edition_confirmed_floor from 20261021062127_audit_20261020_candy_edition_ask_reads_the_confirmed_floor.sql
--   (its CREATE OR REPLACE block and the REVOKE/GRANT pair only, not its splices).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.candy_edition_confirmed_floor(uuid)'::regprocedure)
     IS DISTINCT FROM '9ba842b2a587e8170b4c3acc1a3b0dbb' THEN
    RAISE EXCEPTION 'candy_edition_confirmed_floor is not the 20261021062127 body this was written against; re-read it before replacing';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.candy_edition_confirmed_floor(p_edition_id uuid)
RETURNS TABLE (floor_ask numeric, floor_ask_verified_at timestamptz)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
DECLARE
  v_tier     tier_type;
  v_max_seen timestamptz;
  v_fmv      numeric;
  v_med      numeric;
  v_ceiling  numeric;
BEGIN
  -- 2026-12-05: computed for THIS edition instead of read from the candy_listing_floor view. The view's first
  --   step is a percentile median of every Candy edition's FMV per tier, built on every call: 30,049 buffers
  --   (56 ms) even for an edition with no listing — 18,917 of 21,552 Candy editions — and it is on every Candy
  --   edition page (get_edition_market_bundle -> get_edition_high_offer). A crawler burst of four such pages
  --   at 3:06 AM PT 12-05 hit the bundle's 8 s timeout. The RULE is the view's, unchanged:
  --     * listings: active, priced > 0, on this edition;
  --     * troll ceiling = NULLIF(10 x GREATEST(edition FMV, tier median FMV), 0), the tier median over Candy
  --       editions with FMV > 0 of the same tier (a NULL tier has no median, as the view's tier = tier join);
  --     * floor = the lowest listing at or under the ceiling seen in the last 12 h; NULL -> no row;
  --     * stamp = the newest last_seen_at over ALL the edition's priced active listings (the view's max).
  --   The median can only RAISE the ceiling, so it is computed only when some listing is above 10 x the
  --   edition's own FMV; otherwise it could not change the answer. Proved equal to the view on all 2,139
  --   Candy editions with a confirmed floor (0 differences in floor or stamp, 12-05 ~10 AM PT); 30,049 ->
  --   1,123 buffers for an edition with no listing. ⚠ The view is still what fmv-recalc reads
  --   (lib/fmv-candy-ceiling.ts): change the rule in BOTH, and the pin
  --   supabase/tests/candy_edition_confirmed_floor.sql compares this function with a copy of the view.
  SELECT e.tier INTO v_tier FROM editions e
   WHERE e.id = p_edition_id AND e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid;
  IF NOT FOUND THEN
    RETURN;  -- not a Candy edition
  END IF;
  SELECT max(l.last_seen_at) INTO v_max_seen FROM candy_listings l
   WHERE l.edition_id = p_edition_id AND l.is_active AND l.price_usd IS NOT NULL AND l.price_usd > 0;
  IF v_max_seen IS NULL THEN
    RETURN;  -- no active priced listing
  END IF;
  SELECT fc.fmv_usd INTO v_fmv FROM candy_fmv_current fc WHERE fc.edition_id = p_edition_id;
  IF v_tier IS NOT NULL AND EXISTS (
       SELECT 1 FROM candy_listings l
        WHERE l.edition_id = p_edition_id AND l.is_active AND l.price_usd > 0
          AND l.price_usd > 10.0 * COALESCE(v_fmv, 0)) THEN
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY fc.fmv_usd::double precision)::numeric INTO v_med
      FROM editions e
      JOIN candy_fmv_current fc ON fc.edition_id = e.id
     WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
       AND fc.fmv_usd IS NOT NULL AND fc.fmv_usd > 0
       AND e.tier = v_tier;
  END IF;
  v_ceiling := NULLIF(10.0 * GREATEST(COALESCE(v_fmv, 0), COALESCE(v_med, 0)), 0);
  RETURN QUERY
    SELECT x.f, v_max_seen
      FROM (
        SELECT min(l.price_usd) FILTER (WHERE l.last_seen_at > now() - interval '12 hours') AS f
          FROM candy_listings l
         WHERE l.edition_id = p_edition_id AND l.is_active
           AND l.price_usd IS NOT NULL AND l.price_usd > 0
           AND (v_ceiling IS NULL OR l.price_usd <= v_ceiling)
      ) x
     WHERE x.f IS NOT NULL;
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.candy_edition_confirmed_floor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_edition_confirmed_floor(uuid) TO postgres, service_role;
