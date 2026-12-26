-- DB invariant: the UFC Strike reads over the Aptos change feed. Migration: see the drift-guard registration
-- (__tests__/db-invariants-drift-guard.test.ts); the DDL below is a VERBATIM copy. Claims:
--   R1. a Moment's chain is answered with current=true only while the feed is caught up AND the census complete;
--   R2. the holder is never returned, except UFC Strike's own account, and a Moment it has listed is its own;
--   R3. top owners leave UFC's wallets out, count a listed Moment for its SELLER (short addresses padded), and are
--       empty while the census is incomplete;
--   R4. activity shows sales, today's not-yet-closed sale (estimated), bundles once each, and only live listings;
--       it carries no wallet address; buyers are counted once.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE ufc_aptos_feed_state (id int, caught_up_at timestamptz);
CREATE TABLE ufc_aptos_collections (aptos_collection_id text, edition_id uuid);
CREATE TABLE ufc_aptos_census (token_data_id text, aptos_collection_id text, edition_id uuid, owner_address text, serial_number int);
CREATE TABLE ufc_aptos_listings (listing_address text, token_data_id text, edition_id uuid, serial_number int, kind text,
  price_apt numeric, bundle_price_apt numeric, seller text, listed_at timestamptz);
CREATE TABLE ufc_aptos_market_txs (tx_version bigint, event_at timestamptz, entry_fn text, tokens int, status text, price_apt numeric, buyer text, seller text);
CREATE TABLE ufc_aptos_token_events (tx_version bigint, event_index bigint, event_at timestamptz, entry_fn text, token_data_id text,
  edition_id uuid, serial_number int, to_address text);
CREATE TABLE apt_usd_daily (day date, usd numeric);
CREATE TABLE sales (collection_id uuid, source text, sold_at timestamptz, edition_id uuid, serial_number int, price_usd numeric, buyer_address text, seller_address text);
CREATE TABLE editions (id uuid, external_id text, player_name text, set_name text);
CREATE TABLE t_complete (ok boolean);
INSERT INTO t_complete VALUES (true);
CREATE FUNCTION ufc_aptos_census_is_complete() RETURNS boolean LANGUAGE sql STABLE AS 'SELECT ok FROM t_complete';

-- >>> BEGIN verbatim ufc_aptos_feed_is_current (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.ufc_aptos_feed_is_current()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM ufc_aptos_feed_state f WHERE f.id = 1 AND f.caught_up_at > now() - interval '30 minutes')
     AND ufc_aptos_census_is_complete()
$function$;
-- <<< END verbatim ufc_aptos_feed_is_current <<<

