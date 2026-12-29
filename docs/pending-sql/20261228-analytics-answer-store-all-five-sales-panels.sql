-- PENDING, NOT APPLIED. The tool asked for a confirmation at 9:26 PM PT 12-28 and nobody was there to answer. It
-- needs one yes from Trevor. It drops nothing: the draft that was asked about dropped analytics_sales_summary_stored,
-- which the live Sales page has read since 9:49 PM, so that DROP is out. When applied: move this file to
-- supabase/migrations/ under the version production records and re-point the pins of the two replaced functions.

-- READ THIS BEFORE APPLYING (added 12-28, 11:19 PM PT). Filling the store costs disk reads. With only the summaries in
-- it, the first two hours held 5 of the night's 6 statement timeouts (this job's own reads, and the job it shared a
-- minute with), so the schedule was cut to every 20 minutes at 11:18 PM. This file adds four more reads for every
-- window and collection: expect the first fill to take about two days at that pace. Do not speed the job up for it.

-- THE ORDER OF WORK CHANGED (added 12-29, 2:25 AM PT). The live function always takes never-filled keys first. During
-- tonight's first fill that held the hourly liquidity answer from 9:29 PM to past 2 AM; it stops being served at three
-- hours, so at 1:39 AM a visitor's panel read live and timed out (it showed the 9:29 PM answer). This file's fill is
-- days long and would have done the same for days. The refresher below orders by how far past its own limit an answer is.

-- 2026-12-28: the stored Analytics answers cover ALL FIVE Sales panels, not only the summary.
--
-- WHY: /analytics/sales asks for five things at once and waits for all of them. Read one at a time on production
-- at 9:22 PM PT 12-28, every collection, "All time": volume series 16.4 s, top buyers 503 after 30.6 s, top
-- sellers 22.1 s, biggest sales 16.9 s. A stored summary alone would have left the page waiting on, or missing,
-- the other four.
--
-- WHAT CHANGES (all objects are from 20261229052007, applied minutes earlier)
--   analytics_answer_keys()               adds sales_timeseries, sales_buyers, sales_sellers and sales_top_moves for
--                                         the same windows and collections; open windows are refreshed once a day.
--   refresh_analytics_answer_store()      reads those four with the arguments the dashboard's requests carry.
--   analytics_sales_answer_stored(kind, window, collection)
--                                         new, for all five kinds. analytics_sales_summary_stored(window, collection)
--                                         stays: lib/analytics/sales-summary.ts calls it. Answers an open window for up to 2 days, a closed year up to 8.
--
-- anon-exec: unchanged (analytics_answer_keys) — CREATE OR REPLACE of an existing fn; revoked in 20261229052007.
-- anon-exec: unchanged (refresh_analytics_answer_store) — CREATE OR REPLACE of an existing fn; revoked in 20261229052007.
-- anon-exec: revoked (analytics_sales_answer_stored) — new; REVOKE FROM PUBLIC, anon, authenticated below.
--
-- Revert: re-run the analytics_answer_keys, refresh_analytics_answer_store and analytics_answer_window
--   blocks of 20261229052007 (as CREATE OR REPLACE, with its grants), then
--   DROP FUNCTION public.analytics_sales_answer_stored(text, text, text);
--   DELETE FROM public.analytics_answer_store WHERE kind LIKE 'sales\_%' AND kind <> 'sales_summary';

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


-- ── The window helper no longer depends on the order Postgres evaluates it in ─────────────────────────────
-- substr(p_window, 2)::int was guarded only by a WHERE. Postgres 18 folds it while planning, so 'ytd' failed with
-- `invalid input syntax for type integer: "td"` in CI (Postgres 18) and would fail in production on an upgrade
-- (17.6 today, not affected). Same answers on every window. When applied, delete the `SET plan_cache_mode` line in
-- supabase/tests/analytics_answer_store.sql and re-pin.
-- anon-exec: unchanged (analytics_answer_window) — CREATE OR REPLACE of an existing function; execute stays revoked from anon and authenticated.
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
