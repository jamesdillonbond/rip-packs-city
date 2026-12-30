-- DB invariant: the stored answers behind the slow Analytics reads (2026-12-28).
-- Claims the lane must keep:
--   1. A stored answer IS the original function's answer for the same period, plus the time it was read.
--   2. An answer past its age limit, or one read for another year, is never served as current.
--   3. A read that raises, is killed (57014) or answers in the wrong shape leaves the stored answer as it
--      was, is recorded with its error, ends the run with ok = false, and does not hold the lane: the next
--      run goes on to the other keys.
--   4. A closed year is refreshed every three days, the open windows daily, liquidity hourly; every answer is served
--      for at least one and a half times its refresh age, so it never lapses while its refresh is still in the queue.
--   5. The comparison is stored for the long periods only and never answers for a period of another length.
--   6. One collection's liquidity is its own row; without a young stored answer the read is live.
--   8. All five Sales panels are stored (2026-12-29), each with the arguments the dashboard sends; the answer furthest
--      past its own limit goes first, so a long first fill never holds the hourly one.
--   7. anon and authenticated can execute none of the functions and cannot read the table.
--
-- The DDL is VERBATIM from the committed migration; __tests__/db-invariants-drift-guard.test.ts fails on drift.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;

CREATE TABLE public.collections (id uuid PRIMARY KEY, slug text NOT NULL);
INSERT INTO public.collections VALUES
  ('00000000-0000-0000-0000-000000000001', 'nba_top_shot'),
  ('00000000-0000-0000-0000-000000000002', 'disney_pinnacle'),
  ('00000000-0000-0000-0000-000000000003', 'panini_blockchain');

-- Stand-ins for the three reads. A one-row switch makes them answer, answer badly, raise or stall.
CREATE TABLE public.sw_t (mode text NOT NULL, n integer NOT NULL);
INSERT INTO public.sw_t VALUES ('ok', 10);
CREATE FUNCTION public.analytics_sales_summary(p_start_at timestamptz, p_end_at timestamptz, p_collections text[])
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM public.sw_t;
  IF s.mode = 'raise' THEN RAISE EXCEPTION 'read failed on purpose'; END IF;
  IF s.mode = 'stall' THEN PERFORM pg_sleep(5); END IF;
  IF s.mode = 'shape' THEN RETURN '{}'::jsonb; END IF;
  IF s.mode = 'zero' THEN RETURN '{"total_sales": 0}'::jsonb; END IF;
  RETURN jsonb_build_object('total_sales', s.n, 'start', p_start_at, 'coll', p_collections);
END $$;
CREATE FUNCTION public.get_period_comparison(p_collection_id uuid, p_days integer)
RETURNS json LANGUAGE sql STABLE AS
  $$ SELECT json_build_object('current', json_build_object('sales', p_days), 'live', true) $$;
CREATE FUNCTION public.analytics_liquidity_distribution(p_collections text[])
RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT jsonb_build_object('as_of', now(), 'n', (SELECT n FROM public.sw_t),
       'rows', '[{"collection":"pinnacle","l5":1},{"collection":"topshot","l5":2}]'::jsonb) $$;

CREATE FUNCTION public.analytics_sales_timeseries(p_start_at timestamptz, p_end_at timestamptz, p_collections text[], p_bucket text)
RETURNS TABLE (bucket date, collection text, sale_count bigint) LANGUAGE sql STABLE AS
  $$ SELECT '2026-01-02'::date, 'b', 2::bigint WHERE p_bucket = 'auto' UNION ALL SELECT '2026-01-01', 'a', (SELECT n FROM public.sw_t) $$;
CREATE FUNCTION public.analytics_sales_leaderboard(p_role text, p_start_at timestamptz, p_end_at timestamptz, p_collections text[],
  p_limit integer, p_min_volume numeric, p_include_contracts boolean)
