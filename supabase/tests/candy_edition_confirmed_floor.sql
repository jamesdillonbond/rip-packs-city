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
-- (supabase/migrations/20261206164058_audit_20261206_candy_tier_median_fmv_precomputed.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- 2026-12-06 (20261206164058): the tier median is read from candy_tier_median_fmv, refreshed by
-- refresh_candy_tier_median_fmv(); the fixture builds it through that refresher, and pins its write-first
-- delete and its refusal to empty the table.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TYPE public.tier_type AS ENUM ('COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY');
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, tier public.tier_type);
CREATE TABLE public.candy_fmv_current (edition_id uuid, fmv_usd numeric);
CREATE TABLE public.candy_listings (
  edition_id uuid, token_mint text, is_active boolean, price_usd numeric, price_sol numeric,
  seller text, last_seen_at timestamptz);

CREATE TABLE public.pipeline_runs (
  pipeline text, started_at timestamptz, finished_at timestamptz, ok boolean, rows_written integer, extra jsonb);
-- The median table and its refresher, copied from 20261206164058 (the refresher is exercised below).
create table if not exists public.candy_tier_median_fmv (
  tier            public.tier_type primary key,
  tier_median_fmv numeric     not null,
  n_editions      integer     not null,
  refreshed_at    timestamptz not null default now()
);
create or replace function public.refresh_candy_tier_median_fmv()
returns jsonb
language plpgsql
set search_path = public
as $fn$
declare
  v_t0      timestamptz := clock_timestamp();
  v_tiers   public.tier_type[];
  v_written int;
  v_dropped int;
begin
  -- The median expression is the view's, verbatim: Candy editions with FMV > 0, per tier.
  with up as (
  insert into public.candy_tier_median_fmv as t (tier, tier_median_fmv, n_editions, refreshed_at)
  select e.tier,
         percentile_cont(0.5::double precision) within group (order by fc.fmv_usd::double precision)::numeric,
         count(*)::int,
         now()
    from public.editions e
    join public.candy_fmv_current fc on fc.edition_id = e.id
   where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
     and fc.fmv_usd is not null and fc.fmv_usd > 0::numeric
     and e.tier is not null
   group by e.tier
  on conflict (tier) do update
    set tier_median_fmv = excluded.tier_median_fmv,
        n_editions      = excluded.n_editions,
        refreshed_at    = excluded.refreshed_at
  returning t.tier
  )
  select array_agg(up.tier) into v_tiers from up;
  v_written := coalesce(array_length(v_tiers, 1), 0);
  if v_written = 0 then
    raise exception 'refresh_candy_tier_median_fmv: no tier median computed; keeping the previous medians';
  end if;
  -- Write first, then delete only the tiers this run did not write. By the SET of tiers written, not by
  -- refreshed_at = now(): now() is fixed for a transaction, so two refreshes in one would keep a stale row.
  delete from public.candy_tier_median_fmv t where t.tier <> all (v_tiers);
  get diagnostics v_dropped = row_count;
  insert into public.pipeline_runs (pipeline, started_at, finished_at, ok, rows_written, extra)
  values ('candy-tier-median-fmv', v_t0, clock_timestamp(), true, v_written,
          jsonb_build_object('tiers_written', v_written, 'tiers_dropped', v_dropped));
  return jsonb_build_object('tiers_written', v_written, 'tiers_dropped', v_dropped);
end
$fn$;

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
  -- 2026-12-05: computed for THIS edition instead of read from the candy_listing_floor view. The RULE is the
  --   view's, unchanged:
  --     * listings: active, priced > 0, on this edition;
  --     * troll ceiling = NULLIF(10 x GREATEST(edition FMV, tier median FMV), 0), the tier median over Candy
  --       editions with FMV > 0 of the same tier (a NULL tier has no median, as the view's tier = tier join);
  --     * floor = the lowest listing at or under the ceiling seen in the last 12 h; NULL -> no row;
  --     * stamp = the newest last_seen_at over ALL the edition's priced active listings (the view's max).
  -- 2026-12-06: the tier median is READ from candy_tier_median_fmv (refreshed every 30 min by pg_cron) instead
  --   of built per call: 25,596 -> a primary-key probe for an edition that takes the median branch. The view
  --   reads the same table. ⚠ The view is still what fmv-recalc reads (lib/fmv-candy-ceiling.ts): change the
  --   rule in BOTH, and the pin supabase/tests/candy_edition_confirmed_floor.sql compares this function with
  --   a copy of the view.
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
  IF v_tier IS NOT NULL THEN
    SELECT tm.tier_median_fmv INTO v_med FROM candy_tier_median_fmv tm WHERE tm.tier = v_tier;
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

-- The production view as of 20261206164058 (the tier median read from candy_tier_median_fmv).
CREATE VIEW public.candy_listing_floor AS
 WITH tier_median AS (
         SELECT tm.tier,
            tm.tier_median_fmv
           FROM candy_tier_median_fmv tm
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

-- 2026-12-06: the tier medians come from the refresher, not from the read.
SELECT public.refresh_candy_tier_median_fmv();
SELECT _assert_eq((SELECT tier_median_fmv::text FROM public.candy_tier_median_fmv WHERE tier = 'COMMON'), '4',
  'COMMON median of 2, 4, 100 (the same percentile the view computed per call)');
SELECT _assert_eq((SELECT tier_median_fmv::text FROM public.candy_tier_median_fmv WHERE tier = 'RARE'), '10',
  'RARE median: C has no FMV, so only M3 (10) counts');
SELECT _assert_eq((SELECT count(*)::text FROM public.candy_tier_median_fmv), '3',
  'one row per tier with an FMV (COMMON, UNCOMMON, RARE); no NULL-tier row');
SELECT _assert_eq((SELECT count(*)::text FROM public.pipeline_runs WHERE pipeline = 'candy-tier-median-fmv' AND ok AND rows_written = 3), '1',
  'the refresh logs one ok run with the tiers it wrote');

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

-- A tier that lost every FMV is dropped AFTER the others are rewritten (write first, delete what was not written).
DELETE FROM public.candy_fmv_current WHERE edition_id = '00000000-0000-0000-0000-000000000023';
SELECT public.refresh_candy_tier_median_fmv();
SELECT _assert_eq((SELECT string_agg(tier::text, ',' ORDER BY tier) FROM public.candy_tier_median_fmv), 'COMMON,UNCOMMON',
  'RARE lost its only FMV: its row goes, the others stay');

-- A refresh that computes NO median raises and keeps the previous medians: an empty table would drop every
-- no-FMV edition's ceiling to NULL and admit trolls as floors.
DELETE FROM public.candy_fmv_current;
DO $do$
BEGIN
  PERFORM public.refresh_candy_tier_median_fmv();
  RAISE EXCEPTION 'expected the empty refresh to raise';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE 'refresh_candy_tier_median_fmv: no tier median computed%' THEN RAISE; END IF;
END $do$;
SELECT _assert_eq((SELECT count(*)::text FROM public.candy_tier_median_fmv), '2',
  'an empty refresh leaves the previous medians in place');

SELECT '✓ candy_edition_confirmed_floor: all assertions passed' AS result;

ROLLBACK;
