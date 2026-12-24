-- audit_20261224 — UFC Strike: what a collector paid follows the Moment to Aptos, special serials name their Aptos
-- holder, and the fight reads stop scanning the whole fight table.
--
-- 1. get_ufc_aptos_cost_basis(flow address): for each Moment the collector's linked Aptos accounts hold now, the price
--    they paid, from its last sale when they were the buyer. Bought on Aptos: that sale. Bought on Flow, then migrated
--    (same edition, same serial): the Flow sale. No answer when anyone bought it since: a price is never carried past
--    a later sale. Read only by /api/cost-basis, behind its owner check. Measured 2026-12-24: 1,944 held Moments
--    bought on Aptos and 17,533 bought on Flow by the linked wallet; the binder showed a dash for all of them.
-- 2. get_edition_special_serials: on UFC Strike the holder comes from the Aptos census first (a listed Moment is its
--    seller's). The wallet cache knew 2 of 1,250 and a Moment that migrated is no longer where it says.
--    Every other collection's answer is unchanged. nft_id stays null for an Aptos holder.
-- 3. Two small indexes on espn_mma_fight_sides (19k rows): get_ufc_fight_card found the event and each fighter's
--    record without one (10,108 blocks a call), and get_ufc_fighter_fights reads by athlete too.
--
-- anon-exec: unchanged (get_edition_special_serials) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.get_ufc_aptos_cost_basis(p_flow_address text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH k AS (SELECT '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AS ufc, lower(p_flow_address) AS flow),
  acct AS (SELECT DISTINCT l.aptos_address FROM ufc_aptos_wallet_links l, k WHERE l.flow_address = k.flow),
  held AS MATERIALIZED (
    SELECT h.token_data_id, h.edition_id, h.serial_number FROM ufc_aptos_held_by(ARRAY(SELECT aptos_address FROM acct)) h),
  bought AS MATERIALIZED (
    SELECT s.edition_id, s.serial_number, s.nft_id, s.price_usd, s.sold_at, s.source = 'aptos_indexer_v1' AS on_aptos
      FROM sales s, k
     WHERE s.collection_id = k.ufc AND s.price_usd > 0 AND s.serial_number > 0
       AND s.buyer_address IN (SELECT aptos_address FROM acct UNION ALL SELECT flow FROM k)),
  mine AS (
    SELECT DISTINCT ON (h.token_data_id) h.token_data_id, h.edition_id, h.serial_number, b.price_usd, b.sold_at, b.on_aptos
      FROM held h
      JOIN bought b ON b.edition_id = h.edition_id AND b.serial_number = h.serial_number
                   AND (NOT b.on_aptos OR b.nft_id = h.token_data_id)
     ORDER BY h.token_data_id, b.sold_at DESC)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'nft_id', 'aptos:' || m.token_data_id, 'buy_price', m.price_usd, 'acquired_date', m.sold_at,
           'fmv_at_acquisition', NULL, 'acquisition_method', 'marketplace',
           'bought_on', CASE WHEN m.on_aptos THEN 'aptos' ELSE 'flow' END) ORDER BY m.sold_at DESC), '[]'::jsonb)
    FROM mine m
   -- two sources can record one sale minutes apart; anything later than that is someone else buying it
   WHERE NOT EXISTS (SELECT 1 FROM sales x
                      WHERE x.edition_id = m.edition_id AND x.serial_number = m.serial_number AND x.price_usd > 0
                        AND x.sold_at > m.sold_at + interval '10 minutes')
$function$;
REVOKE EXECUTE ON FUNCTION public.get_ufc_aptos_cost_basis(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ufc_aptos_cost_basis(text) TO service_role;

CREATE OR REPLACE FUNCTION public.get_edition_special_serials(p_edition_id uuid)
 RETURNS TABLE(serial integer, tag text, last_sale_usd numeric, last_sold_at timestamp with time zone, holder_address text, nft_id text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '8s'
AS $function$
  WITH ed AS (
    -- jersey_number is now the edition's OWN per-moment jersey, not the player's.
    SELECT e.id, e.external_id, e.collection_id, e.circulation_count, e.jersey_number
    FROM public.editions e
    WHERE e.id = p_edition_id
  ),
  notable AS (
    SELECT DISTINCT ON (serial) serial, tag FROM (
      SELECT 1 AS serial, '#1'::text AS tag, 0 AS pri FROM ed
      UNION ALL
      SELECT ed.jersey_number::int, 'jersey', 1 FROM ed WHERE ed.jersey_number IS NOT NULL AND ed.jersey_number > 0
      UNION ALL
      SELECT ed.circulation_count, 'last_mint', 2 FROM ed WHERE ed.circulation_count IS NOT NULL AND ed.circulation_count > 0
    ) x
    WHERE x.serial IS NOT NULL
      AND x.serial > 0
      AND x.serial <= COALESCE((SELECT circulation_count FROM ed), x.serial)
    ORDER BY serial, pri
  )
  SELECT
    n.serial,
    n.tag,
    ls.price_usd AS last_sale_usd,
    ls.sold_at   AS last_sold_at,
    -- UFC Strike: a serial on Aptos is held there, whatever the Flow wallet cache last saw
    coalesce(a.holder_address, h.holder_address) AS holder_address,
    CASE WHEN a.holder_address IS NULL THEN h.nft_id END AS nft_id
  FROM notable n
  LEFT JOIN LATERAL (
    SELECT s.price_usd, s.sold_at
    FROM public.sales s
    WHERE s.edition_id = p_edition_id
      AND s.serial_number = n.serial
      AND s.price_usd > 0
    ORDER BY s.sold_at DESC
    LIMIT 1
  ) ls ON true
  LEFT JOIN LATERAL (
    SELECT coalesce((SELECT '0x' || lpad(substr(l.seller, 3), 64, '0') FROM public.ufc_aptos_listings l
                      WHERE l.token_data_id = c.token_data_id AND l.listing_address = c.owner_address
                        AND l.seller LIKE '0x%' LIMIT 1), c.owner_address) AS holder_address
    FROM ed
    JOIN public.ufc_aptos_collections k ON k.edition_id = ed.id
    JOIN public.ufc_aptos_census c ON c.aptos_collection_id = k.aptos_collection_id AND c.serial_number = n.serial
    WHERE ed.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid
    LIMIT 1
  ) a ON true
  LEFT JOIN LATERAL (
    SELECT w.wallet_address AS holder_address, w.moment_id AS nft_id
    FROM public.wallet_moments_cache w, ed
    WHERE w.collection_id = ed.collection_id
      AND w.edition_key   = ed.external_id
      AND w.serial_number = n.serial
    ORDER BY w.last_seen_at DESC NULLS LAST
    LIMIT 1
  ) h ON true
  ORDER BY CASE n.tag WHEN '#1' THEN 0 WHEN 'jersey' THEN 1 WHEN 'last_mint' THEN 2 ELSE 3 END, n.serial;
$function$;

CREATE INDEX IF NOT EXISTS espn_mma_fight_sides_athlete_idx ON public.espn_mma_fight_sides (athlete_id);
CREATE INDEX IF NOT EXISTS espn_mma_fight_sides_event_at_idx ON public.espn_mma_fight_sides (event_at);
