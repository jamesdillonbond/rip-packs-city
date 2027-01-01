-- DB invariant: get_wallet_allday_tc_sections and _wallet_recent_buys (2026-12-31). Bodies VERBATIM from the registered migration.
--
-- THE PROPERTIES:
--   1. A set counts each held EDITION once and every held MOMENT; its total is the set's whole edition count.
--   2. Only NFL All Day rows of this wallet count, and a Moment with no edition key is left out.
--   3. Five sets at most, most Moments first; sets tied on count and name come in series order, every call.
--   4. Recent buys are this wallet's paid buys in 90 days, newest first, ten at most, whether the newest two weeks
--      hold ten of them (step 1), fewer, or none (step 2).
--   5. A buy whose edition is unknown is skipped and the next older one takes its place, in step 1 too.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.wallet_moments_cache (wallet_address text, collection_id uuid, moment_id text, edition_key text);
CREATE TABLE public.sets (id uuid PRIMARY KEY, name text, series int);
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, set_id uuid, player_name text, set_name text, tier text, UNIQUE (external_id, collection_id));
CREATE TABLE public.sales (collection_id uuid, edition_id uuid, buyer_address text, sold_at timestamptz, price_usd numeric, serial_number int);
CREATE FUNCTION public.series_display_label(uuid, int) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'S' || $2 $$;

CREATE OR REPLACE FUNCTION public._wallet_recent_buys(p_wallet text, p_collection_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_times timestamptz[];
  v jsonb;
BEGIN
  -- A wallet's ten newest paid buys in 90 days. ORDER BY sold_at LIMIT 10 over `sales` makes the planner walk the
  -- collection's sales newest first and stop at the tenth match; a buyer who has STOPPED buying has no tenth match,
  -- so it opened every sale of the window (281,747 Top Shot rows, over 50 s). No index has buyer and date together.
  -- Step 1: the newest two weeks, from an index that carries the buyer and the price. Ten there are the ten newest.
  v_times := ARRAY(
    SELECT s.sold_at
    FROM sales s
    WHERE s.collection_id = p_collection_id
      AND s.buyer_address = p_wallet
      AND s.sold_at >= NOW() - INTERVAL '14 days'
      AND s.price_usd > 0
    ORDER BY s.sold_at DESC
    LIMIT 10
  );
  IF cardinality(v_times) = 10 THEN
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.sold_at DESC, r.external_id, r.serial) INTO v
    FROM (
      SELECT s.sold_at, ROUND(s.price_usd, 2) AS price_usd, e.player_name, e.set_name, e.tier::text AS tier,
             s.serial_number AS serial, e.external_id
      FROM sales s
      JOIN editions e ON e.id = s.edition_id
      WHERE s.collection_id = p_collection_id
        AND s.sold_at = ANY (v_times)
        AND s.buyer_address = p_wallet
        AND s.price_usd > 0
      ORDER BY s.sold_at DESC, e.external_id, s.serial_number
      LIMIT 10
    ) r;
    -- fewer than ten: one of them has no edition, so an older buy belongs on the list
    IF jsonb_array_length(v) = 10 THEN
      RETURN v;
    END IF;
  END IF;

  -- Step 2: this buyer's own purchases. MATERIALIZED, so the LIMIT cannot turn it back into the walk above.
  WITH mine AS MATERIALIZED (
    SELECT s.sold_at, s.price_usd, s.serial_number, s.edition_id
    FROM sales s
    WHERE s.collection_id = p_collection_id
      AND s.buyer_address = p_wallet
      AND s.sold_at >= NOW() - INTERVAL '90 days'
      AND s.price_usd > 0
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.sold_at DESC, r.external_id, r.serial), '[]'::jsonb) INTO v
  FROM (
    SELECT m.sold_at, ROUND(m.price_usd, 2) AS price_usd, e.player_name, e.set_name, e.tier::text AS tier,
           m.serial_number AS serial, e.external_id
    FROM mine m
    JOIN editions e ON e.id = m.edition_id
    ORDER BY m.sold_at DESC, e.external_id, m.serial_number
    LIMIT 10
  ) r;
  RETURN v;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_wallet_allday_tc_sections(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 -- solana-lower: flow-only (every NFL All Day holder is a Flow address; lower() unchanged from 20261029030831)
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_wallet text := LOWER(p_wallet);
  v_top_sets jsonb;
  v_acquisitions jsonb;
BEGIN
  -- COUNT PER EDITION, THEN LOOK UP (2026-12-31). The edition and its set were looked up once per Moment held:
  -- 17,842 Moments, 132,621 blocks. A wallet holds a few thousand editions at most, so the Moments are counted
  -- by edition key from an index first. (external_id, collection_id) is unique, so one key is one edition.
  WITH held AS MATERIALIZED (
    SELECT w.edition_key, COUNT(*) AS n
    FROM wallet_moments_cache w
    WHERE w.wallet_address = v_wallet
      AND w.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND w.edition_key IS NOT NULL
    GROUP BY w.edition_key
  ),
  per_set AS MATERIALIZED (
    SELECT e.set_id, COUNT(*) AS owned_eds, SUM(h.n)::bigint AS total_moments
    FROM held h
    JOIN editions e ON e.external_id::text = h.edition_key
                   AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
    GROUP BY e.set_id
  ),
  wallet_set_holdings AS (
    SELECT s.id AS set_id, s.name AS set_name, s.series AS series,
      p.owned_eds, p.total_moments
    FROM per_set p
    JOIN sets s ON s.id = p.set_id
    ORDER BY p.total_moments DESC, s.name, s.series, s.id
    LIMIT 5
  ),
  set_totals AS (
    SELECT e.set_id, COUNT(DISTINCT e.id) AS set_total
    FROM editions e
    WHERE e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND e.set_id IN (SELECT set_id FROM wallet_set_holdings)
    GROUP BY e.set_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'set_name', wsh.set_name,
    'series', wsh.series,
    'series_label', public.series_display_label('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, wsh.series::int),
    'owned_eds', wsh.owned_eds,
    'set_total_eds', st.set_total,
    'completion_pct', ROUND(100.0 * wsh.owned_eds / NULLIF(st.set_total, 0), 1),
    'total_moments_held', wsh.total_moments
  ) ORDER BY wsh.total_moments DESC, wsh.set_name, wsh.series, wsh.set_id), '[]'::jsonb)
  INTO v_top_sets
  FROM wallet_set_holdings wsh
  LEFT JOIN set_totals st ON st.set_id = wsh.set_id;

  v_acquisitions := public._wallet_recent_buys(v_wallet, 'dee28451-5d62-409e-a1ad-a83f763ac070');

  RETURN jsonb_build_object(
    'wallet',              v_wallet,
    'collection',          'nfl_all_day',
    'top_sets',            v_top_sets,
    'recent_acquisitions', v_acquisitions
  );
