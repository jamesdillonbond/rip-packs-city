-- 2026-12-28: the slow Analytics reads get STORED ANSWERS, refreshed by pg_cron, so no visitor waits for them.
--
-- WHAT WAS MEASURED (all times PT)
--   /api/analytics/sales/summary, every collection: YTD, 2026 and All time ran 30 s and failed, 3 of 3 (12-24,
--   4:26 AM). analytics_sales_summary averages 72,303 blocks and 7.8 s a call; one quarter and the quarter
--   before it is 223,926 blocks and 9.3 s (12-28, 9:16 PM), and "All time" alone 469,212 blocks and 55.6 s (9:18 PM).
--   /api/market-analytics, "this year": get_period_comparison died at 30 s for Top Shot and All Day (12-24, 3:23 AM).
--   analytics_liquidity_distribution: 15,583 calls since 08-11, 29,534 blocks and 2.2 s a call, still timing
--   out after deploys (2 on Top Shot, 1 on Candy in the 24 h to 9:10 PM 12-28).
--
-- WHY STORED ANSWERS AND NOT A DAILY ROLLUP: distinct buyers and sellers, distinct editions, the median and
--   the 90th percentile cannot be added up across days, and a wrong rollup changes published numbers without
--   failing anything. Here each stored answer IS the original function's answer, with the time it was read.
--
-- WHAT THIS ADDS (new objects only; the three original functions are not touched)
--   analytics_answer_store               one row per answer: payload, when it was read, last failure.
--   analytics_answer_window(text)        ytd | y20NN | all -> start and end, as windowRange() in window.ts.
--   analytics_answer_keys()              what is kept and how old it may get: sales summary, 4 windows by every
--                                        collection and each one (12 h; 3 days for a closed year); the period
--                                        comparison for "this year" and "all" (12 h); liquidity (1 h).
--   refresh_analytics_answer_store(int)  refreshes the most overdue answers, starting none after 10 s.
--   *_stored()                           what the routes read. Past its age limit a stored answer is not used:
--                                        the sales reader returns NULL and the route reads live; the other two
--                                        read live themselves.
--   rpc-analytics-answer-store           pg_cron every 10 minutes; at most one heavy read a tick.
--   pipeline_cadence_watchlist row       a refresher that stops is reported.
--
-- anon-exec: all six new functions are revoked FROM PUBLIC, anon, authenticated below, one statement each.
--
-- Revert (revert the route commit FIRST if it has shipped):
--   SELECT cron.unschedule('rpc-analytics-answer-store');
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'analytics-answer-store';
--   DROP FUNCTION public.analytics_liquidity_distribution_stored(text[]);
--   DROP FUNCTION public.get_period_comparison_stored(uuid, integer);
--   DROP FUNCTION public.analytics_sales_summary_stored(text, text);
--   DROP FUNCTION public.refresh_analytics_answer_store(integer);
--   DROP FUNCTION public.analytics_answer_keys();
--   DROP FUNCTION public.analytics_answer_window(text);
--   DROP TABLE public.analytics_answer_store;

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

CREATE FUNCTION public.analytics_answer_window(p_window text)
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
    FROM (SELECT substr(p_window, 2)::int AS y WHERE p_window ~ '^y20[0-9]{2}$') n
$fn$;

CREATE FUNCTION public.analytics_answer_keys()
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
  SELECT 'sales_summary'::text, w.win || '|' || k.short, r.start_at, NULL::int, NULL::uuid,
         -- A year that has been over for three days no longer moves but for late arrivals.
         CASE WHEN r.end_at < now() - interval '3 days' THEN interval '3 days' ELSE interval '12 hours' END
    FROM (VALUES ('ytd'), ('y2026'), ('y2025'), ('all')) w(win)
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

CREATE FUNCTION public.refresh_analytics_answer_store(p_budget_seconds integer DEFAULT 10)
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
  v         jsonb;
  v_ok      boolean;
  v_written integer := 0;
  v_done    text[] := '{}';
  v_err     text;
  v_due     integer;
BEGIN
  LOOP
    EXIT WHEN clock_timestamp() - v_t0 > make_interval(secs => p_budget_seconds);

    -- The answer that has been out of date longest; a key that failed waits an hour for its next try.
    SELECT q.* INTO k
      FROM analytics_answer_keys() q
      LEFT JOIN analytics_answer_store s ON s.kind = q.kind AND s.key = q.key
     WHERE (s.computed_at IS NULL OR s.computed_at < clock_timestamp() - q.max_age
            OR s.period_start IS DISTINCT FROM q.period_start)
       AND (s.last_error IS NULL OR s.last_attempt_at < clock_timestamp() - interval '1 hour')
     ORDER BY s.computed_at + q.max_age ASC NULLS FIRST, q.kind, q.key
     LIMIT 1;
    EXIT WHEN NOT FOUND;

    v_k0 := clock_timestamp();
    BEGIN
      IF k.kind = 'sales_summary' THEN
        SELECT analytics_sales_summary(w.start_at, w.end_at,
                 CASE WHEN split_part(k.key, '|', 2) = 'all' THEN NULL ELSE ARRAY[split_part(k.key, '|', 2)] END)
          INTO v FROM analytics_answer_window(split_part(k.key, '|', 1)) w;
        -- Every collection together always has sales in a year that has begun; a zero there is a bad read.
        v_ok := jsonb_typeof(v->'total_sales') = 'number'
                AND (split_part(k.key, '|', 2) <> 'all' OR k.period_start > now() - interval '3 days'
                     OR (v->>'total_sales')::bigint > 0);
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

CREATE FUNCTION public.analytics_sales_summary_stored(p_window text, p_collection text DEFAULT 'all')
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
     AND s.computed_at >= now() - CASE WHEN w.end_at < now() - interval '3 days' THEN interval '8 days' ELSE interval '24 hours' END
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

SELECT cron.schedule('rpc-analytics-answer-store', '9-59/10 * * * *',
  $c$SELECT public.log_pipeline_run('analytics-answer-store', now(), (x.r->>'written')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_analytics_answer_store() AS r) x$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'analytics-answer-store', 45, 'info',
       'pg_cron rpc-analytics-answer-store (every 10 minutes) since 2026-12-28. Stores the slow Analytics answers (long sales windows, yearly comparison, liquidity). If it stops, the routes fall back to the live reads, which time out for the long windows, so this row is the only report of it.',
       true, 120
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = 'analytics-answer-store');
