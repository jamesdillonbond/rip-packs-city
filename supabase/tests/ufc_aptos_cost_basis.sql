-- DB invariant: get_ufc_aptos_cost_basis + get_edition_special_serials (2026-12-24). Migration: see the drift-guard
-- registration (__tests__/db-invariants-drift-guard.test.ts); the DDL below is a VERBATIM copy. Claims:
--   C1. a held Moment bought on Aptos shows that price; one bought on Flow by the linked wallet and migrated shows the
--       Flow price; a listed Moment still counts as held;
--   C2. no price once someone else bought it later (sold, then sent back), and none for a Moment no longer held;
--   C3. one sale recorded twice minutes apart is still the collector's own purchase;
--   C5. a Flow sale at $0.05 or less is a wallet transfer: no price paid, not the last sale of a special serial, and
--       still a later move that ends an earlier purchase; the same price on Aptos is a purchase;
--   C4. another collector's purchase is never returned, and an unlinked address gets an empty list;
--   S1. UFC special serials name the Aptos holder first (a listed one its seller) and carry no nft_id for it;
--   S2. a UFC serial not on Aptos, and every other collection, still answer from the wallet cache.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE editions (id uuid, external_id text, collection_id uuid, circulation_count int, jersey_number int);
CREATE TABLE sales (collection_id uuid, source text, nft_id text, edition_id uuid, serial_number int, price_usd numeric, sold_at timestamptz, buyer_address text);
CREATE TABLE wallet_moments_cache (wallet_address text, moment_id text, collection_id uuid, edition_key text, serial_number int, last_seen_at timestamptz);
CREATE TABLE ufc_aptos_wallet_links (flow_address text, aptos_address text);
CREATE TABLE ufc_aptos_collections (aptos_collection_id text, edition_id uuid);
CREATE TABLE ufc_aptos_census (token_data_id text, aptos_collection_id text, edition_id uuid, owner_address text, serial_number int, last_tx_at timestamptz, read_at timestamptz);
CREATE TABLE ufc_aptos_listings (listing_address text, token_data_id text, seller text);
CREATE FUNCTION ufc_aptos_held_by(p_accounts text[])
 RETURNS TABLE(aptos_address text, token_data_id text, edition_id uuid, serial_number integer, last_tx_at timestamptz, read_at timestamptz, listed boolean)
 LANGUAGE sql STABLE AS $h$
  SELECT c.owner_address, c.token_data_id, c.edition_id, c.serial_number, c.last_tx_at, c.read_at, false FROM ufc_aptos_census c WHERE c.owner_address = ANY (p_accounts)
  UNION ALL
  SELECT '0x' || lpad(substr(x.seller, 3), 64, '0'), c.token_data_id, c.edition_id, c.serial_number, c.last_tx_at, c.read_at, true
    FROM ufc_aptos_listings x JOIN ufc_aptos_census c ON c.token_data_id = x.token_data_id AND c.owner_address = x.listing_address
   WHERE '0x' || lpad(substr(x.seller, 3), 64, '0') = ANY (p_accounts) $h$;

-- >>> BEGIN verbatim get_ufc_aptos_cost_basis (keep byte-identical to the migration) >>>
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
-- <<< END verbatim get_ufc_aptos_cost_basis <<<

-- >>> BEGIN verbatim get_edition_special_serials (keep byte-identical to the migration) >>>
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
-- <<< END verbatim get_edition_special_serials <<<

INSERT INTO editions VALUES
  ('00000000-0000-0000-0000-0000000000e1', '101', '9b4824a8-736d-4a96-b450-8dcc0c46b023', 50, NULL),
  ('00000000-0000-0000-0000-0000000000e2', '7:9', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 60, 23);
