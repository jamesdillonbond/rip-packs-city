-- DB invariant: public.populate_price_snapshots_hourly — the hourly price-history writer keeps working across a
-- partition boundary (2026-12-23: it named one year's partitions for its reads and its write, so from the
-- first hour of the next year it would have found no sales, written no bucket and reported nothing missing).
-- Claims:
--
--   1. A sale on EITHER side of a partition boundary inside the 48-hour window gets its hourly bucket, and
--      the bucket is stored in the partition that covers its hour (the write goes through the parent).
--   2. The bucket carries open / high / low / close / average / volume / count / distinct buyers of its hour.
--   3. A sale with no price or no edition gets no bucket; a sale older than the window gets none.
--   4. `missing_before` counts the hours that had sales and no bucket, on both sides of the boundary;
--      `missing_after` is 0 once they are written.
--   5. A second run writes nothing and reports nothing missing (no duplicate bucket through the parent).
--   6. The function's code names no year's partition (comments aside).
--
-- The fixture's two partitions split at 24 hours before the current hour, so the window straddles a
-- boundary on every run whatever the date.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261224035138_audit_20261223_four_functions_read_the_parent_table_not_the_2026_partition.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.sales (
  edition_id uuid, collection_id uuid, sold_at timestamptz NOT NULL, price_usd numeric, buyer_address text
) PARTITION BY RANGE (sold_at);
CREATE TABLE public.price_snapshots (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL, collection_id uuid NOT NULL, bucket timestamptz NOT NULL,
  bucket_size varchar DEFAULT '1h',
  open_price numeric, high_price numeric, low_price numeric, close_price numeric, avg_price numeric,
  volume_usd numeric, sale_count bigint, unique_buyers bigint,
  UNIQUE (edition_id, bucket, bucket_size)
) PARTITION BY RANGE (bucket);

DO $fixture$
DECLARE v_split timestamptz := date_trunc('hour', now()) - interval '24 hours';
BEGIN
  EXECUTE format('CREATE TABLE public.sales_older PARTITION OF public.sales FOR VALUES FROM (MINVALUE) TO (%L)', v_split);
  EXECUTE format('CREATE TABLE public.sales_newer PARTITION OF public.sales FOR VALUES FROM (%L) TO (MAXVALUE)', v_split);
  EXECUTE format('CREATE TABLE public.price_snapshots_older PARTITION OF public.price_snapshots FOR VALUES FROM (MINVALUE) TO (%L)', v_split);
  EXECUTE format('CREATE TABLE public.price_snapshots_newer PARTITION OF public.price_snapshots FOR VALUES FROM (%L) TO (MAXVALUE)', v_split);
END
$fixture$;

CREATE OR REPLACE FUNCTION public.populate_price_snapshots_hourly()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  c_window_hours constant integer := 48;
  v_prior_bucket   timestamptz := date_trunc('hour', now() - interval '1 hour');
  v_from           timestamptz := date_trunc('hour', now() - interval '1 hour') - make_interval(hours => 47);
  v_bucket         timestamptz;
  v_n              integer := 0;
  v_prior_n        integer := 0;
  v_total          integer := 0;
  v_filled         integer := 0;
  v_scanned        integer := 0;
  v_repaired       integer := 0;
  v_missing        timestamptz[];