END;
$function$;

-- Sets 1..6. Sets 1 and 2 are both "Base", series 9 and 1, tied on Moments. Set 6 has one Moment and falls off.
INSERT INTO public.sets SELECT ('00000000-0000-0000-0000-00000000000' || i)::uuid,
  CASE WHEN i <= 2 THEN 'Base' ELSE 'Set ' || i END, CASE i WHEN 1 THEN 9 WHEN 2 THEN 1 ELSE i END FROM generate_series(1, 6) i;
INSERT INTO public.editions SELECT ('10000000-0000-0000-0000-0000000000' || i || k)::uuid, 'dee28451-5d62-409e-a1ad-a83f763ac070',
  i || ':' || k, ('00000000-0000-0000-0000-00000000000' || i)::uuid, 'P' || i, 'Set', 'COMMON' FROM generate_series(1, 6) i, generate_series(1, 4) k;
-- the same key in another collection must not be read
INSERT INTO public.editions VALUES ('20000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '3:1', '00000000-0000-0000-0000-000000000006', 'X', 'X', 'COMMON');
INSERT INTO public.wallet_moments_cache
  SELECT '0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', 'm' || i || '-' || n, i || ':' || (1 + n % 2)
  FROM (VALUES (1, 4), (2, 4), (3, 9), (4, 3), (5, 2), (6, 1)) v(i, c), generate_series(1, c) n;
INSERT INTO public.wallet_moments_cache VALUES
  ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', 'nokey', NULL), ('0xb', 'dee28451-5d62-409e-a1ad-a83f763ac070', 'other', '3:3'),
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'ts', '3:3');
INSERT INTO public.sales SELECT 'dee28451-5d62-409e-a1ad-a83f763ac070', '10000000-0000-0000-0000-000000000031', '0xa', now() - n * interval '1 day', n, n FROM generate_series(1, 12) n;
INSERT INTO public.sales VALUES
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '10000000-0000-0000-0000-000000000031', '0xa', now(), 0, 900),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '10000000-0000-0000-0000-000000000031', '0xb', now(), 5, 901),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '10000000-0000-0000-0000-000000000031', '0xa', now(), 5, 902);