RETURNS TABLE (rank integer, addr text) LANGUAGE sql STABLE AS
  $$ SELECT 1, p_role || '/' || p_limit || '/' || p_min_volume || '/' || p_include_contracts || '/' || coalesce(p_collections[1], 'every') $$;
CREATE FUNCTION public.analytics_sales_top_moves(p_start_at timestamptz, p_end_at timestamptz, p_collections text[], p_limit integer)
RETURNS TABLE (rank integer, lim integer) LANGUAGE sql STABLE AS
  $$ SELECT 1, p_limit WHERE p_collections IS DISTINCT FROM ARRAY['pinnacle'] $$;

-- ── VERBATIM from the migration ───────────────────────────────────────────────
CREATE TABLE public.analytics_answer_store (
  kind            text        NOT NULL,
  key             text        NOT NULL,
  period_start    timestamptz,
  payload         jsonb,
  computed_at     timestamptz,
  compute_ms      integer,
  last_attempt_at timestamptz NOT NULL,
  last_error      text,
  PRIMARY KEY (kind, key)
);
COMMENT ON TABLE public.analytics_answer_store IS
  'Finished answers of the Analytics reads that are too slow to run while a visitor waits. Written only by refresh_analytics_answer_store() (pg_cron rpc-analytics-answer-store); read only through the *_stored() functions, each of which refuses an answer past its age limit. 2026-12-28.';