BEGIN
  -- Hours in the window that HAVE qualifying sales and NO 1h bucket yet. One walk of the
  -- snapshot partition (bucket range on its pkey) plus 48 cheap EXISTS probes on the partial
  -- index. Measured: 0 of 168 recent hours had zero sales, so this set is exactly the loss.
  --
  -- 2026-12-23: every read and the write below name the PARENT table, never one year's
  -- partition. Named by year, the function would have found no sales from the first hour
  -- of the next year, written no bucket and reported nothing missing.
  -- The two window bounds on each probe change no row (h.h is always inside the window);
  -- they let the planner drop every partition outside the 48 hours before it reads.
  SELECT COALESCE(array_agg(h.h ORDER BY h.h), ARRAY[]::timestamptz[])
    INTO v_missing
    FROM generate_series(v_from, v_prior_bucket, interval '1 hour') AS h(h)
   WHERE NOT EXISTS (SELECT 1 FROM price_snapshots p
                      WHERE p.bucket = h.h AND p.bucket_size = '1h'
                        AND p.bucket >= v_from AND p.bucket <= v_prior_bucket)
     AND EXISTS (SELECT 1 FROM sales s
                  WHERE s.sold_at >= h.h AND s.sold_at < h.h + interval '1 hour'
                    AND s.sold_at >= v_from AND s.sold_at < v_prior_bucket + interval '1 hour'
                    AND s.price_usd > 0 AND s.edition_id IS NOT NULL);

  FOR v_bucket IN SELECT * FROM generate_series(v_from, v_prior_bucket, interval '1 hour') LOOP
    INSERT INTO price_snapshots (
      edition_id, collection_id, bucket, bucket_size,
      open_price, high_price, low_price, close_price, avg_price,
      volume_usd, sale_count, unique_buyers
    )
    SELECT
      s.edition_id, s.collection_id, v_bucket AS bucket, '1h' AS bucket_size,
      (array_agg(s.price_usd ORDER BY s.sold_at ASC))[1]  AS open_price,
      max(s.price_usd)                                     AS high_price,
      min(s.price_usd)                                     AS low_price,
      (array_agg(s.price_usd ORDER BY s.sold_at DESC))[1] AS close_price,
      ROUND(avg(s.price_usd), 2)                           AS avg_price,
      ROUND(sum(s.price_usd), 2)                           AS volume_usd,
      count(*)                                             AS sale_count,
      count(DISTINCT s.buyer_address)                      AS unique_buyers
    FROM sales s
    WHERE s.sold_at >= v_bucket AND s.sold_at < v_bucket + interval '1 hour'
      -- Plan-shaping predicate: rides each partition's fmv_recalc_window index. Proven output-neutral
      -- over the population (see header) -- do not remove it to "simplify".
      AND s.price_usd > 0 AND s.edition_id IS NOT NULL
    GROUP BY s.edition_id, s.collection_id
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    v_scanned := v_scanned + 1;
    v_total   := v_total + v_n;
    IF v_n > 0 THEN
      v_filled := v_filled + 1;
      IF v_bucket = ANY (v_missing) THEN v_repaired := v_repaired + 1; END IF;
    END IF;
    IF v_bucket = v_prior_bucket THEN v_prior_n := v_n; END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'status',               'ok',
    'bucket',               v_prior_bucket,
    'editions_snapshotted', v_total,
    'prior_bucket_rows',    v_prior_n,
    'window_hours',         c_window_hours,
    'buckets_scanned',      v_scanned,
    'buckets_filled',       v_filled,
    'missing_before',       COALESCE(array_length(v_missing, 1), 0),
    'missing_after',        COALESCE(array_length(v_missing, 1), 0) - v_repaired,
    'computed_at',          now()
  );
END;
$function$;

\set ts '''95f28a17-224a-4025-96ad-adf8a4c63bfd'''
\set ea '''a0000000-0000-4000-8000-00000000000a'''
\set eb '''a0000000-0000-4000-8000-00000000000b'''

-- "newer" hour: 2 hours before the current hour (after the split). "older" hour: 30 hours before (before it).
INSERT INTO public.sales (edition_id, collection_id, sold_at, price_usd, buyer_address) VALUES
  -- edition A, newer hour: four priced sales, two distinct buyers; open 10, high 30, low 5, close 20
  (:ea, :ts, date_trunc('hour', now()) - interval '2 hours' + interval '5 minutes',  10, '0xb1'),
  (:ea, :ts, date_trunc('hour', now()) - interval '2 hours' + interval '15 minutes', 30, '0xb2'),
  (:ea, :ts, date_trunc('hour', now()) - interval '2 hours' + interval '25 minutes',  5, '0xb1'),
  (:ea, :ts, date_trunc('hour', now()) - interval '2 hours' + interval '35 minutes', 20, '0xb2'),
  -- same hour: no price, and no edition -> neither makes a bucket (claim 3)
  (:eb, :ts, date_trunc('hour', now()) - interval '2 hours' + interval '40 minutes',  0, '0xb3'),
  (NULL, :ts, date_trunc('hour', now()) - interval '2 hours' + interval '45 minutes', 9, '0xb3'),
  -- edition B, older hour (the other side of the partition boundary)
  (:eb, :ts, date_trunc('hour', now()) - interval '30 hours' + interval '10 minutes', 7, '0xb4'),
  -- edition B, 60 hours back: outside the 48-hour window (claim 3)
  (:eb, :ts, date_trunc('hour', now()) - interval '60 hours' + interval '10 minutes', 8, '0xb4');

