-- DB invariant: public.get_pinnacle_burn_market (2026-12-24). Body VERBATIM from its migration.
--
-- THE PROPERTIES:
--   1. "Bought and burned" is the SAME wallet, after the purchase: a pin sold on and burned by someone else, or one
--      only sold later, is not counted.
--   2. A pin's ask move compares the ask in force at the baseline with the ask in force now; a pin with no ask now is
--      "unlisted", never a price.
--   3. Starter, Legendary and Genesis pins are in no count of asks (The Forge refuses them).
--   4. A cheap buy by a burner that is still alive is "not burned", and no wallet address is returned.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.pinnacle_catalog (render_id text, edition_id text, edition_type text, variant text);
CREATE TABLE public.pinnacle_sales (nft_id text, sale_price_usd numeric, sold_at timestamptz, source text, buyer_address text);
CREATE TABLE public.pinnacle_burn_events (nft_id text PRIMARY KEY, edition_id text, burned_by text, burned_at timestamptz);
CREATE TABLE public.pinnacle_floor_ask_history (render_id text, floor_ask numeric, observed_at timestamptz);
CREATE TABLE public.pinnacle_live_listings (nft_id text, render_id text, price_usd numeric, seen_at timestamptz);

CREATE OR REPLACE FUNCTION public.get_pinnacle_burn_market()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH k AS (
    SELECT timestamptz '2026-12-15 12:00-08' AS before_at, timestamptz '2026-12-16 00:00-08' AS since
  ), burners AS (
    SELECT DISTINCT burned_by FROM pinnacle_burn_events
  ), buys AS (
    -- One row per pin sold since the burning took off: its latest sale.
    SELECT DISTINCT ON (s.nft_id) s.nft_id, s.sale_price_usd AS price, s.sold_at, b.burned_at,
           (w.burned_by IS NOT NULL) AS by_burner,
           COALESCE(b.burned_by = s.buyer_address AND b.burned_at >= s.sold_at, false) AS burned_by_buyer
      FROM k
      JOIN pinnacle_sales s ON s.sold_at >= k.since AND s.source IS DISTINCT FROM 'pinnacle_studio_history_v1' AND s.sale_price_usd > 0
      LEFT JOIN pinnacle_burn_events b ON b.nft_id = s.nft_id
      LEFT JOIN burners w ON w.burned_by = s.buyer_address
     ORDER BY s.nft_id, s.sold_at DESC
  ), elig AS (
    -- The edition types Disney Pinnacle's Forge rules leave open. The Forge still decides pin by pin.
    SELECT render_id, edition_id, edition_type, variant FROM pinnacle_catalog
     WHERE edition_type NOT IN ('Starter Edition', 'Legendary Edition', 'Genesis Edition')
  ), hist AS (
    SELECT h.render_id, h.floor_ask, h.observed_at,
           lead(h.observed_at) OVER (PARTITION BY h.render_id ORDER BY h.observed_at) AS until_at
      FROM pinnacle_floor_ask_history h JOIN elig USING (render_id)
  ), moved AS (
    SELECT CASE WHEN a.floor_ask <= 1 THEN 1 WHEN a.floor_ask <= 2 THEN 2 WHEN a.floor_ask <= 5 THEN 3
                WHEN a.floor_ask <= 20 THEN 4 ELSE 5 END AS band,
           a.floor_ask AS was, CASE WHEN n.floor_ask > 0 THEN n.floor_ask END AS now_ask
      FROM k
      JOIN hist a ON a.observed_at <= k.before_at AND (a.until_at IS NULL OR a.until_at > k.before_at) AND a.floor_ask > 0
      JOIN hist n ON n.render_id = a.render_id AND n.until_at IS NULL
  ), days AS (
    SELECT d::date AS day, least((d::date + time '12:00') AT TIME ZONE 'America/Los_Angeles', now()) AS at
      FROM generate_series(greatest(date '2026-12-10', (now() AT TIME ZONE 'America/Los_Angeles')::date - 29),
                           (now() AT TIME ZONE 'America/Los_Angeles')::date, interval '1 day') d
  ), shelf AS (
    SELECT e.edition_type, e.variant, count(*)::int AS listings, count(DISTINCT l.render_id)::int AS pins,
           min(l.price_usd) AS lowest_usd, count(*) FILTER (WHERE l.price_usd <= 2)::int AS at_2_or_less
      FROM pinnacle_live_listings l JOIN elig e USING (render_id)
     WHERE l.price_usd > 0
     GROUP BY 1, 2
  ), burned AS (
    SELECT e.edition_type, e.variant, count(*)::int AS burned
      FROM pinnacle_burn_events b JOIN elig e USING (edition_id) GROUP BY 1, 2
  )
  SELECT jsonb_build_object(
    'before_at', (SELECT before_at FROM k),
    'since', (SELECT since FROM k),
    'asks_read_at', (SELECT max(seen_at) FROM pinnacle_live_listings),
    'bought_and_burned', (SELECT jsonb_build_object(
        'pins', count(*), 'spent_usd', round(COALESCE(sum(price), 0), 2),
        'median_price_usd', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY price::double precision))::numeric, 2),
        'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM burned_at - sold_at)::double precision / 60))::numeric, 1))
        FROM buys WHERE burned_by_buyer),
    'cheap_buys', (SELECT jsonb_build_object(
        'pins', count(*), 'by_burners', count(*) FILTER (WHERE by_burner),
        'by_burners_not_burned', count(*) FILTER (WHERE by_burner AND burned_at IS NULL))
        FROM buys WHERE price <= 2),
    'days', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', x.day, 'pins_at_1', x.n) ORDER BY x.day)
        FROM (SELECT d.day, count(h.render_id)::int AS n
                FROM days d
                LEFT JOIN hist h ON h.floor_ask > 0 AND h.floor_ask <= 1 AND h.observed_at <= d.at AND (h.until_at IS NULL OR h.until_at > d.at)
               GROUP BY d.day) x), '[]'::jsonb),
    'bands', COALESCE((SELECT jsonb_agg(jsonb_build_object('band', x.band, 'pins', x.pins, 'up', x.up, 'down', x.down, 'unlisted', x.unlisted,
        'median_now_usd', x.median_now) ORDER BY x.band)
        FROM (SELECT band, count(*)::int AS pins, count(*) FILTER (WHERE now_ask > was)::int AS up, count(*) FILTER (WHERE now_ask < was)::int AS down,
                     count(*) FILTER (WHERE now_ask IS NULL)::int AS unlisted,
                     round((percentile_cont(0.5) WITHIN GROUP (ORDER BY now_ask::double precision))::numeric, 2) AS median_now
                FROM moved GROUP BY band) x), '[]'::jsonb),
    'shelf', COALESCE((SELECT jsonb_agg(jsonb_build_object('edition_type', s.edition_type, 'finish', s.variant, 'lowest_usd', s.lowest_usd,
        'at_2_or_less', s.at_2_or_less, 'listings', s.listings, 'pins', s.pins, 'burned', COALESCE(b.burned, 0))
        ORDER BY s.lowest_usd, s.at_2_or_less DESC, s.listings DESC, s.edition_type, s.variant)
        FROM shelf s LEFT JOIN burned b ON b.edition_type = s.edition_type AND b.variant IS NOT DISTINCT FROM s.variant), '[]'::jsonb)
  );