ALTER TABLE public.analytics_answer_store ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.analytics_answer_store FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.analytics_answer_window(p_window text)
RETURNS TABLE (start_at timestamptz, end_at timestamptz)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  -- Mirrors windowRange() in lib/analytics/window.ts for the windows longer than 90 days.
  SELECT NULL::timestamptz, now() WHERE p_window = 'all'
  UNION ALL
  SELECT date_trunc('year', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', now() WHERE p_window = 'ytd'
  UNION ALL
  SELECT make_timestamptz(y, 1, 1, 0, 0, 0, 'UTC'), make_timestamptz(y + 1, 1, 1, 0, 0, 0, 'UTC')
    FROM (SELECT substring(p_window FROM '^y(20[0-9]{2})$')::int AS y) n
   WHERE y IS NOT NULL
$fn$;

CREATE OR REPLACE FUNCTION public.analytics_answer_keys()
RETURNS TABLE (kind text, key text, period_start timestamptz, days integer, collection_id uuid, max_age interval)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  WITH c AS (
    SELECT c.id, c.slug,
           CASE c.slug
             WHEN 'nba_top_shot'    THEN 'topshot'
             WHEN 'nfl_all_day'     THEN 'allday'
             WHEN 'laliga_golazos'  THEN 'golazos'
             WHEN 'disney_pinnacle' THEN 'pinnacle'
             WHEN 'ufc_strike'      THEN 'ufc'
             ELSE c.slug
           END AS short
      FROM collections c
     WHERE c.slug <> 'panini_blockchain'   -- its sales are in panini_sales, which none of these reads touch
  ),
  d AS (
    SELECT 'ytd'::text AS p,
           ceil(extract(epoch FROM now() - w.start_at) / 86400)::int AS days
      FROM analytics_answer_window('ytd') w
    UNION ALL SELECT 'all', 365
  )
  SELECT s.kind, w.win || '|' || k.short, r.start_at, NULL::int, NULL::uuid,
         -- A year that has been over for three days no longer moves but for late arrivals.
         CASE WHEN r.end_at < now() - interval '3 days' THEN interval '3 days' ELSE interval '1 day' END
    FROM (VALUES ('sales_summary'), ('sales_timeseries'), ('sales_buyers'), ('sales_sellers'), ('sales_top_moves')) s(kind)
    CROSS JOIN (VALUES ('ytd'), ('y2026'), ('y2025'), ('all')) w(win)
    CROSS JOIN LATERAL analytics_answer_window(w.win) r
    CROSS JOIN (SELECT 'all'::text AS short UNION ALL SELECT c.short FROM c) k
  UNION ALL
  -- Under 120 days the live read answers in time and is used instead.
  SELECT 'period_comparison', c.short || '|' || d.p, NULL, d.days, c.id, interval '12 hours'
    FROM c CROSS JOIN d
   WHERE c.slug <> 'disney_pinnacle' AND d.days >= 120
  UNION ALL
  SELECT 'liquidity', 'all', NULL, NULL, NULL, interval '1 hour'
$fn$;

CREATE OR REPLACE FUNCTION public.refresh_analytics_answer_store(p_budget_seconds integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET work_mem = '64MB'
AS $fn$
DECLARE
  v_t0      timestamptz := clock_timestamp();
  v_k0      timestamptz;
  k         record;
  v_w       record;
  v_colls   text[];
  v         jsonb;
  v_ok      boolean;
  v_written integer := 0;
  v_done    text[] := '{}';
  v_err     text;
  v_due     integer;
BEGIN
  LOOP
    EXIT WHEN clock_timestamp() - v_t0 > make_interval(secs => p_budget_seconds);

    -- The answer furthest past ITS OWN age limit: an hourly one two hours old goes before a daily one 30 hours old.
    -- A key never filled counts as one and a half times its limit, so a long first fill moves on without holding the
    -- others past the age at which they stop being served (twice the limit or more).
    -- A key that failed waits an hour for its next try.
    SELECT q.* INTO k
      FROM analytics_answer_keys() q
      LEFT JOIN analytics_answer_store s ON s.kind = q.kind AND s.key = q.key
     WHERE (s.computed_at IS NULL OR s.computed_at < clock_timestamp() - q.max_age
            OR s.period_start IS DISTINCT FROM q.period_start)
       AND (s.last_error IS NULL OR s.last_attempt_at < clock_timestamp() - interval '1 hour')
     ORDER BY COALESCE(extract(epoch FROM clock_timestamp() - s.computed_at) / extract(epoch FROM q.max_age), 1.5) DESC,
              q.kind, q.key
     LIMIT 1;
    EXIT WHEN NOT FOUND;

    v_k0 := clock_timestamp();
    BEGIN
      IF k.kind LIKE 'sales\_%' THEN
        SELECT * INTO v_w FROM analytics_answer_window(split_part(k.key, '|', 1));
        v_colls := CASE WHEN split_part(k.key, '|', 2) = 'all' THEN NULL ELSE ARRAY[split_part(k.key, '|', 2)] END;
      END IF;
      IF k.kind = 'sales_summary' THEN
        v := analytics_sales_summary(v_w.start_at, v_w.end_at, v_colls);
        -- Every collection together always has sales in a year that has begun; a zero there is a bad read.
        v_ok := jsonb_typeof(v->'total_sales') = 'number'
                AND (split_part(k.key, '|', 2) <> 'all' OR k.period_start > now() - interval '3 days'
                     OR (v->>'total_sales')::bigint > 0);
      ELSIF k.kind LIKE 'sales\_%' THEN
        -- The arguments the Sales dashboard's own requests carry; the reader's caller stores nothing else.
        IF k.kind = 'sales_timeseries' THEN
          SELECT jsonb_agg(to_jsonb(t) ORDER BY t.bucket, t.collection) INTO v
            FROM analytics_sales_timeseries(v_w.start_at, v_w.end_at, v_colls, 'auto') t;
        ELSIF k.kind = 'sales_top_moves' THEN
          SELECT jsonb_agg(to_jsonb(t) ORDER BY t.rank) INTO v
            FROM analytics_sales_top_moves(v_w.start_at, v_w.end_at, v_colls, 20) t;
        ELSE
          SELECT jsonb_agg(to_jsonb(t) ORDER BY t.rank) INTO v
            FROM analytics_sales_leaderboard(CASE k.kind WHEN 'sales_buyers' THEN 'buyer' ELSE 'seller' END,
                                             v_w.start_at, v_w.end_at, v_colls, 25, 100, false) t;
        END IF;
        v := jsonb_build_object('rows', COALESCE(v, '[]'::jsonb));
        -- One quiet collection may have no rows; every collection together may not.
        v_ok := v_colls IS NOT NULL OR k.period_start > now() - interval '3 days' OR v->'rows' <> '[]'::jsonb;
      ELSIF k.kind = 'period_comparison' THEN
        v := get_period_comparison(k.collection_id, k.days)::jsonb || jsonb_build_object('days', k.days);
        v_ok := jsonb_typeof(v->'current'->'sales') = 'number';
      ELSE
        v := analytics_liquidity_distribution(NULL);
        v_ok := jsonb_typeof(v->'rows') = 'array' AND v->'rows' <> '[]'::jsonb;
      END IF;
      IF v_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'the read answered in a shape that is not an answer; the stored copy is left as it was';
      END IF;
      INSERT INTO analytics_answer_store AS s (kind, key, period_start, payload, computed_at, compute_ms, last_attempt_at, last_error)
      VALUES (k.kind, k.key, k.period_start, v, v_k0,
              (extract(epoch FROM clock_timestamp() - v_k0) * 1000)::integer, v_k0, NULL)
      ON CONFLICT ON CONSTRAINT analytics_answer_store_pkey DO UPDATE
        SET period_start = EXCLUDED.period_start, payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at,
            compute_ms = EXCLUDED.compute_ms, last_attempt_at = EXCLUDED.last_attempt_at, last_error = NULL;
      v_written := v_written + 1;
      v_done := v_done || (k.kind || ':' || k.key);
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014). The timer
      -- is not armed again after the catch, so the run records the failure and ends here.
      v_err := k.kind || ':' || k.key || ': ' || SQLERRM;
      INSERT INTO analytics_answer_store (kind, key, period_start, last_attempt_at, last_error)
      VALUES (k.kind, k.key, k.period_start, v_k0, SQLERRM)
      ON CONFLICT ON CONSTRAINT analytics_answer_store_pkey DO UPDATE
        SET last_attempt_at = EXCLUDED.last_attempt_at, last_error = EXCLUDED.last_error;
    END;
    EXIT WHEN v_err IS NOT NULL;
  END LOOP;

  IF v_err IS NULL THEN
    SELECT count(*) INTO v_due
      FROM analytics_answer_keys() q
      LEFT JOIN analytics_answer_store s ON s.kind = q.kind AND s.key = q.key
     WHERE s.computed_at IS NULL OR s.computed_at < clock_timestamp() - q.max_age;
  END IF;
  RETURN jsonb_build_object('ok', v_err IS NULL, 'written', v_written, 'keys', to_jsonb(v_done),
    'still_due', v_due, 'error', v_err,
    'elapsed_ms', (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer);
END
$fn$;

CREATE OR REPLACE FUNCTION public.analytics_sales_summary_stored(p_window text, p_collection text DEFAULT 'all')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  -- NULL when there is no stored answer young enough, or it was read for another year: the caller reads live.
  SELECT s.payload || jsonb_build_object('as_of', s.computed_at, 'source', 'stored')
    FROM analytics_answer_window(p_window) w
    JOIN analytics_answer_store s
      ON s.kind = 'sales_summary' AND s.key = p_window || '|' || p_collection
     AND s.period_start IS NOT DISTINCT FROM w.start_at
   WHERE s.payload IS NOT NULL
     AND s.computed_at >= now() - CASE WHEN w.end_at < now() - interval '3 days' THEN interval '8 days' ELSE interval '2 days' END
$fn$;

CREATE FUNCTION public.get_period_comparison_stored(p_collection_id uuid, p_days integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v jsonb;
BEGIN
  IF p_days >= 120 THEN
    -- A stored answer up to a day old covers a period one day shorter than the one asked for, never another period.
    SELECT (s.payload - 'days') || jsonb_build_object('as_of', s.computed_at) INTO v
      FROM analytics_answer_keys() q
      JOIN analytics_answer_store s ON s.kind = q.kind AND s.key = q.key
     WHERE q.kind = 'period_comparison' AND q.collection_id = p_collection_id
       AND s.payload IS NOT NULL
       AND s.computed_at >= now() - interval '24 hours'
       AND abs((s.payload->>'days')::int - p_days) <= 1
     ORDER BY abs((s.payload->>'days')::int - p_days), s.computed_at DESC
     LIMIT 1;
    IF FOUND THEN RETURN v; END IF;
  END IF;
  RETURN get_period_comparison(p_collection_id, p_days)::jsonb;
END
$fn$;

CREATE FUNCTION public.analytics_liquidity_distribution_stored(p_collections text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v jsonb;
BEGIN
  SELECT s.payload INTO v
    FROM analytics_answer_store s
   WHERE s.kind = 'liquidity' AND s.key = 'all'
     AND s.payload IS NOT NULL
     AND s.computed_at >= now() - interval '3 hours';
  IF NOT FOUND THEN
    RETURN analytics_liquidity_distribution(p_collections);
  END IF;
  IF p_collections IS NULL THEN
    RETURN v;
  END IF;
  -- The read is one row per collection and never mixes two, so one collection's answer is its row.
  RETURN jsonb_set(v, '{rows}', COALESCE(
    (SELECT jsonb_agg(r.j ORDER BY r.n) FROM jsonb_array_elements(v->'rows') WITH ORDINALITY r(j, n)
      WHERE r.j->>'collection' = ANY (p_collections)), '[]'::jsonb));
END
$fn$;

CREATE FUNCTION public.analytics_sales_answer_stored(p_kind text, p_window text, p_collection text DEFAULT 'all')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  -- NULL when there is no stored answer young enough, or it was read for another year: the caller reads live.
  SELECT s.payload || jsonb_build_object('as_of', s.computed_at, 'source', 'stored')
    FROM analytics_answer_window(p_window) w
    JOIN analytics_answer_store s
      ON s.kind = p_kind AND s.kind LIKE 'sales\_%' AND s.key = p_window || '|' || p_collection
     AND s.period_start IS NOT DISTINCT FROM w.start_at
   WHERE s.payload IS NOT NULL
     AND s.computed_at >= now() - CASE WHEN w.end_at < now() - interval '3 days' THEN interval '8 days' ELSE interval '2 days' END
$fn$;
REVOKE EXECUTE ON FUNCTION public.analytics_sales_answer_stored(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_sales_answer_stored(text, text, text) TO postgres, service_role;
REVOKE EXECUTE ON FUNCTION public.analytics_answer_window(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_answer_window(text) TO postgres;
REVOKE EXECUTE ON FUNCTION public.analytics_answer_keys() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_answer_keys() TO postgres;
REVOKE EXECUTE ON FUNCTION public.refresh_analytics_answer_store(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_analytics_answer_store(integer) TO postgres;
REVOKE EXECUTE ON FUNCTION public.analytics_sales_summary_stored(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_sales_summary_stored(text, text) TO postgres, service_role;
REVOKE EXECUTE ON FUNCTION public.get_period_comparison_stored(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_period_comparison_stored(uuid, integer) TO postgres, service_role;
REVOKE EXECUTE ON FUNCTION public.analytics_liquidity_distribution_stored(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_liquidity_distribution_stored(text[]) TO postgres, service_role;
-- ── end VERBATIM ──────────────────────────────────────────────────────────────

-- Nothing stored yet: the sales reader says so, the other two answer live.
SELECT _assert_eq((public.analytics_sales_summary_stored('all', 'all') IS NULL)::text, 'true', 'nothing stored: the sales reader answers NULL');
SELECT _assert_eq(public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 365)->>'live', 'true', 'nothing stored: the comparison is live');
SELECT _assert_eq((public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 365) ? 'as_of')::text, 'false', 'a live comparison carries no stored time');

-- What is kept: 4 windows by (all + the two collections that are not Panini); one comparison per long period
-- for the one collection whose sales are in `sales`; one liquidity answer.
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_answer_keys() WHERE kind = 'sales_summary'), '12', 'sales keys');
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_answer_keys() WHERE key LIKE '%panini%'), '0', 'no Panini key');
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_answer_keys() WHERE kind = 'period_comparison' AND days < 120), '0', 'no comparison key for a short period');
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_answer_keys() WHERE key = 'topshot|all'), '1', 'the 365-day comparison is kept');
SELECT _assert_eq((SELECT string_agg(DISTINCT max_age::text, ',') || count(*) FROM public.analytics_answer_keys() WHERE key = 'y2025|all'), '3 days5', 'a closed year is refreshed every three days, all five panels');
SELECT _assert_eq((SELECT string_agg(DISTINCT max_age::text, ',') || count(*) FROM public.analytics_answer_keys() WHERE key = 'all|all'), '1 day5', 'an open window daily, all five panels');

