-- UFC Strike: what a collector paid, and a special serial's last sale, skip the one-cent wallet transfers too.
-- sales_market (20261225020157) took them out of prices; these two functions read `sales` directly. In a sample of 5
-- linked wallets, 8 of 33 "Paid" figures were transfers at $0.01, which reads as a gain nobody made. A Moment whose
-- last recorded purchase is a transfer now shows no price paid.
-- anon-exec: unchanged (get_ufc_aptos_cost_basis) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- anon-exec: unchanged (get_edition_special_serials) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- REVERT: both previous definitions are in
-- supabase/migrations/20261224213116_audit_20261224_ufc_aptos_cost_basis_and_special_serial_holders.sql.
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
  -- 2026-12-24: a Flow sale at $0.05 or less moved the Moment between wallets; it is not what anyone paid for it
  bought AS MATERIALIZED (
    SELECT s.edition_id, s.serial_number, s.nft_id, s.price_usd, s.sold_at, s.source = 'aptos_indexer_v1' AS on_aptos
      FROM sales s, k
     WHERE s.collection_id = k.ufc AND s.price_usd > CASE WHEN s.source = 'aptos_indexer_v1' THEN 0 ELSE 0.05 END AND s.serial_number > 0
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
      -- 2026-12-24: a UFC Strike Flow sale at $0.05 or less is a wallet transfer (public.sales_market)
      AND NOT (s.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AND s.source IS DISTINCT FROM 'aptos_indexer_v1' AND s.price_usd <= 0.05)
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
