-- audit_20261224_ufc_aptos_reads_from_the_feed
--
-- What the UFC Aptos change feed (20261224165949) makes possible, plus one alert that could never fire.
--   edition_live_ask            + UFC arm: UFC edition pages offer "lowest ask drops to / below" and "ask is N% below
--                               FMV", and this function had no UFC source, so neither could ever trigger. The arm is the
--                               edition page's own ask (v_ufc_aptos_edition_floor), listings checked within 48 h.
--                               0 rows in fmv_alerts today: nobody missed one. TS twin: lib/asks/edition-live-ask.ts.
--   ufc_aptos_feed_is_current   the census is complete AND the feed caught up in the last 30 minutes.
--   get_ufc_moment_chain        does this edition + serial live on Aptos (never the holder, except UFC's own wallets).
--   get_ufc_edition_top_owners  exact holders of one edition; UFC's own wallets out, a listed Moment counts for its
--                               seller; no rows while the census is stale.
--   get_ufc_aptos_activity      latest sales, bundles and live listings, plus 30-day sales / buyers and 7-day migration.
-- Approved by Trevor 2026-12-24 ("Do it all").
--
-- anon-exec: unchanged (edition_live_ask) -- CREATE OR REPLACE of an existing fn; ACL preserved.
-- The four new functions are service_role only (REVOKE below).
--
-- Revert: DROP the four get_ufc_* / ufc_aptos_feed_is_current functions and the index below; re-run
-- 20261020041750 for edition_live_ask.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.edition_live_ask(p_collection_id uuid, p_edition_key text)
 RETURNS TABLE(ask numeric, source text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- The LIVE low ask of ONE edition: what a buyer would pay now. The SQL twin of
  -- lib/asks/edition-live-ask.ts (resolveLiveAsks); keep the two rules identical.
  --   priority 1: allday_edition_floor_ask (ghost listings excluded) / candy_listing_floor.confirmed_floor_usd
  --               / panini_market_board.low_ask_usd (Panini: lowest ask re-confirmed in 7 d; 2026-10-19)
  --               / v_ufc_aptos_edition_floor.floor_usd (UFC: cheapest single ask on Aptos, listings
  --                 checked within 48 h; 2026-12-24)
  --   priority 2: edition_offers.low_ask last SEEN (low_ask_confirmed_at) within 7 days
  --   priority 3: badge_editions.low_ask updated within 7 days
  -- An ask is returned only when the edition has an FMV and the ask is <= 3x it
  -- (the estate's disconnected-ask multiple). No row = no usable ask, never 0.
  WITH ed AS (
    SELECT e.id FROM public.editions e
     WHERE e.collection_id = p_collection_id AND e.external_id = p_edition_key
     LIMIT 1
  ), fmv AS (
    SELECT f.fmv_usd FROM public.edition_fmv_current f JOIN ed ON f.edition_id = ed.id
     WHERE f.fmv_usd > 0
  ), cand AS (
    -- A SCALAR edition id, not a JOIN: the planner pushes it into both floor
    -- views (DISTINCT ON / GROUP BY edition_id) instead of materialising every
    -- open listing first (2026-10-19: ~10k buffers / 70 ms per call -> ~1.2k).
    SELECT a.floor_ask AS ask, 'allday_floor'::text AS source, 1 AS pri
      FROM public.allday_edition_floor_ask a WHERE a.edition_id = (SELECT ed.id FROM ed)
    UNION ALL
    SELECT c.confirmed_floor_usd, 'candy_confirmed_floor', 1
      FROM public.candy_listing_floor c WHERE c.edition_id = (SELECT ed.id FROM ed)
    UNION ALL
    SELECT m.low_ask_usd, 'panini_confirmed_ask', 1
      FROM public.panini_market_board m
     WHERE m.external_id = p_edition_key
       AND EXISTS (SELECT 1 FROM public.collections pc
                    WHERE pc.id = p_collection_id AND pc.slug = 'panini_blockchain')
    UNION ALL
    SELECT u.floor_usd, 'ufc_aptos_floor', 1
      FROM public.v_ufc_aptos_edition_floor u
     WHERE u.edition_id = (SELECT ed.id FROM ed) AND u.checked_at > now() - interval '48 hours'
    UNION ALL
    SELECT o.low_ask, 'edition_offers', 2
      FROM public.edition_offers o
     WHERE o.collection_id = p_collection_id AND o.external_id = p_edition_key
       AND o.low_ask_confirmed_at > now() - interval '7 days'
    UNION ALL
    SELECT b.low_ask, 'badge_editions', 3
      FROM public.badge_editions b
     WHERE b.collection_id = p_collection_id AND b.external_id = p_edition_key
       AND b.updated_at > now() - interval '7 days'
  )
  SELECT cand.ask, cand.source
    FROM cand CROSS JOIN fmv
   WHERE cand.ask > 0 AND cand.ask <= fmv.fmv_usd * 3
   ORDER BY cand.pri, cand.ask
   LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.ufc_aptos_feed_is_current()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM ufc_aptos_feed_state f WHERE f.id = 1 AND f.caught_up_at > now() - interval '30 minutes')
     AND ufc_aptos_census_is_complete()
$function$;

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
    -- only UFC's own two wallets are ever named; any other holder is internal
    'ufc_wallet', (SELECT holder FROM hit WHERE holder IN (
        '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',
        '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')))
$function$;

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
     WHERE h.holder NOT IN ('0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',
                            '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')
     GROUP BY h.holder)
  SELECT p.holder, p.n, p.low, (count(*) OVER ())::int, (sum(p.n) OVER ())::int
    FROM per p
   ORDER BY p.n DESC, p.low ASC NULLS LAST, p.holder
   LIMIT greatest(1, least(coalesce(p_limit, 10), 25))
