-- audit_20261206_candy_tier_median_fmv_precomputed
--
-- The Candy troll ceiling is NULLIF(10 x GREATEST(edition FMV, tier median FMV), 0). Its TIER MEDIAN was built
-- on every read: a percentile over candy_fmv_current, which is itself a DISTINCT ON over every Candy row of
-- fmv_snapshots (~33k rows). Measured 12-06 ~8:40 AM PT, warm:
--   * candy_edition_confirmed_floor('2417f719-...') (Max Fried, 2025 All-Star Icons, Core; its listing is above
--     10 x its own FMV, so it takes the median branch) = 25,596 buffers, 53 ms, 0 rows. 1,294 of the 2,654
--     Candy editions with a priced listing take that branch (887 because they have no FMV at all), and every
--     view of their edition pages paid it (get_edition_market_bundle -> get_edition_high_offer). Under a cold
--     cache it hit the bundle's 8 s timeout at 1:42 PM PT 12-05 (overnight handoff 12-06, item 8).
--   * the candy_listing_floor view read in full (fmv-recalc's ceiling, lib/fmv-candy-ceiling.ts, and the other
--     readers) = 46,887 buffers, ~23k of them the tier median.
--
-- The median now lives in public.candy_tier_median_fmv (one row per non-NULL tier), refreshed every 30 min by
-- pg_cron. BOTH readers take it from there, so the rule stays shared and the pin's function-equals-view check
-- still holds. ⚠ Equivalence is TIME-SHIFTED: the median is the one as of the last refresh (<= 30 min + run
-- time), not "now". A per-tier median over thousands of editions moves by cents inside a 30-min FMV burst, and
-- it can only move the ceiling (10 x median), never the floor itself, so the bound is: a listing within that
-- drift of 10 x the tier median may be in or out of the ceiling for up to ~30 min.
--   * The refresh WRITES FIRST, then deletes only tiers it did not write (a tier that lost every FMV). A refresh
--     that computes NO tier raises instead: an empty table would drop every no-FMV edition's ceiling to NULL and
--     let trolls through as floors, so a failed or empty read keeps the previous medians and fails the run.
--   * It logs a pipeline_runs row (`candy-tier-median-fmv`) and is on the cadence watchlist, so a dead refresh
--     is reported rather than freezing the medians silently.
--   * A NULL tier has no row, as before: the view joined tm.tier = e.tier, which never matches NULL.
--
-- Revert (restores the per-call median; the table is harmless to keep or drop afterwards):
--   re-apply the function body from 20261205171902_audit_20261205_candy_edition_confirmed_floor_per_edition.sql
--   and the view text in the comment block at the end of this file; then
--   select cron.unschedule('rpc-candy-tier-median-fmv');
--   delete from public.pipeline_cadence_watchlist where pipeline = 'candy-tier-median-fmv';
--   drop function public.refresh_candy_tier_median_fmv(); drop table public.candy_tier_median_fmv;
set local lock_timeout = '3s';

create table if not exists public.candy_tier_median_fmv (
  tier            public.tier_type primary key,
  tier_median_fmv numeric     not null,
  n_editions      integer     not null,
  refreshed_at    timestamptz not null default now()
);
alter table public.candy_tier_median_fmv enable row level security;
revoke all on public.candy_tier_median_fmv from public, anon, authenticated;
grant select on public.candy_tier_median_fmv to service_role;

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
revoke execute on function public.refresh_candy_tier_median_fmv() from public, anon, authenticated;
grant execute on function public.refresh_candy_tier_median_fmv() to service_role;
-- anon-exec: revoked (refresh_candy_tier_median_fmv) — new maintenance writer; pg_cron (postgres) and service_role only.

-- Seed before either reader switches to the table.
select public.refresh_candy_tier_median_fmv();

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
-- anon-exec: unchanged (candy_edition_confirmed_floor) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon = false, authenticated = false (12-06).

-- Same columns, same order, same types; only the tier_median CTE changes. WITH keeps security_invoker
-- (a bare CREATE OR REPLACE VIEW resets reloptions).
CREATE OR REPLACE VIEW public.candy_listing_floor WITH (security_invoker = on) AS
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

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, notes, is_active)
VALUES ('candy-tier-median-fmv', 120, 240, 'medium',
        'Added 2026-12-06: refresh_candy_tier_median_fmv() (pg_cron :01/:31) refreshes the per-tier median FMV that the Candy troll ceiling reads (candy_edition_confirmed_floor + candy_listing_floor). If silent, the medians freeze at their last value; floors stay correct unless a listing sits near 10 x a tier median that has since moved.',
        true)
ON CONFLICT (pipeline) DO NOTHING;

SELECT cron.schedule('rpc-candy-tier-median-fmv', '1,31 * * * *', 'SELECT public.refresh_candy_tier_median_fmv()');

-- Revert text for the view (pg_get_viewdef 2026-12-06, before this migration): replace the tier_median CTE above with
--   SELECT e.tier, percentile_cont(0.5::double precision) WITHIN GROUP (ORDER BY (fc.fmv_usd::double precision))::numeric AS tier_median_fmv
--     FROM editions e JOIN candy_fmv_current fc ON fc.edition_id = e.id
--    WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid AND fc.fmv_usd IS NOT NULL AND fc.fmv_usd > 0::numeric
--    GROUP BY e.tier