-- The fixture really does straddle the boundary: priced sales stored on each side.
SELECT _assert_eq((SELECT count(*)::text FROM public.sales_newer WHERE price_usd > 0 AND edition_id IS NOT NULL), '4', 'fixture: four priced sales in the newer partition');
SELECT _assert_eq((SELECT count(*)::text FROM public.sales_older WHERE price_usd > 0 AND edition_id IS NOT NULL), '2', 'fixture: two priced sales in the older partition');

CREATE TEMP TABLE _run1 AS SELECT public.populate_price_snapshots_hourly() AS r;

-- claim 4: both hours were missing before, none after
SELECT _assert_eq((SELECT r->>'missing_before' FROM _run1), '2', 'missing_before counts the hour on each side of the boundary');
SELECT _assert_eq((SELECT r->>'missing_after'  FROM _run1), '0', 'missing_after is 0 once both are written');
SELECT _assert_eq((SELECT r->>'editions_snapshotted' FROM _run1), '2', 'two buckets written');
SELECT _assert_eq((SELECT r->>'buckets_filled' FROM _run1), '2', 'two hours filled');

-- claim 1: each bucket is stored in the partition that covers its hour
SELECT _assert_eq((SELECT count(*)::text FROM public.price_snapshots), '2', 'exactly two buckets exist');
SELECT _assert_eq(
  (SELECT tableoid::regclass::text FROM public.price_snapshots WHERE edition_id = :ea::uuid),
  'price_snapshots_newer', 'the newer hour''s bucket is stored in the newer partition');
SELECT _assert_eq(
  (SELECT tableoid::regclass::text FROM public.price_snapshots WHERE edition_id = :eb::uuid),
  'price_snapshots_older', 'the older hour''s bucket is stored in the older partition');
SELECT _assert_eq(
  (SELECT bucket::text FROM public.price_snapshots WHERE edition_id = :ea::uuid),
  (date_trunc('hour', now()) - interval '2 hours')::text, 'the bucket is the start of the sale''s hour');

-- claim 2: the bucket's figures
SELECT _assert_eq(
  (SELECT concat_ws('|', open_price, high_price, low_price, close_price, avg_price, volume_usd, sale_count, unique_buyers, bucket_size)
     FROM public.price_snapshots WHERE edition_id = :ea::uuid),
  '10|30|5|20|16.25|65.00|4|2|1h', 'open|high|low|close|avg|volume|count|buyers|size of the newer hour');

-- claim 3: the unpriced sale, the edition-less sale and the 60-hour-old sale made no bucket
SELECT _assert_eq((SELECT count(*)::text FROM public.price_snapshots WHERE edition_id = :eb::uuid), '1', 'edition B has only its in-window bucket');

-- claim 5: a second run writes nothing and finds nothing missing
CREATE TEMP TABLE _run2 AS SELECT public.populate_price_snapshots_hourly() AS r;
SELECT _assert_eq((SELECT r->>'editions_snapshotted' FROM _run2), '0', 'a second run writes no bucket');
SELECT _assert_eq((SELECT r->>'missing_before' FROM _run2), '0', 'a second run finds nothing missing');
SELECT _assert_eq((SELECT count(*)::text FROM public.price_snapshots), '2', 'still exactly two buckets');

-- claim 6: no year's partition named in the code (line comments stripped first)
SELECT _assert(
  (SELECT regexp_replace(prosrc, '--[^\n]*', '', 'g') !~ '_20[0-9][0-9]' FROM pg_proc
    WHERE proname = 'populate_price_snapshots_hourly' AND pronamespace = 'public'::regnamespace),
  'the function names no year partition');

\echo ✓ populate_price_snapshots_hourly: buckets land on both sides of a partition boundary

ROLLBACK;
