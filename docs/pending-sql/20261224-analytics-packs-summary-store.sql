-- 2026-12-24: the Analytics pack summary gets a STORED COPY, refreshed every 15 minutes by pg_cron,
-- so a visitor's request never starts the 54,000-block walk and five servers never start it at once.
--
-- WHAT WAS MEASURED (2026-12-24, all times PT)
--   analytics_packs_summary(text[]) since the 08-11 stats reset: 14,111 calls, mean 4.1 s, max 30.0 s,
--   53,999 blocks a call of which 3,001 come from disk (pg_stat_statements, read 9:03 PM).
--   The route keeps one answer for ten minutes (lib/analytics/packs-summary.ts, pushed 1:04 PM), and
--   one server instance runs one read at a time (lib/analytics/kept-read.ts). That is per INSTANCE.
--   After a deploy the five collection Analytics pages are each answered by a different instance, a
--   few seconds apart, each finds the kept answer past its ten minutes and each starts its own walk.
--   Vercel runtime logs, 12:02 PM to 9:02 PM: ten bursts of two to five overlapping walks; 22 walks
--   were killed at the 30 s statement timeout, and the overlapping ones that finished took 9 to 30 s
--   (at 2:57 PM four walks that started up to 16 s apart all finished within 20 ms of each other:
--   they were waiting on the same pages). A walk with nothing beside it, in the same hours: 7.0, 11.9
--   and 12.1 s. No visitor was shown an error by this (the kept answer was served each time); the cost
--   is database work, at the moment after a deploy when the database has least to spare.
--
-- WHO ASKS (read 9:14 PM): the post-deploy browser check, E2E DOM Smoke, opens the five collection
--   Analytics pages after every production deploy; the six newest bursts each sit inside one of its
--   runs. A collector opening the page more than ten minutes after the last one starts the same walk.
--
-- WHAT THIS ADDS (new objects only; analytics_packs_summary and its pin are not touched)
--   analytics_packs_summary_store            one row: the walk's answer and when it was read.
--   refresh_analytics_packs_summary_store()  runs the walk once and stores the answer. A failed, killed
--                                            or empty walk leaves the stored row as it was and says so.
--   analytics_packs_summary_stored()         what the route reads: the stored row when it is at most 30
--                                            minutes old (one block), otherwise the walk, as today.
--                                            The answer says which it was (`source`).
--   rpc-analytics-packs-summary-store        pg_cron, minutes 10,25,40,55 (the quietest four a quarter
--                                            hour apart: 22 starts a minute on average, 403 active jobs,
--                                            read 9:05 PM). 96 walks a day, never two at once.
--   pipeline_cadence_watchlist row           so a refresher that stops is reported, not hidden by the
--                                            reader's fall back to the walk.
--
-- NOT SEEDED HERE ON PURPOSE: a walk inside this migration would be a heavy read inside the apply.
-- Until the first tick (at most 15 minutes) the reader answers by the walk, which is today's behaviour.
--
-- anon-exec: both new functions are revoked FROM PUBLIC, anon, authenticated below (one statement each).
-- The route reads through the service role; the refresher is called by pg_cron as postgres.
--
-- Revert:
--   SELECT cron.unschedule('rpc-analytics-packs-summary-store');
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'analytics-packs-summary-store';
--   DROP FUNCTION public.analytics_packs_summary_stored();
--   DROP FUNCTION public.refresh_analytics_packs_summary_store();
--   DROP TABLE public.analytics_packs_summary_store;
--   (revert the route commit FIRST if it has shipped: the route calls analytics_packs_summary_stored.)

CREATE TABLE public.analytics_packs_summary_store (
  id          boolean     PRIMARY KEY DEFAULT true CHECK (id),
  payload     jsonb       NOT NULL,
  computed_at timestamptz NOT NULL,
  compute_ms  integer     NOT NULL
);
COMMENT ON TABLE public.analytics_packs_summary_store IS
  'One row: the newest answer of analytics_packs_summary(NULL) and when it was read. Written only by refresh_analytics_packs_summary_store() (pg_cron rpc-analytics-packs-summary-store); read only through analytics_packs_summary_stored(). 2026-12-24.';
ALTER TABLE public.analytics_packs_summary_store ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.analytics_packs_summary_store FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.refresh_analytics_packs_summary_store()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_t0   timestamptz := clock_timestamp();
  v      jsonb;
  v_keys integer;
  v_ms   integer;
BEGIN
  v := public.analytics_packs_summary(NULL);

  -- Only a real answer is stored. An answer of the wrong shape, or one that names no collection,
  -- would be served for the next 30 minutes as the state of every pack market.
  IF v IS NULL OR jsonb_typeof(v->'collections') IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok', false, 'written', 0,
      'error', 'analytics_packs_summary answered without a collections object; the stored copy is left as it was');
  END IF;
  SELECT count(*) INTO v_keys FROM jsonb_object_keys(v->'collections');
  IF v_keys = 0 THEN
    RETURN jsonb_build_object('ok', false, 'written', 0,
      'error', 'analytics_packs_summary named no collection; the stored copy is left as it was');
  END IF;

  v_ms := (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer;
  -- computed_at is now(): the moment the walk STARTED, the same instant the answer carries as `as_of`.
  INSERT INTO public.analytics_packs_summary_store (id, payload, computed_at, compute_ms)
  VALUES (true, v, now(), v_ms)
  ON CONFLICT (id) DO UPDATE
    SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at, compute_ms = EXCLUDED.compute_ms;

  RETURN jsonb_build_object('ok', true, 'written', 1, 'collections', v_keys, 'compute_ms', v_ms);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014), and a
  -- killed walk is the failure this lane is most likely to meet. Nothing follows but the RETURN.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.refresh_analytics_packs_summary_store() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_analytics_packs_summary_store() TO postgres;

CREATE FUNCTION public.analytics_packs_summary_stored()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_payload jsonb;
BEGIN
  SELECT s.payload INTO v_payload
    FROM public.analytics_packs_summary_store s
   WHERE s.id
     AND s.computed_at >= now() - interval '30 minutes';
  IF FOUND THEN
    RETURN v_payload || jsonb_build_object('source', 'stored');
  END IF;
  -- No stored answer young enough (the refresher has not run yet, or has missed two ticks):
  -- answer by the walk, as before, and say so. An old stored answer is never served.
  RETURN public.analytics_packs_summary(NULL) || jsonb_build_object('source', 'walk');
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.analytics_packs_summary_stored() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_packs_summary_stored() TO postgres, service_role;

SELECT cron.schedule('rpc-analytics-packs-summary-store', '10,25,40,55 * * * *',
  $c$SELECT public.log_pipeline_run('analytics-packs-summary-store', now(), 1, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_analytics_packs_summary_store() AS r) x$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'analytics-packs-summary-store', 45, 'info',
       'pg_cron rpc-analytics-packs-summary-store (minutes 10,25,40,55) since 2026-12-24. Stores the Analytics pack summary so /api/analytics/packs/summary reads one row. If it stops, the route still answers (analytics_packs_summary_stored falls back to the walk and says source=walk), so this row is the only report of it.',
       true, 60
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = 'analytics-packs-summary-store');