-- >>> BEGIN verbatim get_ufc_moment_chain (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_ufc_moment_chain(p_edition_id uuid, p_serial integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- current=false: the caller must ask the chain instead; found is then not an answer.
  WITH hit AS (
    SELECT c.token_data_id, c.aptos_collection_id,
           coalesce((SELECT '0x' || lpad(substr(l.seller, 3), 64, '0') FROM ufc_aptos_listings l
                      WHERE l.token_data_id = c.token_data_id AND l.listing_address = c.owner_address
                        AND l.seller LIKE '0x%' LIMIT 1), c.owner_address) AS holder
      FROM ufc_aptos_collections k
      JOIN ufc_aptos_census c ON c.aptos_collection_id = k.aptos_collection_id
     WHERE k.edition_id = p_edition_id AND c.serial_number = p_serial
     LIMIT 1)
  SELECT jsonb_build_object(
    'mapped', EXISTS (SELECT 1 FROM ufc_aptos_collections k WHERE k.edition_id = p_edition_id),
    'current', ufc_aptos_feed_is_current(),
    'token_data_id', (SELECT token_data_id FROM hit),
    'aptos_collection_id', (SELECT aptos_collection_id FROM hit),
    -- only UFC Strike's own account is ever named; any other holder is internal
    'ufc_wallet', (SELECT holder FROM hit WHERE holder = '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'))
$function$;
-- <<< END verbatim get_ufc_moment_chain <<<

-- >>> BEGIN verbatim get_ufc_edition_top_owners (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_ufc_edition_top_owners(p_edition_id uuid, p_limit integer DEFAULT 10)
 RETURNS TABLE(owner_address text, moment_count integer, low_serial integer, total_holders integer, total_moments integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH held AS (
    SELECT coalesce(l.seller, c.owner_address) AS holder, c.serial_number
      FROM ufc_aptos_collections k
      JOIN ufc_aptos_census c ON c.aptos_collection_id = k.aptos_collection_id
      LEFT JOIN LATERAL (
        SELECT '0x' || lpad(substr(x.seller, 3), 64, '0') AS seller FROM ufc_aptos_listings x
         WHERE x.token_data_id = c.token_data_id AND x.listing_address = c.owner_address AND x.seller LIKE '0x%'
         LIMIT 1) l ON true
     WHERE k.edition_id = p_edition_id AND ufc_aptos_census_is_complete()),
  per AS (
    SELECT h.holder, count(*)::int AS n, min(h.serial_number)::int AS low
      FROM held h
     WHERE h.holder <> '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'  -- UFC Strike's own account (the one that mints)
     GROUP BY h.holder)
  SELECT p.holder, p.n, p.low, (count(*) OVER ())::int, (sum(p.n) OVER ())::int
    FROM per p
   ORDER BY p.n DESC, p.low ASC NULLS LAST, p.holder
   LIMIT greatest(1, least(coalesce(p_limit, 10), 25))
$function$;
-- <<< END verbatim get_ufc_edition_top_owners <<<

-- >>> BEGIN verbatim get_ufc_aptos_activity (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_ufc_aptos_activity(p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH k AS (SELECT greatest(1, least(coalesce(p_limit, 12), 30)) AS n, '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AS ufc,
                    (SELECT d.usd FROM apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1) AS apt_usd),
  month AS MATERIALIZED (
    SELECT s.sold_at, s.edition_id, s.serial_number, s.price_usd, s.buyer_address, s.seller_address
      FROM sales s, k
     WHERE s.collection_id = k.ufc AND s.source = 'aptos_indexer_v1' AND s.sold_at > now() - interval '30 days'),
  open_day AS (
    -- sold today: priced at the latest APT close until the day's own close arrives
    SELECT m.event_at, m.tx_version, m.price_apt, m.buyer, m.seller
      FROM ufc_aptos_market_txs m WHERE m.status = 'await_close' AND m.price_apt > 0),
  ev AS (
    (SELECT 'sale'::text AS kind, s.sold_at AS at, 1 AS moments, s.edition_id, s.serial_number, s.price_usd, false AS estimated
       FROM month s WHERE s.price_usd > 0 ORDER BY s.sold_at DESC LIMIT (SELECT n FROM k))
    UNION ALL
    SELECT 'sale', o.event_at, 1, e.edition_id, e.serial_number, round(o.price_apt * k.apt_usd, 2), true
      FROM open_day o CROSS JOIN k
      JOIN LATERAL (SELECT t.edition_id, t.serial_number FROM ufc_aptos_token_events t
                     WHERE t.tx_version = o.tx_version ORDER BY t.event_index LIMIT 1) e ON true
    UNION ALL
    (SELECT 'bundle_sale', m.event_at, m.tokens, NULL::uuid, NULL::int,
            round(m.price_apt * coalesce((SELECT d.usd FROM apt_usd_daily d WHERE d.day = (m.event_at AT TIME ZONE 'UTC')::date AND d.usd > 0), k.apt_usd), 2),
            NOT EXISTS (SELECT 1 FROM apt_usd_daily d WHERE d.day = (m.event_at AT TIME ZONE 'UTC')::date AND d.usd > 0)
       FROM ufc_aptos_market_txs m, k
      WHERE m.entry_fn = 'bundles::buy_bundle' AND m.price_apt > 0 AND m.event_at > now() - interval '30 days'
      ORDER BY m.event_at DESC LIMIT (SELECT n FROM k))
    UNION ALL
    -- still listed only: a Moment sold or unlisted since is not news
    (SELECT CASE WHEN l.kind = 'bundle' THEN 'bundle_listing' ELSE 'listing' END, max(l.listed_at), count(*)::int,
            CASE WHEN l.kind = 'single' THEN max(l.edition_id::text)::uuid END, CASE WHEN l.kind = 'single' THEN max(l.serial_number) END,
            round(max(coalesce(l.price_apt, l.bundle_price_apt)) * k.apt_usd, 2), true
       FROM ufc_aptos_listings l, k
      WHERE l.listed_at > now() - interval '30 days'
      GROUP BY l.listing_address, l.kind, k.apt_usd
      ORDER BY 2 DESC LIMIT (SELECT n FROM k))),
  shown AS (SELECT ev.* FROM ev WHERE ev.price_usd > 0 ORDER BY ev.at DESC LIMIT (SELECT n FROM k))
  SELECT jsonb_build_object(
    'as_of', (SELECT f.caught_up_at FROM ufc_aptos_feed_state f WHERE f.id = 1),
    'current', coalesce((SELECT f.caught_up_at > now() - interval '30 minutes' FROM ufc_aptos_feed_state f WHERE f.id = 1), false),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'kind', v.kind, 'at', v.at, 'moments', v.moments, 'serial', v.serial_number, 'price_usd', v.price_usd, 'estimated', v.estimated,
        'edition_key', e.external_id, 'player', e.player_name, 'set_name', e.set_name)
        ORDER BY v.at DESC) FROM shown v LEFT JOIN editions e ON e.id = v.edition_id), '[]'::jsonb),
    'sales_30d', (SELECT count(*) FROM month) + (SELECT count(*) FROM open_day),
    'volume_30d_usd', round(coalesce((SELECT sum(price_usd) FROM month), 0)
                      + coalesce((SELECT sum(o.price_apt) FROM open_day o), 0) * (SELECT apt_usd FROM k), 2),
    'buyers_30d', (SELECT count(DISTINCT b) FROM (SELECT buyer_address b FROM month UNION SELECT buyer FROM open_day) z WHERE b IS NOT NULL),
    -- Flow -> Aptos: the issuer mints the same serial to the owner (never counted when it mints to itself)
    'migrated_7d', (SELECT count(DISTINCT t.token_data_id) FROM ufc_aptos_token_events t
                     WHERE t.event_at > now() - interval '7 days' AND t.entry_fn = 'issuer::mint_for'
                       AND t.to_address <> '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'))
    FROM k
$function$;
-- <<< END verbatim get_ufc_aptos_activity <<<

INSERT INTO ufc_aptos_feed_state VALUES (1, now());
INSERT INTO editions VALUES ('00000000-0000-0000-0000-0000000000e1', '101', 'Test Fighter', 'Test Set');
INSERT INTO ufc_aptos_collections VALUES ('0xc1', '00000000-0000-0000-0000-0000000000e1');
-- serials: 1 and 2 collector A (2 is listed), 3 collector B, 4 UFC Strike's own account, 5 listed BY it, 6 a collector's own
INSERT INTO ufc_aptos_census VALUES
  ('t1','0xc1','00000000-0000-0000-0000-0000000000e1','0x000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',1), ('t2','0xc1','00000000-0000-0000-0000-0000000000e1','0x1111111111111111111111111111111111111111111111111111111111111111',2),
  ('t3','0xc1','00000000-0000-0000-0000-0000000000e1','0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',3), ('t4','0xc1','00000000-0000-0000-0000-0000000000e1','0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb',4),
  ('t5','0xc1','00000000-0000-0000-0000-0000000000e1','0x2222222222222222222222222222222222222222222222222222222222222222',5);
INSERT INTO ufc_aptos_listings VALUES
  ('0x1111111111111111111111111111111111111111111111111111111111111111','t2','00000000-0000-0000-0000-0000000000e1',2,'single',10,NULL,'0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now() - interval '1 hour'),
  ('0x2222222222222222222222222222222222222222222222222222222222222222','t5','00000000-0000-0000-0000-0000000000e1',5,'single',20,NULL,'0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb', now() - interval '2 hours'),
  ('0x3333333333333333333333333333333333333333333333333333333333333333','t8','00000000-0000-0000-0000-0000000000e1',8,'bundle',NULL,50,'0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', now() - interval '3 hours'),
  ('0x3333333333333333333333333333333333333333333333333333333333333333','t9','00000000-0000-0000-0000-0000000000e1',9,'bundle',NULL,50,'0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', now() - interval '3 hours');

SELECT _assert_eq((get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 3) - 'aptos_collection_id')::text,
  '{"mapped": true, "current": true, "ufc_wallet": null, "token_data_id": "t3"}', 'R1/R2: on Aptos, the collector is not named');
SELECT _assert_eq(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 4)->>'ufc_wallet', '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb', 'R2: UFC Strike''s own account is named');
SELECT _assert_eq(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 5)->>'ufc_wallet', '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb', 'R2: a Moment it has listed is still its own');
SELECT _assert(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 99)->>'token_data_id' IS NULL, 'R1: a serial that never moved is absent');
SELECT _assert_eq(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000ff', 1)->>'mapped', 'false', 'R1: an unmapped edition says so');

SELECT _assert_eq((SELECT string_agg(left(owner_address, 6) || ':' || moment_count || ':' || low_serial || ':' || total_holders || ':' || total_moments, ' ')
                     FROM get_ufc_edition_top_owners('00000000-0000-0000-0000-0000000000e1', 10)),
  '0x000a:2:1:2:3 0xbbbb:1:3:2:3', 'R3: UFC out, the listed Moment is its seller''s, totals exact');

-- 2026-12-24: the big Rarible seller we had named "UFC Strike store" is a dealer. He ranks, and is never named as UFC.
INSERT INTO ufc_aptos_census SELECT 'd' || g, '0xc1', '00000000-0000-0000-0000-0000000000e1', '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f', 20 + g FROM generate_series(1, 5) g;
SELECT _assert_eq((SELECT left(owner_address, 6) || ':' || moment_count || ':' || total_holders || ':' || total_moments FROM get_ufc_edition_top_owners('00000000-0000-0000-0000-0000000000e1', 1)), '0x8a94:5:3:8', 'R5: the dealer ranks like any collector');
SELECT _assert(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 21)->>'ufc_wallet' IS NULL, 'R5: and is not named as UFC Strike');
DELETE FROM ufc_aptos_census WHERE token_data_id LIKE 'd%';

