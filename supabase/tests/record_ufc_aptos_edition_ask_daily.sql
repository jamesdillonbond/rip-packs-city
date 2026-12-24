-- DB invariant: record_ufc_aptos_edition_ask_daily (2026-12-24). Migration: see the drift-guard registration; the DDL
-- below is a VERBATIM copy. Claims:
--   A1. one row per edition with a live single ask, APT and dollars both kept; a bundle-only edition gets none;
--   A2. a second run the same day updates the row, never adds one;
--   A3. a listings book more than 24 h old writes nothing and logs ok=false with the reason: unknown, never "no asks".
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE ufc_aptos_listings (last_checked_at timestamptz);
CREATE TABLE v_ufc_aptos_edition_floor (edition_id uuid, floor_apt numeric, floor_usd numeric, single_listings bigint);
CREATE TABLE ufc_aptos_edition_ask_daily (edition_id uuid NOT NULL, day date NOT NULL, low_ask_apt numeric NOT NULL, low_ask_usd numeric,
  single_listings integer NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (edition_id, day));
CREATE TABLE pipeline_runs (pipeline text, collection_slug text, started_at timestamptz, finished_at timestamptz, rows_found int, rows_written int, ok boolean, error text, extra jsonb);

-- >>> BEGIN verbatim record_ufc_aptos_edition_ask_daily (keep byte-identical to the migration) >>>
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
-- <<< END verbatim record_ufc_aptos_edition_ask_daily <<<

INSERT INTO ufc_aptos_listings VALUES (now() - interval '3 hours');
INSERT INTO v_ufc_aptos_edition_floor VALUES ('00000000-0000-0000-0000-0000000000e1', 2, 1.36, 4), ('00000000-0000-0000-0000-0000000000e2', NULL, NULL, 0);
SELECT _assert_eq(record_ufc_aptos_edition_ask_daily()->>'editions_with_ask', '1', 'A1: bundle-only edition is not recorded');
SELECT _assert_eq((SELECT low_ask_apt || ':' || low_ask_usd || ':' || single_listings FROM ufc_aptos_edition_ask_daily), '2:1.36:4', 'A1: APT and dollars');
UPDATE v_ufc_aptos_edition_floor SET floor_apt = 1, floor_usd = 0.68 WHERE floor_apt = 2;
SELECT record_ufc_aptos_edition_ask_daily();
SELECT _assert_eq((SELECT count(*) || ':' || min(low_ask_apt) FROM ufc_aptos_edition_ask_daily), '1:1', 'A2: one row a day, latest wins');
SELECT _assert_eq((SELECT bool_and(ok)::text FROM pipeline_runs), 'true', 'A2: ok runs');
UPDATE ufc_aptos_listings SET last_checked_at = now() - interval '25 hours';
UPDATE v_ufc_aptos_edition_floor SET floor_apt = 9 WHERE floor_apt = 1;
SELECT record_ufc_aptos_edition_ask_daily();
SELECT _assert_eq((SELECT min(low_ask_apt)::text FROM ufc_aptos_edition_ask_daily), '1', 'A3: a stale book changes nothing');
SELECT _assert_eq((SELECT count(*)::text FROM pipeline_runs WHERE NOT ok AND error LIKE '%24 h old%'), '1', 'A3: and says so');

SELECT '✓ record_ufc_aptos_edition_ask_daily invariants pass' AS result;
ROLLBACK;
