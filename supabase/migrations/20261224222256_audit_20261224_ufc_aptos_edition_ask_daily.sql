-- audit_20261224 — start a UFC Strike floor-ask history (the parity table's "Edition: ask history" cell is empty).
--
-- Only the current floor exists (v_ufc_aptos_edition_floor over ufc_aptos_listings) and a missed day cannot be
-- back-filled, so collection starts now and the reader comes once there is a line to draw. One row per edition with a
-- live single ask, per PT day. Both the APT price (what the seller set) and dollars (at that day's APT close) are kept:
-- a dollar line alone would show APT moving as sellers changing their minds.
-- A day the listings book is more than 24 h old writes nothing and logs ok=false: unknown, never "no asks".
-- No row for an edition on an ok day = no live single ask. ~436 rows a day.
--
-- Revert: SELECT cron.unschedule('rpc-ufc-aptos-edition-ask-daily');
--         DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'ufc-aptos-edition-ask-daily';
--         DROP FUNCTION public.record_ufc_aptos_edition_ask_daily(); DROP TABLE public.ufc_aptos_edition_ask_daily;
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.ufc_aptos_edition_ask_daily (
  edition_id      uuid        NOT NULL,
  day             date        NOT NULL,
  low_ask_apt     numeric     NOT NULL,
  low_ask_usd     numeric,
  single_listings integer     NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (edition_id, day)
);
COMMENT ON TABLE public.ufc_aptos_edition_ask_daily IS
  'UFC Strike lowest live single ask on Aptos per edition per PT day (v_ufc_aptos_edition_floor at snapshot time). No row on a day with an ok ufc-aptos-edition-ask-daily run = no live single ask. Migration audit_20261224_ufc_aptos_edition_ask_daily.';
ALTER TABLE public.ufc_aptos_edition_ask_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ufc_aptos_edition_ask_daily FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_ufc_aptos_edition_ask_daily()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_start   timestamptz := clock_timestamp();
  v_day     date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_checked timestamptz;
  v_n       integer := 0;
  v_ok      boolean;
  v_out     jsonb;
BEGIN
  SELECT max(l.last_checked_at) INTO v_checked FROM ufc_aptos_listings l;
  IF v_checked > now() - interval '24 hours' THEN
    INSERT INTO ufc_aptos_edition_ask_daily AS d (edition_id, day, low_ask_apt, low_ask_usd, single_listings)
    SELECT f.edition_id, v_day, f.floor_apt, f.floor_usd, f.single_listings::int
      FROM v_ufc_aptos_edition_floor f
     WHERE f.floor_apt > 0
    ON CONFLICT (edition_id, day) DO UPDATE
      SET low_ask_apt = EXCLUDED.low_ask_apt, low_ask_usd = EXCLUDED.low_ask_usd,
          single_listings = EXCLUDED.single_listings, recorded_at = now();
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  v_ok := v_n > 0;
  v_out := jsonb_build_object('day', v_day, 'editions_with_ask', v_n, 'book_checked_at', v_checked);
  INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written, ok, error, extra)
  VALUES ('ufc-aptos-edition-ask-daily', 'ufc_strike', v_start, clock_timestamp(), v_n, v_n, v_ok,
          CASE WHEN v_ok THEN NULL WHEN v_checked IS NULL OR v_checked <= now() - interval '24 hours'
               THEN 'the listings book is more than 24 h old; the day is not recorded' ELSE 'the book holds no single ask' END, v_out);
  RETURN v_out;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.record_ufc_aptos_edition_ask_daily() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ufc_aptos_edition_ask_daily() TO service_role;

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('ufc-aptos-edition-ask-daily', 1560, 'info',
        'pg_cron rpc-ufc-aptos-edition-ask-daily (17 4 * * * UTC) since 2026-12-24. Daily UFC Strike floor-ask history on Aptos. Silence = a lost day of ask history (not back-fillable).',
        true, 3000)
ON CONFLICT (pipeline) DO NOTHING;

SELECT cron.schedule('rpc-ufc-aptos-edition-ask-daily', '17 4 * * *', $cron$SELECT public.record_ufc_aptos_edition_ask_daily()$cron$);
