-- DB invariant: public.candy_edition_confirmed_floor(p_edition_id) — a Candy MLB edition's confirmed
-- (troll-filtered) listing floor and when it was last seen, for get_edition_high_offer's Candy arm.
--
-- Pins (2026-12-05, when the function stopped reading the candy_listing_floor view per call):
--   * the floor is the lowest active, priced listing at or under the troll ceiling seen in the last 12 h;
--   * the ceiling is 10 x GREATEST(edition FMV, tier median FMV): a listing above the edition's own 10 x
--     FMV still counts when the tier median raises the ceiling over it, and a troll above both does not;
--   * an edition with no FMV uses the tier median alone; a NULL tier with no FMV has no ceiling;
--   * the stamp is the newest last_seen_at over all the edition's priced active listings;
--   * no row for: an edition with only stale listings, with no listing, with only inactive listings, and
--     any edition that is not Candy;
--   * the function equals a VERBATIM copy of the production candy_listing_floor view (pg_get_viewdef,
--     12-05) on every fixture edition — the rule is shared with fmv-recalc, so a change to one must be
--     made in both.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261205171902_audit_20261205_candy_edition_confirmed_floor_per_edition.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TYPE public.tier_type AS ENUM ('COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY');
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, tier public.tier_type);
CREATE TABLE public.candy_fmv_current (edition_id uuid, fmv_usd numeric);
CREATE TABLE public.candy_listings (
  edition_id uuid, token_mint text, is_active boolean, price_usd numeric, price_sol numeric,
  seller text, last_seen_at timestamptz);

-- >>> BEGIN verbatim candy_edition_confirmed_floor (keep byte-identical to the migration) >>>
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
-- <<< END verbatim candy_edition_confirmed_floor <<<

-- The production view, verbatim from pg_get_viewdef('candy_listing_floor') on 2026-12-05.
CREATE VIEW public.candy_listing_floor AS
 WITH tier_median AS (
         SELECT e.tier,
            percentile_cont(0.5::double precision) WITHIN GROUP (ORDER BY (fc.fmv_usd::double precision))::numeric AS tier_median_fmv
           FROM editions e
             JOIN candy_fmv_current fc ON fc.edition_id = e.id
          WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid AND fc.fmv_usd IS NOT NULL AND fc.fmv_usd > 0::numeric
          GROUP BY e.tier
        ), scored AS (
         SELECT l.edition_id,
            l.price_sol,
            l.price_usd,
            l.seller,
            l.last_seen_at,
            NULLIF(10.0 * GREATEST(COALESCE(fc.fmv_usd::numeric, 0::numeric), COALESCE(tm.tier_median_fmv, 0::numeric)), 0::numeric) AS troll_ceiling
           FROM candy_listings l
             JOIN editions e ON e.id = l.edition_id
             LEFT JOIN candy_fmv_current fc ON fc.edition_id = l.edition_id
             LEFT JOIN tier_median tm ON tm.tier = e.tier
          WHERE l.is_active AND l.edition_id IS NOT NULL AND l.price_usd IS NOT NULL AND l.price_usd > 0::numeric
        )
 SELECT edition_id,
    min(price_sol) FILTER (WHERE troll_ceiling IS NULL OR price_usd <= troll_ceiling) AS floor_sol,
    min(price_usd) FILTER (WHERE troll_ceiling IS NULL OR price_usd <= troll_ceiling) AS floor_usd,
    count(*) FILTER (WHERE troll_ceiling IS NULL OR price_usd <= troll_ceiling) AS listing_count,
    count(DISTINCT seller) FILTER (WHERE troll_ceiling IS NULL OR price_usd <= troll_ceiling) AS distinct_sellers,
    max(last_seen_at) AS last_seen_at,
    count(*) FILTER (WHERE troll_ceiling IS NOT NULL AND price_usd > troll_ceiling) AS excluded_troll_count,
    count(*) FILTER (WHERE troll_ceiling IS NOT NULL AND price_usd > troll_ceiling) > 0 AS floor_capped,
    min(price_usd) FILTER (WHERE (troll_ceiling IS NULL OR price_usd <= troll_ceiling) AND last_seen_at > (now() - '12:00:00'::interval)) AS confirmed_floor_usd,
    count(*) FILTER (WHERE (troll_ceiling IS NULL OR price_usd <= troll_ceiling) AND last_seen_at > (now() - '12:00:00'::interval)) AS confirmed_listing_count
   FROM scored
  GROUP BY edition_id;

\set candy '''209ade70-32c5-4470-bc7c-4793d660f713'''
\set ts    '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''