INSERT INTO ufc_aptos_collections VALUES ('0xc1', '00000000-0000-0000-0000-0000000000e1');
INSERT INTO ufc_aptos_wallet_links VALUES ('0x00000000000000a1', '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), ('0x00000000000000b1', '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
-- 1 bought on Aptos · 2 bought on Flow, migrated, now listed · 3 bought, sold on, sent back · 4 one Flow sale recorded twice
-- 5 never bought on record · 6 bought by A, held by B · 50 (last mint) held by B, listed
INSERT INTO ufc_aptos_census VALUES
  ('t1','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',1,now(),now()), ('t2','0xc1','00000000-0000-0000-0000-0000000000e1','0x1111111111111111111111111111111111111111111111111111111111111111',2,now(),now()),
  ('t3','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',3,now(),now()), ('t4','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',4,now(),now()),
  ('t5','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',5,now(),now()), ('t6','0xc1','00000000-0000-0000-0000-0000000000e1','0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',6,now(),now()),
  ('t50','0xc1','00000000-0000-0000-0000-0000000000e1','0x2222222222222222222222222222222222222222222222222222222222222222',50,now(),now());
INSERT INTO ufc_aptos_listings VALUES ('0x1111111111111111111111111111111111111111111111111111111111111111','t2','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), ('0x2222222222222222222222222222222222222222222222222222222222222222','t50','0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
INSERT INTO sales VALUES
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','dapper_chain_tx_v1','901','00000000-0000-0000-0000-0000000000e1',1,3,'2024-01-01','0x00000000000000a1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','aptos_indexer_v1','t1','00000000-0000-0000-0000-0000000000e1',1,12,'2026-01-01','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','flowty_chain_v1','902','00000000-0000-0000-0000-0000000000e1',2,7,'2024-06-01','0x00000000000000a1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','aptos_indexer_v1','t3','00000000-0000-0000-0000-0000000000e1',3,5,'2026-01-01','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','aptos_indexer_v1','t3','00000000-0000-0000-0000-0000000000e1',3,9,'2026-02-01','0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','dapper_chain_tx_v1','904','00000000-0000-0000-0000-0000000000e1',4,4,'2024-03-01 00:00+00','0x00000000000000a1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','ufc_studio_history_v1','904','00000000-0000-0000-0000-0000000000e1',4,4,'2024-03-01 00:03+00',NULL),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','flowty_chain_v1','906','00000000-0000-0000-0000-0000000000e1',6,8,'2024-06-01','0x00000000000000a1');

SELECT _assert_eq((SELECT string_agg((x->>'nft_id') || '=' || (x->>'buy_price') || ':' || (x->>'bought_on'), ' ' ORDER BY x->>'nft_id')
                     FROM jsonb_array_elements(get_ufc_aptos_cost_basis('0x00000000000000A1')) x),
  'aptos:t1=12:aptos aptos:t2=7:flow aptos:t4=4:flow', 'C1/C2/C3: own purchases only, latest wins, nothing past a later sale');
SELECT _assert_eq(get_ufc_aptos_cost_basis('0x00000000000000b1')::text, '[]', 'C4: another collector''s purchase is not theirs');
SELECT _assert_eq(get_ufc_aptos_cost_basis('0x00000000000000ff')::text, '[]', 'C4: an unlinked address has none');

INSERT INTO wallet_moments_cache VALUES
  ('0x00000000000000a1','901','9b4824a8-736d-4a96-b450-8dcc0c46b023','101',1,now()),
  ('0x00000000000000c1','777','95f28a17-224a-4025-96ad-adf8a4c63bfd','7:9',1,now()), ('0x00000000000000c2','778','95f28a17-224a-4025-96ad-adf8a4c63bfd','7:9',23,now());
SELECT _assert_eq((SELECT string_agg(serial || ':' || tag || ':' || coalesce(left(holder_address, 4), '-') || ':' || coalesce(nft_id, '-') || ':' || coalesce(last_sale_usd::text, '-'), ' ')
                     FROM get_edition_special_serials('00000000-0000-0000-0000-0000000000e1')),
  '1:#1:0xaa:-:12 50:last_mint:0xbb:-:-', 'S1: the Aptos holder, not the Flow cache; a listed serial is its seller''s');
SELECT _assert_eq((SELECT string_agg(serial || ':' || tag || ':' || coalesce(holder_address, '-') || ':' || coalesce(nft_id, '-'), ' ')
                     FROM get_edition_special_serials('00000000-0000-0000-0000-0000000000e2')),
  '1:#1:0x00000000000000c1:777 23:jersey:0x00000000000000c2:778 60:last_mint:-:-', 'S2: another collection still reads the wallet cache');
DELETE FROM ufc_aptos_census WHERE token_data_id = 't1';
SELECT _assert_eq((SELECT holder_address || ':' || nft_id FROM get_edition_special_serials('00000000-0000-0000-0000-0000000000e1') WHERE serial = 1),
  '0x00000000000000a1:901', 'S2: a UFC serial still on Flow answers from the wallet cache');

INSERT INTO ufc_aptos_census VALUES ('t7','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',7,now(),now()), ('t8','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',8,now(),now()), ('t9','0xc1','00000000-0000-0000-0000-0000000000e1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',9,now(),now());
INSERT INTO sales VALUES
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','dapper_chain_tx_v1','907','00000000-0000-0000-0000-0000000000e1',7,0.01,'2025-03-01','0x00000000000000a1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','aptos_indexer_v1','t8','00000000-0000-0000-0000-0000000000e1',8,0.03,'2026-03-01','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','flowty_chain_v1','909','00000000-0000-0000-0000-0000000000e1',9,20,'2024-06-01','0x00000000000000a1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','dapper_chain_tx_v1','909','00000000-0000-0000-0000-0000000000e1',9,0.01,'2025-06-01','0x00000000000000d1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','flowty_chain_v1','950','00000000-0000-0000-0000-0000000000e1',50,250,'2024-06-01','0x00000000000000d1'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','dapper_chain_tx_v1','950','00000000-0000-0000-0000-0000000000e1',50,0.01,'2025-06-01','0x00000000000000d2');
SELECT _assert_eq((SELECT string_agg((x->>'nft_id') || '=' || (x->>'buy_price'), ' ' ORDER BY x->>'nft_id')
                     FROM jsonb_array_elements(get_ufc_aptos_cost_basis('0x00000000000000a1')) x WHERE x->>'nft_id' ~ 't[789]$'),
  'aptos:t8=0.03', 'C5: a transfer is not a price paid, and ends an earlier one');
SELECT _assert_eq((SELECT last_sale_usd::text FROM get_edition_special_serials('00000000-0000-0000-0000-0000000000e1') WHERE serial = 50), '250', 'C5: nor a last sale');

SELECT '✓ ufc aptos cost basis + special serial invariants pass' AS result;
ROLLBACK;
