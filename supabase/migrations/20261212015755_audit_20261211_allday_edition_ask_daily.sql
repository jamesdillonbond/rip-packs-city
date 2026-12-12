-- 2026-12-11 PT (Cowork cloud; Trevor: "Keep going") — start an NFL All Day floor-ask history.
--
-- WHY: the parity matrix has "Edition: ask history" as ◐ for All Day — Top Shot, Disney Pinnacle
-- (pinnacle_floor_ask_history, since 10-19) and Panini (panini_edition_ask_daily) keep one; All Day keeps only
-- the CURRENT floor (allday_edition_floor_ask, a view over cached_listings_v2). A lowest-ask line on the edition
-- chart needs history, and history cannot be back-filled — so collection starts now, the reader comes later.
--
-- WHAT: allday_edition_ask_daily (edition × PT day): the lowest live ask RPC's verified book held when the
-- snapshot ran, and when that listing was last checked on chain (floor_ask_verified_at). One row per edition
-- WITH an ask; an edition missing on a day the run logged ok had no live ask in the book (a fact), while a day
-- with no ok run is unknown. record_allday_edition_ask_daily(), pg_cron rpc-allday-edition-ask-daily at
-- 04:23 UTC (8:23 PM PST / 9:23 PM PDT), pipeline allday-edition-ask-daily (cadence-watched, info).
-- Cost measured 12-11: the floor view reads ~6.3k buffers / ~0.2 s for ~4.7k editions.
--
-- Revert:
--   SELECT cron.unschedule('rpc-allday-edition-ask-daily');
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'allday-edition-ask-daily';
--   DROP FUNCTION public.record_allday_edition_ask_daily();
--   DROP TABLE public.allday_edition_ask_daily;

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.allday_edition_ask_daily (
  edition_id       uuid        NOT NULL,
  day              date        NOT NULL,
  low_ask_usd      numeric     NOT NULL,
  ask_verified_at  timestamptz,
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (edition_id, day)
);
COMMENT ON TABLE public.allday_edition_ask_daily IS
  'NFL All Day lowest live ask per edition per PT day (allday_edition_floor_ask at snapshot time). No row on a day with an ok allday-edition-ask-daily run = no live ask. Migration audit_20261211_allday_edition_ask_daily.';
ALTER TABLE public.allday_edition_ask_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allday_edition_ask_daily FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_allday_edition_ask_daily()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start timestamptz := clock_timestamp();
  v_day   date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_n     integer := 0;
  v_out   jsonb;
BEGIN
  WITH ins AS (
    INSERT INTO allday_edition_ask_daily (edition_id, day, low_ask_usd, ask_verified_at)
    SELECT f.edition_id, v_day, f.floor_ask, f.floor_ask_verified_at
      FROM allday_edition_floor_ask f
     WHERE f.floor_ask IS NOT NULL AND f.floor_ask > 0
    ON CONFLICT (edition_id, day) DO UPDATE
      SET low_ask_usd = EXCLUDED.low_ask_usd, ask_verified_at = EXCLUDED.ask_verified_at, recorded_at = now()
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM ins;

  v_out := jsonb_build_object('day', v_day, 'editions_with_ask', v_n);
  INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, extra)
  VALUES ('allday-edition-ask-daily', 'nfl_all_day', v_start, clock_timestamp(), v_n, v_n, v_n > 0, v_out);
  RETURN v_out;
END;
$$;
COMMENT ON FUNCTION public.record_allday_edition_ask_daily() IS
  'Daily NFL All Day floor-ask snapshot into allday_edition_ask_daily; ok only when it wrote rows. pg_cron rpc-allday-edition-ask-daily. Migration audit_20261211_allday_edition_ask_daily.';

-- anon-exec: revoked (record_allday_edition_ask_daily) — writer, called by pg_cron as postgres only.
REVOKE EXECUTE ON FUNCTION public.record_allday_edition_ask_daily() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_allday_edition_ask_daily() TO service_role;

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('allday-edition-ask-daily', 1560, 'info',
        'pg_cron rpc-allday-edition-ask-daily (23 4 * * * UTC) since 2026-12-11. Daily NFL All Day floor-ask history (record_allday_edition_ask_daily). Silence = a lost day of ask history (not back-fillable).',
        true, 3000)
ON CONFLICT (pipeline) DO NOTHING;

SELECT cron.schedule('rpc-allday-edition-ask-daily', '23 4 * * *', $cron$SELECT public.record_allday_edition_ask_daily()$cron$);