-- 1. One run stores every answer, and each is the original's.
SELECT _assert_eq((r->>'ok') || ' ' || (r->>'still_due'), 'true 0', 'the run fills the store') FROM (SELECT public.refresh_analytics_answer_store(30) r) x;
SELECT _assert_eq(((public.analytics_sales_summary_stored('y2025', 'topshot') - 'as_of' - 'source')
   = public.analytics_sales_summary('2025-01-01 00:00:00+00', '2026-01-01 00:00:00+00', ARRAY['topshot']))::text, 'true', 'a stored year is the original answer for that year and collection');
SELECT _assert_eq((public.analytics_sales_summary_stored('all', 'all')->'coll')::text, 'null', '"all" asks for every collection, not one named all');
SELECT _assert_eq((public.analytics_sales_summary_stored('all', 'all') ? 'as_of')::text, 'true', 'a stored answer says when it was read');
SELECT _assert_eq((public.analytics_sales_summary_stored('l30', 'all') IS NULL)::text, 'true', 'a short window is not stored');
SELECT _assert_eq((public.analytics_sales_summary_stored('all', 'nonsense') IS NULL)::text, 'true', 'an unknown collection is not stored');

-- 8. The four other panels: the dashboard's arguments, their order, and an empty board only for one quiet collection.
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_buyers', 'all', 'all')->'rows'->0->>'addr'), 'buyer/25/100/false/every', 'top buyers as the dashboard asks');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_sellers', 'y2025', 'topshot')->'rows'->0->>'addr'), 'seller/25/100/false/topshot', 'top sellers of one collection');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_top_moves', 'ytd', 'all')->'rows'->0->>'lim'), '20', 'the twenty biggest sales');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_top_moves', 'ytd', 'pinnacle')->'rows')::text, '[]', 'one quiet collection may have no rows');
SELECT _assert_eq((SELECT string_agg(r->>'collection', '') FROM jsonb_array_elements(public.analytics_sales_answer_stored('sales_timeseries', 'all')->'rows') r), 'ab', 'the series in date order');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_timeseries', 'all') ? 'as_of')::text, 'true', 'with the time it was read');
SELECT _assert_eq((public.analytics_sales_answer_stored('liquidity', 'all', 'all') IS NULL)::text, 'true', 'only sales kinds are handed out');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_buyers', 'l30') IS NULL)::text, 'true', 'a short window is not stored');