$function$;

CREATE OR REPLACE FUNCTION public.get_ufc_aptos_activity(p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH k AS (SELECT greatest(1, least(coalesce(p_limit, 12), 30)) AS n, '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AS ufc,
                    '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f'::text AS store,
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
    (SELECT 'sale'::text AS kind, s.sold_at AS at, 1 AS moments, s.edition_id, s.serial_number, s.price_usd, false AS estimated,
            s.seller_address = k.store AS from_store
       FROM month s, k WHERE s.price_usd > 0 ORDER BY s.sold_at DESC LIMIT (SELECT n FROM k))
    UNION ALL
    SELECT 'sale', o.event_at, 1, e.edition_id, e.serial_number, round(o.price_apt * k.apt_usd, 2), true, o.seller = k.store
      FROM open_day o CROSS JOIN k
      JOIN LATERAL (SELECT t.edition_id, t.serial_number FROM ufc_aptos_token_events t
                     WHERE t.tx_version = o.tx_version ORDER BY t.event_index LIMIT 1) e ON true
    UNION ALL
    (SELECT 'bundle_sale', m.event_at, m.tokens, NULL::uuid, NULL::int,
            round(m.price_apt * coalesce((SELECT d.usd FROM apt_usd_daily d WHERE d.day = (m.event_at AT TIME ZONE 'UTC')::date AND d.usd > 0), k.apt_usd), 2),
            NOT EXISTS (SELECT 1 FROM apt_usd_daily d WHERE d.day = (m.event_at AT TIME ZONE 'UTC')::date AND d.usd > 0), m.seller = k.store
       FROM ufc_aptos_market_txs m, k
      WHERE m.entry_fn = 'bundles::buy_bundle' AND m.price_apt > 0 AND m.event_at > now() - interval '30 days'
      ORDER BY m.event_at DESC LIMIT (SELECT n FROM k))
    UNION ALL
    -- still listed only: a Moment sold or unlisted since is not news
    (SELECT CASE WHEN l.kind = 'bundle' THEN 'bundle_listing' ELSE 'listing' END, max(l.listed_at), count(*)::int,
            CASE WHEN l.kind = 'single' THEN max(l.edition_id::text)::uuid END, CASE WHEN l.kind = 'single' THEN max(l.serial_number) END,
            round(max(coalesce(l.price_apt, l.bundle_price_apt)) * k.apt_usd, 2), true,
            bool_or('0x' || lpad(substr(l.seller, 3), 64, '0') = k.store)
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
        'from_store', coalesce(v.from_store, false), 'edition_key', e.external_id, 'player', e.player_name, 'set_name', e.set_name)
        ORDER BY v.at DESC) FROM shown v LEFT JOIN editions e ON e.id = v.edition_id), '[]'::jsonb),
    'sales_30d', (SELECT count(*) FROM month) + (SELECT count(*) FROM open_day),
    'volume_30d_usd', round(coalesce((SELECT sum(price_usd) FROM month), 0)
                      + coalesce((SELECT sum(o.price_apt) FROM open_day o), 0) * (SELECT apt_usd FROM k), 2),
    'buyers_30d', (SELECT count(DISTINCT b) FROM (SELECT buyer_address b FROM month UNION SELECT buyer FROM open_day) z WHERE b IS NOT NULL),
    -- Flow -> Aptos: the issuer mints the same serial to the owner (never counted when it mints to itself)
    'migrated_7d', (SELECT count(DISTINCT t.token_data_id) FROM ufc_aptos_token_events t, k
                     WHERE t.event_at > now() - interval '7 days' AND t.entry_fn = 'issuer::mint_for'
                       AND t.to_address NOT IN (k.store, '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb')))
    FROM k
$function$;

REVOKE EXECUTE ON FUNCTION public.ufc_aptos_feed_is_current() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_ufc_moment_chain(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_ufc_edition_top_owners(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_ufc_aptos_activity(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ufc_aptos_feed_is_current() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ufc_moment_chain(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ufc_edition_top_owners(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ufc_aptos_activity(integer) TO service_role;

CREATE INDEX IF NOT EXISTS ufc_aptos_census_coll_serial_idx ON public.ufc_aptos_census (aptos_collection_id, serial_number);