-- The one closed day is the UTC day of the 25-hour-old bundle sale below, not "UTC yesterday": between 00:00 and
-- 01:00 UTC that sale falls on the day BEFORE yesterday, lost its close, and this file failed on every run in that
-- hour (CI on main, 2026-12-25 4:10 PM PT). The 30-minute-old sale is always on a later UTC day, so it never has one.
INSERT INTO apt_usd_daily VALUES (((now() - interval '25 hours') AT TIME ZONE 'UTC')::date, 2);
INSERT INTO sales VALUES
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','aptos_indexer_v1', now() - interval '26 hours','00000000-0000-0000-0000-0000000000e1',7,14,'0x000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','aptos_indexer_v1', now() - interval '27 hours','00000000-0000-0000-0000-0000000000e1',6,16,'0x000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
  ('9b4824a8-736d-4a96-b450-8dcc0c46b023','ufcstrike', now() - interval '27 hours','00000000-0000-0000-0000-0000000000e1',6,999,'0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
INSERT INTO ufc_aptos_market_txs VALUES (50, now() - interval '30 minutes', 'marketplace::buy', 1, 'await_close', 5, '0x000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
  (51, now() - interval '25 hours', 'bundles::buy_bundle', 22, 'skipped', 100, '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb');
INSERT INTO ufc_aptos_token_events VALUES (50, 1, now() - interval '30 minutes', 'marketplace::buy', 't3', '00000000-0000-0000-0000-0000000000e1', 3, '0x000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  (40, 1, now() - interval '2 days', 'issuer::mint_for', 't1', '00000000-0000-0000-0000-0000000000e1', 1, '0x000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  (41, 1, now() - interval '2 days', 'issuer::mint_for', 't4', '00000000-0000-0000-0000-0000000000e1', 4, '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb');

SELECT _assert(get_ufc_aptos_activity(12)::text !~ 'from_store', 'R5: no seller is called the store');
SELECT _assert_eq((SELECT string_agg((e->>'kind') || ':' || (e->>'moments') || ':' || (e->>'price_usd') || ':' || (e->>'estimated'), ' ' ORDER BY o)
                     FROM jsonb_array_elements(get_ufc_aptos_activity(12)->'events') WITH ORDINALITY z(e, o)),
  'sale:1:10.00:true listing:1:20.00:true listing:1:40.00:true bundle_listing:2:100.00:true bundle_sale:22:200.00:false sale:1:14:false sale:1:16:false',
  'R4: newest first, bundles once each, today''s sale estimated');
SELECT _assert_eq((get_ufc_aptos_activity(12) - 'events' - 'as_of')::text,
  '{"current": true, "sales_30d": 3, "buyers_30d": 1, "migrated_7d": 1, "volume_30d_usd": 40.00}', 'R4: 30-day facts');
SELECT _assert(get_ufc_aptos_activity(12)::text !~ '0x[0-9a-f]{20}', 'R4: no wallet address is returned');

UPDATE ufc_aptos_feed_state SET caught_up_at = now() - interval '2 hours';
SELECT _assert_eq(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 3)->>'current', 'false', 'R1: a feed two hours behind is not current');
UPDATE ufc_aptos_feed_state SET caught_up_at = now();
UPDATE t_complete SET ok = false;
SELECT _assert_eq(get_ufc_moment_chain('00000000-0000-0000-0000-0000000000e1', 3)->>'current', 'false', 'R1: an incomplete census is not current');
SELECT _assert_eq((SELECT count(*)::text FROM get_ufc_edition_top_owners('00000000-0000-0000-0000-0000000000e1', 10)), '0', 'R3: an incomplete census ranks nobody');

SELECT '✓ ufc_aptos_reads invariants pass' AS result;
ROLLBACK;