-- 5. The comparison.
SELECT _assert_eq((public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 365) ? 'as_of')::text, 'true', 'the long comparison is the stored one');
SELECT _assert_eq((public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 365) ? 'days')::text, 'false', 'the bookkeeping field is not handed on');
SELECT _assert_eq((public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 30) ? 'as_of')::text, 'false', 'a short comparison is live');
SELECT _assert_eq(public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 700)->'current'->>'sales', '700', 'a period of another length is live');
SELECT _assert_eq((public.get_period_comparison_stored('00000000-0000-0000-0000-000000000002', 365) ? 'as_of')::text, 'false', 'another collection never gets this one''s answer');

-- 6. Liquidity.
UPDATE public.sw_t SET n = 11;
SELECT _assert_eq((public.analytics_liquidity_distribution_stored(ARRAY['topshot'])->'rows')::text, '[{"l5": 2, "collection": "topshot"}]', 'one collection is its own row');
SELECT _assert_eq((public.analytics_liquidity_distribution_stored(ARRAY['ufc'])->'rows')::text, '[]', 'a collection with no row has none');
SELECT _assert_eq(public.analytics_liquidity_distribution_stored(NULL)->>'n', '10', 'the stored answer is served');
UPDATE public.analytics_answer_store SET computed_at = now() - interval '3 hours 1 minute' WHERE kind = 'liquidity';
SELECT _assert_eq(public.analytics_liquidity_distribution_stored(NULL)->>'n', '11', '2: past three hours the read is live');

