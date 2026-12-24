-- audit_20261224: what the Disney Pinnacle burning did to cheap pins (2026-12-24).
--
-- WHY. /insights/pinnacle-burns said how many pins were destroyed, not what that did to a collector's market. Measured
-- 12-24 1:28 PM PT: 2,758 pins were bought and then burned by the same wallet since 12-16 ($2,977, $1 median, 3.2
-- minutes later at the median); wallets that burn made 6,622 of 6,944 purchases at $2 or less; and of the 344 recastable
-- pins with a $1 lowest ask at noon PT 12-15, 218 ask more and 27 are unlisted. Pins that started at $3 or more moved
-- both ways. There is no unburned $1 pin to compare with, so the page states the timing and not a cause.
-- WHAT. One read-only function over five existing tables; no wallet is returned. ~210 ms warm, 23k buffers.
-- READER. /insights/pinnacle-burns, its JSON twin, the concierge board pinnacle_burns.
-- REVERT: drop function public.get_pinnacle_burn_market(); the page then says that part couldn't be read.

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

REVOKE EXECUTE ON FUNCTION public.get_pinnacle_burn_market() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_burn_market() TO service_role;
COMMENT ON FUNCTION public.get_pinnacle_burn_market() IS
  'What the Disney Pinnacle burning did to cheap pins (2026-12-24): pins bought and then burned by the same wallet, $2-or-less purchases, how lowest asks moved since 12-15 noon PT by starting price, pins with a $1 ask per day, and the live lowest ask per edition type and finish. Read by /insights/pinnacle-burns. Returns no wallet.';
