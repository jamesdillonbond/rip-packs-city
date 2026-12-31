-- supabase/tests/fmv_recalc_historical_candidates.sql
--
-- Pins the hourly search for editions that HAVE paid sales but whose newest price is over 7 days old, NO_DATA or absent.
-- What matters: the shortlist comes from edition_fmv_current, a cache that can lag, so the newest fmv_snapshots row has
-- the last word; an edition with no paid sale never takes a slot of the LIMIT; the price is the median of the newest
-- regime. The function DDL is VERBATIM from the registered migration (db-invariants-drift-guard).
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.collections (id uuid);
CREATE TABLE public.editions (id uuid, collection_id uuid, external_id text, tier text);
CREATE TABLE public.edition_fmv_current (edition_id uuid, confidence text, computed_at timestamptz);
CREATE TABLE public.fmv_snapshots (edition_id uuid, confidence text, computed_at timestamptz);
CREATE TABLE public.sales_market (edition_id uuid, collection_id uuid, price_usd numeric, sold_at timestamptz);
CREATE TABLE public.badge_editions (external_id text, collection_id uuid, low_ask numeric);

-- >>> BEGIN verbatim fmv_recalc_historical_candidates (byte-identical to the migration/prod) >>>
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
-- <<< END verbatim fmv_recalc_historical_candidates <<<

CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.got(lim int DEFAULT 200) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(edition_id::text, 2) || ':' || coalesce(prev_confidence, 'none'), ',' ORDER BY edition_id), '')
  FROM public.fmv_recalc_historical_candidates(pg_temp.u(900), '7 days', lim) $$;

-- 901 a busy collection (probed per edition), 902 one with few sales (scanned), 900 Pinnacle, 903 never sold
INSERT INTO public.collections SELECT pg_temp.u(n) FROM generate_series(900, 903) n;
INSERT INTO public.editions (id, collection_id, external_id, tier) VALUES
  (pg_temp.u(1), pg_temp.u(901), 'old',        'COMMON'),   -- cache and history 8 days old
  (pg_temp.u(2), pg_temp.u(901), 'fresh',      'COMMON'),   -- both fresh
  (pg_temp.u(3), pg_temp.u(901), 'cache-lags', 'COMMON'),   -- cache old, history repriced an hour ago
  (pg_temp.u(4), pg_temp.u(901), 'nodata',     NULL),       -- fresh but NO_DATA
  (pg_temp.u(5), pg_temp.u(901), 'never',      'COMMON'),   -- no price at all
  (pg_temp.u(6), pg_temp.u(901), 'unsold',     'COMMON'),   -- stale, no sale
  (pg_temp.u(7), pg_temp.u(901), 'ultimate',   'ULTIMATE'),
  (pg_temp.u(8), pg_temp.u(900), 'pin',        'COMMON'),
  (pg_temp.u(9), pg_temp.u(902), 'scan-sold',  'COMMON'),
  (pg_temp.u(10), pg_temp.u(902), 'scan-unsold', 'COMMON'),
  (pg_temp.u(11), pg_temp.u(903), 'no-market', 'COMMON');
INSERT INTO public.edition_fmv_current VALUES
  (pg_temp.u(1), 'LOW', now() - interval '8 days'), (pg_temp.u(2), 'LOW', now() - interval '1 day'),
  (pg_temp.u(3), 'LOW', now() - interval '8 days'), (pg_temp.u(4), 'NO_DATA', now() - interval '1 day'),
  (pg_temp.u(6), 'LOW', now() - interval '8 days'), (pg_temp.u(7), 'LOW', now() - interval '8 days'),
  (pg_temp.u(8), 'LOW', now() - interval '8 days');
INSERT INTO public.fmv_snapshots SELECT * FROM public.edition_fmv_current;
INSERT INTO public.fmv_snapshots VALUES (pg_temp.u(3), 'MEDIUM', now() - interval '1 hour'),
  (pg_temp.u(1), 'HIGH', now() - interval '30 days');
-- 60 sales of the fresh edition make collection 901 busy: more than its stale editions * 8 + 1, so it is probed
INSERT INTO public.sales_market SELECT pg_temp.u(2), pg_temp.u(901), 5, now() - make_interval(hours => g) FROM generate_series(1, 60) g;
INSERT INTO public.sales_market VALUES
  (pg_temp.u(1), pg_temp.u(901), 10,  now() - interval '40 days'),
  (pg_temp.u(1), pg_temp.u(901), 20,  now() - interval '41 days'),
  (pg_temp.u(1), pg_temp.u(901), 60,  now() - interval '42 days'),
  (pg_temp.u(1), pg_temp.u(901), 900, now() - interval '700 days'),
  (pg_temp.u(3), pg_temp.u(901), 10,  now() - interval '40 days'),
  (pg_temp.u(4), pg_temp.u(901), 10,  now() - interval '40 days'),
  (pg_temp.u(5), pg_temp.u(901), 10,  now() - interval '40 days'),
  (pg_temp.u(6), pg_temp.u(901), 0,   now() - interval '40 days'),
  (pg_temp.u(7), pg_temp.u(901), 10,  now() - interval '40 days'),
  (pg_temp.u(8), pg_temp.u(900), 10,  now() - interval '40 days'),
  (pg_temp.u(9), pg_temp.u(902), 10,  now() - interval '40 days');
INSERT INTO public.badge_editions VALUES ('old', pg_temp.u(901), 33), ('old', pg_temp.u(901), 20000);

SELECT _assert_eq(pg_temp.got(), '01:LOW,04:NO_DATA,05:none,09:none',
  'stale, NO_DATA and never-priced editions with a paid sale, from a busy and a quiet collection, with the newest confidence; not the fresh, unsold, ultimate, Pinnacle or repriced one');
SELECT _assert_eq(
  (SELECT avg_price::text || '|' || min_price || '|' || sales_count || '|' || low_ask
     FROM public.fmv_recalc_historical_candidates(pg_temp.u(900)) WHERE edition_id = pg_temp.u(1)),
  '20|10|3|33', 'median and low of the newest regime only, and the best sane ask');
SELECT _assert_eq((SELECT count(*)::text FROM public.fmv_recalc_historical_candidates(pg_temp.u(900), '7 days', 2)), '2',
  'the limit is honoured');
-- With the shortlisted-but-repriced edition the only one before a real one, the limit still finds the real one.
DELETE FROM public.editions WHERE id NOT IN (pg_temp.u(1), pg_temp.u(2), pg_temp.u(3), pg_temp.u(6));
SELECT _assert_eq(pg_temp.got(1), '01:LOW', 'an edition the re-read or the sale test drops never uses up the limit');

ROLLBACK;