-- 2. Age and year.
UPDATE public.analytics_answer_store SET computed_at = now() - interval '40 hours' WHERE key IN ('all|all', 'y2025|all', 'topshot|all');
SELECT _assert_eq((public.analytics_sales_summary_stored('all', 'all') IS NULL)::text, 'false', '4: an open window whose daily refresh is late is still served');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_buyers', 'all') IS NULL)::text, 'false', '4: every panel alike');
-- topshot|ytd ages too: from Dec 30 UTC the year to date is 364+ days, within the reader's one-day tolerance of 365.
UPDATE public.analytics_answer_store SET computed_at = now() - interval '49 hours' WHERE key IN ('all|all', 'y2025|all', 'topshot|all', 'topshot|ytd');
SELECT _assert_eq((public.analytics_sales_summary_stored('all', 'all') IS NULL)::text, 'true', 'an open window past two days is not served');
SELECT _assert_eq((public.analytics_sales_answer_stored('sales_buyers', 'all') IS NULL)::text, 'true', 'by any panel');
SELECT _assert_eq((public.analytics_sales_summary_stored('y2025', 'all') IS NULL)::text, 'false', 'a closed year of that age is');
SELECT _assert_eq((public.get_period_comparison_stored('00000000-0000-0000-0000-000000000001', 365)->'current'->>'sales'), '365', 'the comparison still answers for the asked period');
UPDATE public.analytics_answer_store SET period_start = period_start - interval '1 year' WHERE key = 'ytd|all';
SELECT _assert_eq((public.analytics_sales_summary_stored('ytd', 'all') IS NULL)::text, 'true', 'last year''s "this year" is not served in the new year');
SELECT _assert_eq((public.refresh_analytics_answer_store(30)->>'still_due'), '0', 'the overdue answers are refreshed');
SELECT _assert_eq(public.analytics_sales_summary_stored('ytd', 'all')->>'total_sales', '11', 'and "this year" is this year''s again');