DO $$
DECLARE v jsonb := public.get_wallet_allday_tc_sections('0xA'); got text;
BEGIN
  SELECT string_agg((t->>'set_name') || '/' || (t->>'series') || '/' || (t->>'owned_eds') || ' of ' || (t->>'set_total_eds') || '/' || (t->>'total_moments_held'), ', ' ORDER BY o)
    INTO got FROM jsonb_array_elements(v->'top_sets') WITH ORDINALITY x(t, o);
  IF got IS DISTINCT FROM 'Set 3/3/2 of 4/9, Base/1/2 of 4/4, Base/9/2 of 4/4, Set 4/4/2 of 4/3, Set 5/5/2 of 4/2' THEN
    RAISE EXCEPTION 'top sets: %', got;
  END IF;
  SELECT string_agg(t->>'serial', ',' ORDER BY o) INTO got FROM jsonb_array_elements(v->'recent_acquisitions') WITH ORDINALITY x(t, o);
  IF got IS DISTINCT FROM '1,2,3,4,5,6,7,8,9,10' THEN RAISE EXCEPTION 'recent buys: %', got; END IF;
  v := public.get_wallet_allday_tc_sections('0xnobody');
  IF v->'top_sets' <> '[]'::jsonb OR v->'recent_acquisitions' <> '[]'::jsonb THEN RAISE EXCEPTION 'an empty wallet must read empty: %', v; END IF;
END $$;

-- _wallet_recent_buys over Top Shot: '0xfew' has 3 buys in two weeks and 9 older; '0xquit' only older ones; '0xgap' has
-- ten in two weeks of which the newest has no edition, and one older; '0xold' bought 100 days ago.
INSERT INTO public.editions VALUES ('30000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '9:9', NULL, 'TS', 'TS Set', 'RARE');
INSERT INTO public.sales SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', '30000000-0000-0000-0000-000000000001', w, now() - d * interval '1 day', 1.005, n
  FROM (SELECT '0xfew' w, n, CASE WHEN n <= 3 THEN n ELSE 20 + n END d FROM generate_series(1, 12) n
        UNION ALL SELECT '0xquit', n, 30 + n FROM generate_series(1, 4) n
        UNION ALL SELECT '0xgap', n, CASE WHEN n = 11 THEN 40 ELSE n END FROM generate_series(1, 11) n
        UNION ALL SELECT '0xold', 1, 100) x;
UPDATE public.sales SET edition_id = NULL WHERE buyer_address = '0xgap' AND serial_number = 1;
DO $$
DECLARE r record; got text;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('0xfew', '1,2,3,4,5,6,7,8,9,10'), ('0xquit', '1,2,3,4'), ('0xgap', '2,3,4,5,6,7,8,9,10,11'), ('0xold', NULL), ('0xnobody', NULL)) x(w, want) LOOP
    SELECT string_agg(t->>'serial', ',' ORDER BY o) INTO got
      FROM jsonb_array_elements(public._wallet_recent_buys(r.w, '95f28a17-224a-4025-96ad-adf8a4c63bfd')) WITH ORDINALITY x(t, o);
    IF got IS DISTINCT FROM r.want THEN RAISE EXCEPTION '% recent buys: %, want %', r.w, got, r.want; END IF;
  END LOOP;
END $$;
SELECT ' ✓ all day trade-in sections: editions once, Moments all, ties in series order' AS ok;
ROLLBACK;
