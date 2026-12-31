-- fmv-recalc's hourly search for editions whose price is a week old, or missing, stops reading the whole sales history.
--
-- WHY. 2026-12-31 PT, 24 h of gateway logs: 30 calls, 50.2 s on average, 10 killed at the 60 s limit (each kill leaves the
-- hour's stale prices for the next run). EXPLAIN found two causes:
--   1. `sold_colls` asks "does this collection have any paid sale?" with EXISTS over the sales_market view. The planner
--      turned it into a hash over ALL 7.2M sales rows.
--   2. `stale` probed the newest snapshot of each of ~121k editions (alone, over 60 s with a cold cache).
-- WHAT. (1) LATERAL ... ORDER BY sold_at DESC LIMIT 1. (2) The shortlist comes from edition_fmv_current, and every edition
-- that also has a paid sale is then tested against its newest row in fmv_snapshots, so nothing is returned on the cache's
-- word. The one possible difference: an edition whose newest snapshot was DELETED or rewritten to NO_DATA without a newer
-- computed_at is seen after the cache's nightly full rebuild (2:36 AM PT), not within the hour.
-- MEASURED. Whole candidate search, cold: 12.95 s, 41k blocks, 24 rows (28 on the shortlist, 4 dropped by the re-read).
-- EQUIVALENCE, cache against history in one snapshot, every edition of the five collections this step can return
-- (Top Shot, All Day, Golazos, UFC, Candy: 44,442 editions): 19,279 stale by history, 0 missed, 5 extra (dropped by the re-read).
-- Signature, STABLE, SECURITY DEFINER, 60 s limit, search_path and ACL unchanged.
-- anon-exec: unchanged (fmv_recalc_historical_candidates) — CREATE OR REPLACE of an existing fn; ACL preserved (postgres, service_role).
-- Revert: the function block of 20261125030623_audit_20261124_fmv_recalc_historical_candidates_scans_low_volume_collections.sql.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.fmv_recalc_historical_candidates(uuid,interval,integer)'::regprocedure)
       IS DISTINCT FROM 'c0c8adece065b3890221914f550ef3b8' THEN
    RAISE EXCEPTION 'fmv_recalc_historical_candidates changed since 20261125030623; re-read live prosrc before replacing';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.fmv_recalc_historical_candidates(p_pinnacle_collection_id uuid, p_stale_after interval DEFAULT '7 days'::interval, p_limit integer DEFAULT 200)
 RETURNS TABLE(edition_id uuid, collection_id uuid, avg_price numeric, min_price numeric, sales_count bigint, latest_sold_at timestamp with time zone, prev_confidence text, low_ask numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET statement_timeout TO '60s'
 SET search_path TO 'public'
AS $function$
  WITH sold_colls AS MATERIALIZED (
    -- 2026-11-21: only collections that HAVE a paid sale in sales_market can yield a candidate, so a
    -- collection with none is skipped before the per-edition probe. Exact by construction (the probe
    -- below is the same predicate) and re-derived every call, so it stays right if a collection starts
    -- selling. Panini (its sales live in panini_sales) put 9,320 of 28,393 stale editions through
    -- 7 sales partitions each for nothing: 1.18M -> 690k buffers, 23 s -> 15.5 s on 11-21.
    -- 2026-12-31: LATERAL ... LIMIT 1, newest sale first, never EXISTS: through the sales_market view EXISTS became a
    -- hash over all 7.2M sales rows (seven sequential scans) to answer yes or no for nine collections.
    SELECT c.id FROM public.collections c
    CROSS JOIN LATERAL (
      SELECT 1 FROM public.sales_market x
      WHERE x.collection_id = c.id AND x.price_usd > 0
      ORDER BY x.sold_at DESC
      LIMIT 1
    ) has_sale
  ),
  stale AS MATERIALIZED (
    -- The SELECTIVE half, alone. 2026-12-31: a SHORTLIST from edition_fmv_current (one row per edition), read once,
    -- instead of a newest-snapshot probe for each of 121k editions. It can lag fmv_snapshots, so nothing is returned
    -- on its word: `cand` re-reads the newest snapshot of every survivor. Same shape as fmv_backfill_candidates.
    SELECT e.id, e.collection_id, e.external_id
    FROM editions e
    LEFT JOIN public.edition_fmv_current ec ON ec.edition_id = e.id
    WHERE (ec.edition_id IS NULL
           OR ec.confidence = 'NO_DATA'
           OR ec.computed_at < now() - p_stale_after)
      AND (e.tier IS NULL OR e.tier <> 'ULTIMATE')
      AND e.collection_id <> p_pinnacle_collection_id
      AND e.collection_id IN (SELECT sc.id FROM sold_colls sc)
  ),
  coll_scan AS MATERIALIZED (
    -- 2026-11-24: per stale collection, decide how to run the paid-sale test. Read at most
    -- n_stale * 8 + 1 of the collection's paid sales (8 = the sales partitions one probe walks).
    -- If that read was NOT cut off, it holds every paid sale the collection has, so `eds` is the
    -- complete set and `scanned` is true; otherwise fall back to the per-edition probe below.
    -- Exact either way: both arms test the same predicate (a sales_market row, price_usd > 0).
    -- Candy (18.4k stale editions, 18.9k paid-sale rows, 3,079 editions) takes the scan; Top Shot,
    -- All Day, Golazos and UFC keep probing. Measured 11-24: probe half 400k -> 66k buffers.
    -- ⚠ Must stay a parameterised LATERAL with its own LIMIT. An IN (SELECT ... collection_id IN
    -- ...) form seq-scanned all 7.6M sales rows (measured, 248k blocks read).
    SELECT pc.collection_id, (x.n_rows <= pc.n_stale * 8) AS scanned, x.eds
    FROM (SELECT st.collection_id, count(*) AS n_stale FROM stale st GROUP BY st.collection_id) pc
    CROSS JOIN LATERAL (
      SELECT count(*) AS n_rows, array_agg(DISTINCT q.edition_id) AS eds
      FROM (SELECT sm.edition_id FROM public.sales_market sm
             WHERE sm.collection_id = pc.collection_id AND sm.price_usd > 0
             ORDER BY sm.sold_at DESC
             LIMIT pc.n_stale * 8 + 1) q
    ) x
  ),
  sold AS MATERIALIZED (
    -- The non-selective half, paid only for survivors -- and the LIMIT stays AFTER it, so
    -- zero-paid-sale editions can never squat the candidate set. At most one row per stale edition.
    -- 2026-11-10: per-row LATERAL ... LIMIT 1 probes, not EXISTS (EXISTS became a hash semi-join over
    -- all 7.6M sales rows). 2026-11-24: a collection whose paid sales are few next to its stale
    -- editions is answered from coll_scan's complete set instead of 8 probes per edition.
    SELECT u.id, u.collection_id, u.external_id
    FROM (
      SELECT s.id, s.collection_id, s.external_id
      FROM stale s
      JOIN coll_scan cs ON cs.collection_id = s.collection_id AND cs.scanned
      WHERE s.id = ANY (cs.eds)
      UNION ALL
      SELECT s.id, s.collection_id, s.external_id
      FROM stale s
      JOIN coll_scan cs ON cs.collection_id = s.collection_id AND NOT cs.scanned
      CROSS JOIN LATERAL (
        SELECT 1 FROM public.sales_market sa WHERE sa.edition_id = s.id AND sa.price_usd > 0
        LIMIT 1
      ) has_paid_sale
    ) u
  ),
  cand AS (
    -- 2026-12-31: the staleness test itself, on the real history, for the few dozen that got this far.
    SELECT u.id, u.collection_id, u.external_id, la.confidence::text AS prev_confidence
    FROM sold u
    LEFT JOIN LATERAL (
      SELECT fs.edition_id, fs.confidence, fs.computed_at
      FROM fmv_snapshots fs
      WHERE fs.edition_id = u.id
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) la ON true
    WHERE la.edition_id IS NULL
       OR la.confidence = 'NO_DATA'
       OR la.computed_at < now() - p_stale_after
    LIMIT p_limit
  )
  SELECT
    c.id,
    c.collection_id,
    -- 2026-09-25: MEDIAN and MIN of the LAST 30 paid sales — the estimator
    -- drain_fmv_cold_tail writes for the same population — never the all-time
    -- mean (see the header). `avg_price` keeps its name for the route.
    -- 2026-09-25 (#140): of those 30, only the ones within 90 days of the
    -- newest sale, never fewer than the 3 most recent (same as the drain).
    h.med::numeric,
    h.mn::numeric,
    h.n,
    h.last_sold,
    c.prev_confidence,
    (SELECT MAX(be.low_ask) FROM badge_editions be
      WHERE be.external_id = c.external_id AND be.collection_id = c.collection_id
        AND be.low_ask > 0 AND be.low_ask <= 10000)
  FROM cand c
  CROSS JOIN LATERAL (
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r.price_usd) AS med,
           MIN(r.price_usd) AS mn,
           COUNT(*)         AS n,
           MAX(r.sold_at)   AS last_sold
    FROM (
      SELECT w.price_usd, w.sold_at
      FROM (
        SELECT l.price_usd, l.sold_at,
               row_number() OVER (ORDER BY l.sold_at DESC) AS rn,
               max(l.sold_at) OVER () AS newest
        FROM (
          SELECT s.price_usd, s.sold_at
          FROM public.sales_market s
          WHERE s.edition_id = c.id AND s.price_usd > 0
          ORDER BY s.sold_at DESC
          LIMIT 30
        ) l
      ) w
      WHERE w.rn <= 3 OR w.sold_at >= w.newest - INTERVAL '90 days'
    ) r
  ) h
  WHERE h.n > 0;
$function$;