$function$;

INSERT INTO public.pinnacle_catalog VALUES
  ('A', '1', 'Open Edition', 'Standard'), ('B', '2', 'Open Edition', 'Standard'), ('C', '3', 'Open Edition', 'Golden'),
  ('S', '4', 'Starter Edition', 'Standard');
INSERT INTO public.pinnacle_floor_ask_history VALUES
  ('A', 1, '2026-12-01'), ('A', 2, '2026-12-20'),
  ('B', 1, '2026-12-01'), ('B', NULL, '2026-12-18'),
  ('C', 4, '2026-12-01'),
  ('S', 1, '2026-12-01');
INSERT INTO public.pinnacle_live_listings VALUES
  ('90', 'A', 2, '2026-12-24 19:45Z'), ('91', 'A', 3, '2026-12-24 19:45Z'), ('92', 'C', 4, '2026-12-24 19:45Z'), ('93', 'S', 1, '2026-12-24 19:45Z');
INSERT INTO public.pinnacle_sales VALUES
  ('10', 1, '2026-12-20 10:00Z', 'on-chain', '0xburner'),  -- bought, burned 6 min later
  ('11', 1, '2026-12-20 10:00Z', 'on-chain', '0xother'),   -- burned by someone else
  ('12', 2, '2026-12-20 10:00Z', 'on-chain', '0xburner'),  -- a burner's, still alive
  ('13', 1, '2026-12-20 10:00Z', 'on-chain', '0xplain'),   -- a collector who never burns
  ('14', 50, '2026-12-20 10:00Z', 'on-chain', '0xburner'), -- not cheap
  ('15', 1, '2026-12-01 10:00Z', 'on-chain', '0xburner');  -- before the burning took off
INSERT INTO public.pinnacle_burn_events VALUES
  ('10', '1', '0xburner', '2026-12-20 10:06Z'), ('11', '1', '0xburner', '2026-12-21'), ('15', '3', '0xburner', '2026-12-21');

CREATE TEMP TABLE r AS SELECT public.get_pinnacle_burn_market() AS j;
-- 1
SELECT _assert_eq((SELECT (j->'bought_and_burned')::text FROM r), '{"pins": 1, "spent_usd": 1.00, "median_minutes": 6.0, "median_price_usd": 1.00}', 'only a pin burned by the wallet that bought it');
-- 2, 3
SELECT _assert_eq((SELECT string_agg((b->>'band') || ':' || (b->>'pins') || '/' || (b->>'up') || '/' || (b->>'down') || '/' || (b->>'unlisted') || '/' || (b->>'median_now_usd'), ' ' ORDER BY b->>'band') FROM r, jsonb_array_elements(j->'bands') b), '1:2/1/0/1/2.00 3:1/0/0/0/4.00', 'asks then against asks now; Starter pins excluded');
SELECT _assert_eq((SELECT d->>'pins_at_1' FROM r, jsonb_array_elements(j->'days') d WHERE d->>'day' = to_char((now() AT TIME ZONE 'America/Los_Angeles')::date, 'YYYY-MM-DD')), '0', 'no eligible pin asks $1 now');
SELECT _assert_eq((SELECT string_agg((s->>'finish') || ':' || (s->>'lowest_usd') || '/' || (s->>'at_2_or_less') || '/' || (s->>'listings') || '/' || (s->>'burned'), ' ') FROM r, jsonb_array_elements(j->'shelf') s), 'Standard:2/1/2/2 Golden:4/0/1/1', 'cheapest first, Starter pins excluded');
-- 4
SELECT _assert_eq((SELECT (j->'cheap_buys')::text FROM r), '{"pins": 4, "by_burners": 2, "by_burners_not_burned": 1}', 'cheap buys, by burners, and those still alive');
SELECT _assert((SELECT j::text !~ '0x' FROM r), 'no wallet address is returned');
ROLLBACK;