INSERT INTO public.editions VALUES
  ('00000000-0000-0000-0000-00000000000a', :candy::uuid, 'A',  'UNCOMMON'),  -- own-FMV ceiling, a stale lower ask
  ('00000000-0000-0000-0000-00000000000b', :candy::uuid, 'B',  'COMMON'),    -- tier median raises the ceiling
  ('00000000-0000-0000-0000-00000000000c', :candy::uuid, 'C',  'RARE'),      -- no FMV: tier median alone
  ('00000000-0000-0000-0000-00000000000d', :candy::uuid, 'D',  NULL),        -- NULL tier, no FMV: no ceiling
  ('00000000-0000-0000-0000-00000000000e', :candy::uuid, 'E',  'COMMON'),    -- only stale listings
  ('00000000-0000-0000-0000-00000000000f', :candy::uuid, 'F',  'COMMON'),    -- no listing
  ('00000000-0000-0000-0000-000000000010', :candy::uuid, 'G',  'COMMON'),    -- only an inactive listing
  ('00000000-0000-0000-0000-000000000011', :ts::uuid,    'TS', 'COMMON'),    -- not Candy
  ('00000000-0000-0000-0000-000000000021', :candy::uuid, 'M1', 'COMMON'),    -- median feeders
  ('00000000-0000-0000-0000-000000000022', :candy::uuid, 'M2', 'COMMON'),
  ('00000000-0000-0000-0000-000000000023', :candy::uuid, 'M3', 'RARE');

INSERT INTO public.candy_fmv_current VALUES
  ('00000000-0000-0000-0000-00000000000a', 2),
  ('00000000-0000-0000-0000-00000000000b', 2),    -- COMMON median of 2, 4, 100 = 4 -> ceiling 40
  ('00000000-0000-0000-0000-000000000021', 4),
  ('00000000-0000-0000-0000-000000000022', 100),
  ('00000000-0000-0000-0000-000000000023', 10);   -- RARE median 10 -> C's ceiling 100

INSERT INTO public.candy_listings VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a1', true,  5,    0.03, 's1', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000000a', 'a2', true,  3,    0.02, 's2', now() - interval '13 hours'),  -- lower but stale
  ('00000000-0000-0000-0000-00000000000a', 'a3', true,  50,   0.30, 's3', now() - interval '30 minutes'), -- troll (> 20)
  ('00000000-0000-0000-0000-00000000000b', 'b1', true,  30,   0.20, 's1', now() - interval '2 hours'),    -- > own 20, <= 40
  ('00000000-0000-0000-0000-00000000000b', 'b2', true,  500,  3.00, 's2', now() - interval '2 hours'),    -- troll
  ('00000000-0000-0000-0000-00000000000c', 'c1', true,  50,   0.30, 's1', now() - interval '3 hours'),
  ('00000000-0000-0000-0000-00000000000c', 'c2', true,  200,  1.20, 's2', now() - interval '3 hours'),    -- troll (> 100)
  ('00000000-0000-0000-0000-00000000000d', 'd1', true,  9999, 60,   's1', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000000d', 'd2', true,  7,    0.04, 's2', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-00000000000e', 'e1', true,  9,    0.05, 's1', now() - interval '20 hours'),
  ('00000000-0000-0000-0000-000000000010', 'g1', false, 9,    0.05, 's1', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000011', 't1', true,  9,    0.05, 's1', now() - interval '1 hour');

SELECT _assert_eq((SELECT floor_ask::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000a')), '5',
  'the lowest listing seen in 12 h under the own-FMV ceiling (the stale 3 and the troll 50 do not count)');
SELECT _assert((SELECT floor_ask_verified_at > now() - interval '31 minutes' FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000a')),
  'the stamp is the newest last_seen_at over all priced listings, the troll''s included');
SELECT _assert_eq((SELECT floor_ask::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000b')), '30',
  'the tier median raises the ceiling over the edition''s own 10 x FMV; the troll above both does not count');
SELECT _assert_eq((SELECT floor_ask::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000c')), '50',
  'no FMV: the tier median alone sets the ceiling');
SELECT _assert_eq((SELECT floor_ask::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000d')), '7',
  'a NULL tier with no FMV has no ceiling');
SELECT _assert_eq((SELECT count(*)::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000e')), '0', 'only stale listings: no row');
SELECT _assert_eq((SELECT count(*)::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-00000000000f')), '0', 'no listing: no row');
SELECT _assert_eq((SELECT count(*)::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-000000000010')), '0', 'only an inactive listing: no row');
SELECT _assert_eq((SELECT count(*)::text FROM public.candy_edition_confirmed_floor('00000000-0000-0000-0000-000000000011')), '0', 'not a Candy edition: no row');

-- The function equals the production view on every fixture edition (floor and stamp).
SELECT _assert_eq((
  SELECT count(*)::text FROM public.editions e
  LEFT JOIN LATERAL public.candy_edition_confirmed_floor(e.id) f ON true
  LEFT JOIN public.candy_listing_floor v ON v.edition_id = e.id AND v.confirmed_floor_usd IS NOT NULL
                                         AND e.collection_id = :candy::uuid
  WHERE f.floor_ask IS DISTINCT FROM v.confirmed_floor_usd
     OR f.floor_ask_verified_at IS DISTINCT FROM v.last_seen_at), '0',
  'the function and the candy_listing_floor view agree on every edition');

SELECT '✓ candy_edition_confirmed_floor: all assertions passed' AS result;

ROLLBACK;