-- 3. Failures.
UPDATE public.sw_t SET mode = 'raise', n = 12;
UPDATE public.analytics_answer_store SET computed_at = now() - interval '40 hours' WHERE kind = 'sales_summary' AND key = 'all|all';
UPDATE public.analytics_answer_store SET computed_at = now() - interval '25 hours' WHERE kind = 'sales_summary' AND key = 'ytd|all';
UPDATE public.analytics_answer_store SET computed_at = now() - interval '90 minutes' WHERE kind = 'liquidity';
SELECT _assert_eq((r->>'ok') || ' ' || (r->>'error'), 'false sales_summary:all|all: read failed on purpose', 'a read that raises fails the run and is named')
  FROM (SELECT public.refresh_analytics_answer_store(30) r) x;
SELECT _assert_eq(public.analytics_sales_summary_stored('all', 'all')->>'total_sales', '11', 'the stored answer is left as it was');
UPDATE public.sw_t SET mode = 'ok';
SELECT _assert_eq((r->>'ok') || ' ' || (r->>'written') || ' ' || (r->>'still_due'), 'true 2 1', 'the next run passes the failed key and refreshes the others')
  FROM (SELECT public.refresh_analytics_answer_store(30) r) x;
UPDATE public.analytics_answer_store SET last_attempt_at = now() - interval '61 minutes' WHERE kind = 'sales_summary' AND key = 'all|all';
SELECT _assert_eq(public.refresh_analytics_answer_store(30)->>'written', '1', 'an hour later the failed key is tried again');
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_answer_store WHERE last_error IS NOT NULL), '0', 'and its error is cleared');

