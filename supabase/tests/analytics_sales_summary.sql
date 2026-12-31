-- DB invariant: public.analytics_sales_summary — the Sales Analytics figures for a window. Claims:
--   1. every collection: sales and Pinnacle sales are both counted, split by collection under the short names;
--   2. the earlier period is the equal-length window before the start, and holds none of the window's own sales;
--   3. one collection: its own sales only, with no Pinnacle sale unless Pinnacle is asked for;
--   4. a name that is no collection returns zero sales, never every sale;
--   5. (2026-12-31) every collection is read by naming each one; a sale with NO collection id is still counted.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261231184157_audit_20261231_sales_summary_and_leaderboard_name_every_collection.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.

BEGIN;

CREATE TABLE public.sales (price_usd numeric, buyer_address text, seller_address text, collection text,
  marketplace text, sold_at timestamptz, collection_id uuid);
CREATE TABLE public.pinnacle_sales (sale_price_usd numeric, buyer_address text, seller_address text, sold_at timestamptz);
CREATE TABLE public.collections (id uuid PRIMARY KEY, slug text);

-- >>> BEGIN verbatim >>>
CREATE OR REPLACE FUNCTION public.analytics_sales_summary(p_start_at timestamptz DEFAULT NULL, p_end_at timestamptz DEFAULT NULL, p_collections text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  current_period jsonb;
  prior_period jsonb;
  prior_raw jsonb;
  d1 jsonb;
  d2 jsonb;
  prior_start timestamptz;
  prior_end timestamptz;
  collection_breakdown jsonb;
  marketplace_breakdown jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
  v_plo timestamptz;
  v_ids uuid[];
  v_pin boolean;
  v_sql text;
  v_sales_pred text := '';
  v_pin_pred text := '';
  c_floor constant timestamptz := '2025-01-01 00:00:00+00';
BEGIN
  IF p_start_at IS NOT NULL AND p_end_at IS NOT NULL THEN
    prior_end := p_start_at;
    prior_start := p_start_at - (p_end_at - p_start_at);
  END IF;

  v_pin := (p_collections IS NULL OR 'pinnacle' = ANY(p_collections));

  IF p_collections IS NOT NULL THEN
    SELECT COALESCE(array_agg(c.id), ARRAY[]::uuid[]) INTO v_ids
    FROM collections c
    WHERE c.slug IN (
      SELECT CASE q
               WHEN 'topshot'        THEN 'nba_top_shot'
               WHEN 'allday'         THEN 'nfl_all_day'
               WHEN 'golazos'        THEN 'laliga_golazos'
               WHEN 'ufc'            THEN 'ufc_strike'
               WHEN 'nba_top_shot'   THEN NULL
               WHEN 'nfl_all_day'    THEN NULL
               WHEN 'laliga_golazos' THEN NULL
               WHEN 'ufc_strike'     THEN NULL
               ELSE q
             END
      FROM unnest(p_collections) AS q
    );
    v_sales_pred := ' AND s.collection_id = ANY($4) ';
    IF NOT v_pin THEN
      v_pin_pred := ' AND false ';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM sales x WHERE x.collection_id IS NULL AND x.sold_at >= c_floor) THEN
    -- 2026-12-31: every collection is NAMED. The covering index leads with collection_id, so a read that names none
    -- walks the whole index for one month. A sale with no collection would be missed, so with one the read names none.
    v_ids := ARRAY(SELECT c.id FROM collections c);
    v_sales_pred := ' AND s.collection_id = ANY($4) ';
  END IF;

  v_sql := format($q$
    WITH w AS MATERIALIZED (
      SELECT s.price_usd,
             s.buyer_address::text  AS buyer_address,
             s.seller_address::text AS seller_address,
             CASE s.collection
               WHEN 'nba_top_shot'   THEN 'topshot'
               WHEN 'nfl_all_day'    THEN 'allday'
               WHEN 'laliga_golazos' THEN 'golazos'
               WHEN 'ufc_strike'     THEN 'ufc'
               ELSE s.collection
             END AS collection,
             s.marketplace::text AS marketplace
      FROM sales s
      WHERE s.sold_at >= $1 AND s.sold_at < $2 %1$s
      UNION ALL
      SELECT ps.sale_price_usd, ps.buyer_address, ps.seller_address,
             'pinnacle'::text, 'pinnacle'::text
      FROM pinnacle_sales ps
      WHERE ps.sold_at >= $3 AND ps.sold_at < $2 %2$s
    ),
    cur AS (
      SELECT jsonb_build_object(
        'total_sales', COUNT(*),
        'total_volume_usd', COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0),
        'unique_buyers', COUNT(DISTINCT buyer_address) FILTER (WHERE buyer_address IS NOT NULL),
        'unique_sellers', COUNT(DISTINCT seller_address) FILTER (WHERE seller_address IS NOT NULL),
        'avg_price_usd', COALESCE(ROUND(AVG(price_usd)::numeric, 2), 0),
        'median_price_usd', COALESCE(ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY price_usd)::numeric, 2), 0),
        'p90_price_usd', COALESCE(ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY price_usd)::numeric, 2), 0),
        'max_price_usd', COALESCE(ROUND(MAX(price_usd)::numeric, 2), 0)
      ) AS j FROM w
    ),
    col AS (
      SELECT jsonb_object_agg(collection, jsonb_build_object('count', n, 'volume_usd', vol)) AS j
      FROM (SELECT collection, COUNT(*) AS n, COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0) AS vol
            FROM w GROUP BY collection) c
    ),
    mkt AS (
      SELECT jsonb_object_agg(marketplace, jsonb_build_object('count', n, 'volume_usd', vol)) AS j
      FROM (SELECT COALESCE(marketplace, 'unknown') AS marketplace, COUNT(*) AS n,
                   COALESCE(ROUND(SUM(price_usd)::numeric, 2), 0) AS vol
            FROM w GROUP BY 1) m
    )
    SELECT cur.j, col.j, mkt.j FROM cur, col, mkt
  $q$, v_sales_pred, v_pin_pred);

  v_hi  := COALESCE(p_end_at, 'infinity'::timestamptz);
  v_plo := COALESCE(p_start_at, '-infinity'::timestamptz);
  v_lo  := GREATEST(v_plo, c_floor);

  IF v_ids IS NULL THEN
    EXECUTE v_sql INTO current_period, collection_breakdown, marketplace_breakdown
      USING v_lo, v_hi, v_plo;
  ELSE
    EXECUTE v_sql INTO current_period, collection_breakdown, marketplace_breakdown
      USING v_lo, v_hi, v_plo, v_ids;
  END IF;

  IF prior_start IS NOT NULL THEN
    IF v_ids IS NULL THEN
      EXECUTE v_sql INTO prior_raw, d1, d2
        USING GREATEST(prior_start, c_floor), prior_end, prior_start;
    ELSE
      EXECUTE v_sql INTO prior_raw, d1, d2
        USING GREATEST(prior_start, c_floor), prior_end, prior_start, v_ids;
    END IF;
    prior_period := jsonb_build_object(
      'total_sales',      prior_raw->'total_sales',
      'total_volume_usd', prior_raw->'total_volume_usd',
      'unique_buyers',    prior_raw->'unique_buyers',
      'unique_sellers',   prior_raw->'unique_sellers');
  END IF;

  RETURN current_period
    || jsonb_build_object('prior_period', COALESCE(prior_period, 'null'::jsonb))
    || jsonb_build_object('collection_breakdown', COALESCE(collection_breakdown, '{}'::jsonb))
    || jsonb_build_object('marketplace_breakdown', COALESCE(marketplace_breakdown, '{}'::jsonb));