UPDATE public.sw_t SET mode = 'shape';
UPDATE public.analytics_answer_store SET computed_at = now() - interval '25 hours' WHERE kind = 'sales_summary' AND key = 'all|all';
SELECT _assert_eq(public.refresh_analytics_answer_store(30)->>'ok', 'false', 'an answer without total_sales is not stored');
UPDATE public.sw_t SET mode = 'zero';
UPDATE public.analytics_answer_store SET last_attempt_at = now() - interval '61 minutes' WHERE kind = 'sales_summary' AND key = 'all|all';
SELECT _assert_eq(public.refresh_analytics_answer_store(30)->>'ok', 'false', 'nor is a market with no sales at all');
SELECT _assert_eq(public.analytics_sales_summary_stored('all', 'all')->>'total_sales', '12', 'the last real answer stands');

-- A statement-timeout kill (57014) is recorded the same way. The timer is its own statement.
UPDATE public.sw_t SET mode = 'stall';
UPDATE public.analytics_answer_store SET last_attempt_at = now() - interval '61 minutes' WHERE kind = 'sales_summary' AND key = 'all|all';
SET LOCAL statement_timeout = '400ms';
CREATE TEMP TABLE kill_t AS SELECT public.refresh_analytics_answer_store(30) r;
SET LOCAL statement_timeout = 0;
SELECT _assert_eq((r->>'ok') || ' ' || (r->>'written'), 'false 0', 'a killed read is recorded, not lost') FROM kill_t;
SELECT _assert_eq((SELECT (last_error LIKE '%statement timeout%')::text FROM public.analytics_answer_store WHERE kind = 'sales_summary' AND key = 'all|all'), 'true', 'with its error');

-- 8. Order: an hourly answer two hours old goes before a panel never filled; a panel never filled before one a day old.
UPDATE public.sw_t SET mode = 'ok';
UPDATE public.analytics_answer_store SET computed_at = now(), last_error = NULL;
DELETE FROM public.analytics_answer_store WHERE kind = 'sales_sellers' AND key = 'all|all';
UPDATE public.analytics_answer_store SET computed_at = now() - interval '2 hours' WHERE kind = 'liquidity';
UPDATE public.analytics_answer_store SET computed_at = now() - interval '25 hours' WHERE kind = 'sales_buyers' AND key = 'all|all';
SELECT _assert_eq((public.refresh_analytics_answer_store(30)->'keys')::text, '["liquidity:all", "sales_sellers:all|all", "sales_buyers:all|all"]', 'furthest past its own limit first');

-- 7. Grants.
SELECT _assert_eq((SELECT bool_or(has_function_privilege(r, p.oid, 'EXECUTE'))::text
  FROM pg_proc p CROSS JOIN (VALUES ('anon'), ('authenticated')) v(r)
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('analytics_answer_window', 'analytics_answer_keys', 'refresh_analytics_answer_store',
                     'analytics_sales_summary_stored', 'analytics_sales_answer_stored', 'get_period_comparison_stored', 'analytics_liquidity_distribution_stored')),
  'false', 'anon and authenticated execute none of them');
SELECT _assert_eq((has_table_privilege('anon', 'public.analytics_answer_store', 'SELECT') OR has_table_privilege('authenticated', 'public.analytics_answer_store', 'SELECT'))::text, 'false', 'nor read the table');
SELECT _assert_eq(has_function_privilege('service_role', 'public.analytics_sales_summary_stored(text,text)', 'EXECUTE')::text, 'true', 'the route can');

ROLLBACK;