END;
$function$;
-- <<< END verbatim <<<

INSERT INTO public.collections VALUES ('00000000-0000-0000-0000-0000000000a1', 'nba_top_shot'), ('00000000-0000-0000-0000-0000000000a2', 'nfl_all_day'),
  ('00000000-0000-0000-0000-0000000000a3', 'candy_mlb');
INSERT INTO public.sales VALUES
  (10, 'b1', 's1', 'nba_top_shot', 'topshot', '2026-06-10', '00000000-0000-0000-0000-0000000000a1'),
  (20, 'b2', 's1', 'nfl_all_day',  'allday',  '2026-06-11', '00000000-0000-0000-0000-0000000000a2'),
  (30, 'b1', 's2', 'candy_mlb',    NULL,      '2026-06-12', '00000000-0000-0000-0000-0000000000a3'),
  ( 7, 'b9', 's9', 'nba_top_shot', 'topshot', '2026-05-25', '00000000-0000-0000-0000-0000000000a1');  -- the earlier period
INSERT INTO public.pinnacle_sales VALUES (40, 'b3', 's3', '2026-06-13'), (5, 'b3', 's3', '2026-05-26');

DO $do$
DECLARE r jsonb;
BEGIN
  r := public.analytics_sales_summary('2026-06-01', '2026-06-30', NULL);
  PERFORM _assert_eq((r->>'total_sales') || ':' || (r->>'total_volume_usd') || ':' || (r->>'unique_buyers') || ':' || (r->>'unique_sellers'),
    '4:100.00:3:3', 'every collection and Pinnacle are counted (claim 1)');
  PERFORM _assert_eq((SELECT string_agg(k || ':' || (r->'collection_breakdown'->k->>'count'), ',' ORDER BY k) FROM jsonb_object_keys(r->'collection_breakdown') k),
    'allday:1,candy_mlb:1,pinnacle:1,topshot:1', 'split by collection under the short names (claim 1)');
  PERFORM _assert_eq((SELECT string_agg(k || ':' || (r->'marketplace_breakdown'->k->>'count'), ',' ORDER BY k) FROM jsonb_object_keys(r->'marketplace_breakdown') k),
    'allday:1,pinnacle:1,topshot:1,unknown:1', 'a sale with no marketplace is counted as unknown (claim 1)');
  PERFORM _assert_eq((r->'prior_period'->>'total_sales') || ':' || (r->'prior_period'->>'total_volume_usd'),
    '2:12.00', 'the earlier period is the window before the start (claim 2)');
  r := public.analytics_sales_summary('2026-06-01', '2026-06-30', ARRAY['topshot']);
  PERFORM _assert_eq((r->>'total_sales') || ':' || (r->>'total_volume_usd'), '1:10.00', 'one collection holds its own sales only (claim 3)');
  r := public.analytics_sales_summary('2026-06-01', '2026-06-30', ARRAY['pinnacle']);
  PERFORM _assert_eq((r->>'total_sales') || ':' || (r->>'total_volume_usd'), '1:40.00', 'Pinnacle alone reads no Flow sale (claim 3)');
  r := public.analytics_sales_summary('2026-06-01', '2026-06-30', ARRAY['no_such']);
  PERFORM _assert_eq(r->>'total_sales', '0', 'an unknown name is zero sales, never every sale (claim 4)');
  INSERT INTO public.sales VALUES (50, 'b5', 's5', 'nba_top_shot', 'topshot', '2026-06-14', NULL);
  r := public.analytics_sales_summary('2026-06-01', '2026-06-30', NULL);
  PERFORM _assert_eq((r->>'total_sales') || ':' || (r->>'total_volume_usd') || ':' || (r->'prior_period'->>'total_sales'),
    '5:150.00:2', 'a sale with no collection id is still counted (claim 5)');
END
$do$;

ROLLBACK;
