-- DB invariant: get_ufc_set_progress + get_ufc_aptos_bundles (2026-12-24). Migration: see the drift-guard registration
-- (__tests__/db-invariants-drift-guard.test.ts); the DDL below is a VERBATIM copy. Claims:
--   P1. a set names each edition the collector lacks, cheapest ask first, and none he holds on Flow or Aptos;
--   P2. no live ask is null, never 0; a listings book older than 48 h prices nothing and says asksCurrent=false;
--   P3. counts and the FMV estimate are what they were before `missing` was added;
--   B1. a bundle carries every Moment inside and the sum of its singles; a Moment with no single ask is counted as such;
--   B2. bundles that undercut their singles come first, and no wallet address but the listing's own is returned.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE sets (id uuid, name text, tier text, collection_id uuid);
CREATE TABLE editions (id uuid, external_id text, collection_id uuid, set_id uuid, player_name text, set_name text, tier text, thumbnail_url text);
CREATE TABLE wallet_moments_cache (wallet_address text, collection_id uuid, edition_key text);
CREATE TABLE ufc_aptos_wallet_links (flow_address text, aptos_address text);
CREATE TABLE edition_fmv_current (edition_id uuid, collection_id uuid, fmv_usd numeric);
CREATE TABLE v_ufc_aptos_edition_floor (edition_id uuid, floor_usd numeric, checked_at timestamptz);
CREATE TABLE apt_usd_daily (day date, usd numeric);
CREATE TABLE ufc_aptos_listings (listing_address text, edition_id uuid, serial_number int, kind text, price_apt numeric, bundle_price_apt numeric, seller text, listed_at timestamptz, last_checked_at timestamptz);
CREATE TABLE t_held (acct text, edition_id uuid);
CREATE FUNCTION ufc_aptos_held_by(p text[]) RETURNS TABLE(aptos_address text, edition_id uuid) LANGUAGE sql STABLE AS 'SELECT acct, edition_id FROM t_held WHERE acct = ANY (p)';

-- >>> BEGIN verbatim get_ufc_set_progress (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_ufc_set_progress(p_wallet text, p_collection_id uuid DEFAULT '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
WITH owned_editions AS (
  SELECT DISTINCT e.id AS edition_id, e.set_id
  FROM wallet_moments_cache wmc
  JOIN editions e ON e.collection_id = wmc.collection_id AND e.external_id = wmc.edition_key
  WHERE wmc.wallet_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END
    AND wmc.collection_id = p_collection_id
    AND e.set_id IS NOT NULL
  UNION
  -- 2026-11-26: UFC Strike lives on Flow AND Aptos. Moments a collector holds on Aptos count
  -- toward his sets: through the wallets linked to this Flow address, or directly when the
  -- address searched IS an Aptos account. Aptos holdings are UFC-only, so this arm adds
  -- nothing for any other collection id.
  -- 2026-12-24: read from the holder census (ufc_aptos_held_by), listed Moments included.
  SELECT DISTINCT e.id AS edition_id, e.set_id
  FROM ufc_aptos_held_by(ARRAY(
         SELECT CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END
         UNION
         SELECT l.aptos_address FROM ufc_aptos_wallet_links l
          WHERE l.flow_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END)) h
  JOIN editions e ON e.id = h.edition_id
  WHERE e.collection_id = p_collection_id
    AND e.set_id IS NOT NULL
),
universe AS (
  SELECT DISTINCT e.id AS edition_id, e.set_id, e.external_id, e.player_name, e.tier::text AS tier, e.thumbnail_url
  FROM editions e
  WHERE e.collection_id = p_collection_id AND e.set_id IS NOT NULL
),
edition_fmv AS (
  -- 2026-11-10: the CURRENT price per edition (edition_fmv_current), not the latest
  -- non-null snapshot: a price the engine has withdrawn must not price a missing piece.
  SELECT edition_id, fmv_usd
  FROM edition_fmv_current
  WHERE collection_id = p_collection_id AND fmv_usd IS NOT NULL
),
asks AS MATERIALIZED (
  -- 2026-12-24: the cheapest live single ask on Aptos; a book older than 48 h is not live.
  SELECT f.edition_id, f.floor_usd
  FROM v_ufc_aptos_edition_floor f
  WHERE f.floor_usd > 0 AND f.checked_at > now() - interval '48 hours'
),
set_stats AS (
  SELECT
    s.id AS set_id, s.name AS set_name, s.tier::text AS set_tier,
    COUNT(DISTINCT u.edition_id) AS total_editions,
    COUNT(DISTINCT oe.edition_id) AS owned_editions,
    COALESCE(SUM(CASE WHEN oe.edition_id IS NULL THEN ef.fmv_usd ELSE 0 END), 0)::numeric(12,2) AS estimated_cost,
    COALESCE(jsonb_agg(jsonb_build_object(
      'editionKey', u.external_id, 'playerName', u.player_name, 'tier', u.tier,
      'fmvUsd', ef.fmv_usd, 'lowAskUsd', a.floor_usd, 'thumbnailUrl', u.thumbnail_url)
      ORDER BY a.floor_usd NULLS LAST, u.external_id) FILTER (WHERE oe.edition_id IS NULL), '[]'::jsonb) AS missing
  FROM sets s
  JOIN universe u ON u.set_id = s.id
  LEFT JOIN owned_editions oe ON oe.edition_id = u.edition_id
  LEFT JOIN edition_fmv ef ON ef.edition_id = u.edition_id
  LEFT JOIN asks a ON a.edition_id = u.edition_id
  WHERE s.collection_id = p_collection_id
  GROUP BY s.id, s.name, s.tier
)
SELECT jsonb_build_object(
  'wallet', p_wallet,
  'collection', 'ufc_strike',
  'totalSets', COUNT(*),
  'completeSets', COUNT(*) FILTER (WHERE ss.owned_editions = ss.total_editions AND ss.total_editions > 0),
  'inProgressSets', COUNT(*) FILTER (WHERE ss.owned_editions > 0 AND ss.owned_editions < ss.total_editions),
  'notStartedSets', COUNT(*) FILTER (WHERE ss.owned_editions = 0),
  'generatedAt', now(),
  -- false: no live book at all, so an absent ask means "not known", never "not listed"
  'asksCurrent', EXISTS (SELECT 1 FROM asks),
  'sets', jsonb_agg(jsonb_build_object(
    'setId', ss.set_id, 'setName', ss.set_name, 'setTier', ss.set_tier,
    'totalPlays', ss.total_editions, 'ownedPlays', ss.owned_editions,
    'missingPlays', ss.total_editions - ss.owned_editions,
    'completionPct', ROUND(100.0 * ss.owned_editions::numeric / NULLIF(ss.total_editions, 0), 1),
    'estimatedCostToComplete', ss.estimated_cost,
    'missing', ss.missing
  ) ORDER BY ss.owned_editions::numeric / NULLIF(ss.total_editions, 0) DESC NULLS LAST, ss.set_name)
)
FROM set_stats ss;
$function$;
-- <<< END verbatim get_ufc_set_progress <<<

-- >>> BEGIN verbatim get_ufc_aptos_bundles (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_ufc_aptos_bundles()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH px AS (SELECT d.usd FROM apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1),
  book AS (SELECT max(l.last_checked_at) AS checked_at FROM ufc_aptos_listings l),
  item AS (
    SELECT l.listing_address, l.bundle_price_apt, l.listed_at, l.seller, l.serial_number, e.external_id, e.player_name, e.set_name,
           e.tier::text AS tier, CASE WHEN f.floor_usd > 0 THEN f.floor_usd END AS single_usd
      FROM ufc_aptos_listings l
      LEFT JOIN editions e ON e.id = l.edition_id
      LEFT JOIN v_ufc_aptos_edition_floor f ON f.edition_id = l.edition_id
     WHERE l.kind = 'bundle'),
  b AS (
    SELECT i.listing_address, round(max(i.bundle_price_apt) * (SELECT usd FROM px), 2) AS price_usd, max(i.bundle_price_apt) AS price_apt,
           count(*)::int AS moments, count(i.single_usd)::int AS with_single, round(sum(i.single_usd), 2) AS singles_usd,
           max(i.listed_at) AS listed_at,
           bool_or('0x' || lpad(substr(i.seller, 3), 64, '0') = '0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f') AS from_store,
           jsonb_agg(jsonb_build_object('edition_key', i.external_id, 'player', i.player_name, 'set_name', i.set_name, 'tier', i.tier,
             'serial', i.serial_number, 'single_usd', i.single_usd) ORDER BY i.single_usd DESC NULLS LAST, i.external_id, i.serial_number) AS items
      FROM item i GROUP BY i.listing_address)
  SELECT jsonb_build_object(
    'checked_at', (SELECT checked_at FROM book),
    'current', coalesce((SELECT checked_at > now() - interval '48 hours' FROM book), false),
    'bundles', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'listing', b.listing_address, 'price_usd', b.price_usd, 'price_apt', b.price_apt, 'moments', b.moments,
        'with_single', b.with_single, 'singles_usd', b.singles_usd, 'listed_at', b.listed_at, 'from_store', coalesce(b.from_store, false), 'items', b.items)
        ORDER BY (b.with_single = b.moments) DESC, b.price_usd / nullif(b.singles_usd, 0) NULLS LAST, b.listing_address)
      FROM (SELECT * FROM b WHERE b.price_usd > 0 ORDER BY b.price_usd / nullif(b.singles_usd, 0) NULLS LAST LIMIT 20) b), '[]'::jsonb))
$function$;
-- <<< END verbatim get_ufc_aptos_bundles <<<

INSERT INTO sets VALUES ('00000000-0000-0000-0000-0000000000a1','UFC 249 KO TKO','CHAMPION','9b4824a8-736d-4a96-b450-8dcc0c46b023'), ('00000000-0000-0000-0000-0000000000a2','UFC 1','COMMON','9b4824a8-736d-4a96-b450-8dcc0c46b023');
INSERT INTO editions VALUES
  ('00000000-0000-0000-0000-0000000000e1','K1','9b4824a8-736d-4a96-b450-8dcc0c46b023','00000000-0000-0000-0000-0000000000a1','Fighter One','UFC 249 KO TKO','CHAMPION','t1'), ('00000000-0000-0000-0000-0000000000e2','K2','9b4824a8-736d-4a96-b450-8dcc0c46b023','00000000-0000-0000-0000-0000000000a1','Fighter Two','UFC 249 KO TKO','CHAMPION','t2'),
  ('00000000-0000-0000-0000-0000000000e3','K3','9b4824a8-736d-4a96-b450-8dcc0c46b023','00000000-0000-0000-0000-0000000000a1','Fighter Three','UFC 249 KO TKO','CHAMPION',NULL), ('00000000-0000-0000-0000-0000000000e4','K4','9b4824a8-736d-4a96-b450-8dcc0c46b023','00000000-0000-0000-0000-0000000000a1','Fighter Four','UFC 249 KO TKO','CHAMPION',NULL),
  ('00000000-0000-0000-0000-0000000000e5','K5','9b4824a8-736d-4a96-b450-8dcc0c46b023','00000000-0000-0000-0000-0000000000a2','Fighter Five','UFC 1','COMMON',NULL);
INSERT INTO wallet_moments_cache VALUES ('0xf1','9b4824a8-736d-4a96-b450-8dcc0c46b023','K1');
INSERT INTO ufc_aptos_wallet_links VALUES ('0xf1','0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
INSERT INTO t_held VALUES ('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','00000000-0000-0000-0000-0000000000e2');
INSERT INTO edition_fmv_current VALUES ('00000000-0000-0000-0000-0000000000e3','9b4824a8-736d-4a96-b450-8dcc0c46b023',10), ('00000000-0000-0000-0000-0000000000e4','9b4824a8-736d-4a96-b450-8dcc0c46b023',20), ('00000000-0000-0000-0000-0000000000e5','9b4824a8-736d-4a96-b450-8dcc0c46b023',1);
INSERT INTO v_ufc_aptos_edition_floor VALUES ('00000000-0000-0000-0000-0000000000e4',22.5,now() - interval '3 hours'), ('00000000-0000-0000-0000-0000000000e5',1.36,now() - interval '3 hours'), ('00000000-0000-0000-0000-0000000000e3',NULL,now() - interval '3 hours');

SELECT _assert_eq((SELECT string_agg((x->>'editionKey') || ':' || coalesce(x->>'lowAskUsd','-') || ':' || (x->>'fmvUsd'), ' ' ORDER BY o)
                     FROM jsonb_array_elements(get_ufc_set_progress('0xF1')->'sets') s, jsonb_array_elements(s->'missing') WITH ORDINALITY z(x,o)
                    WHERE s->>'setName' = 'UFC 249 KO TKO'), 'K4:22.5:20 K3:-:10', 'P1/P2: the two he lacks, the listed one first');
SELECT _assert_eq((get_ufc_set_progress('0xF1') - 'sets' - 'generatedAt')::text,
  '{"wallet": "0xF1", "totalSets": 2, "collection": "ufc_strike", "asksCurrent": true, "completeSets": 0, "inProgressSets": 1, "notStartedSets": 1}', 'P3: counts');
SELECT _assert_eq((SELECT string_agg((s->>'ownedPlays') || '/' || (s->>'totalPlays') || ' ' || (s->>'estimatedCostToComplete'), ', ')
                     FROM jsonb_array_elements(get_ufc_set_progress('0xF1')->'sets') s), '2/4 30.00, 0/1 1.00', 'P3: order and FMV estimate');
UPDATE v_ufc_aptos_edition_floor SET checked_at = now() - interval '3 days';
SELECT _assert_eq(get_ufc_set_progress('0xF1')->>'asksCurrent', 'false', 'P2: a stale book is not a price');
SELECT _assert((get_ufc_set_progress('0xF1')->'sets')::text !~ '"lowAskUsd": [0-9]', 'P2: and prices nothing');

INSERT INTO apt_usd_daily VALUES (current_date, 2);
INSERT INTO ufc_aptos_listings VALUES
  ('0xb1','00000000-0000-0000-0000-0000000000e4',1,'bundle',NULL,5,'0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',now(),now()),
  ('0xb1','00000000-0000-0000-0000-0000000000e5',2,'bundle',NULL,5,'0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',now(),now()),
  ('0xb2','00000000-0000-0000-0000-0000000000e5',3,'bundle',NULL,50,'0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',now(),now()),
  ('0xb2','00000000-0000-0000-0000-0000000000e3',4,'bundle',NULL,50,'0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',now(),now()),
  ('0xs1','00000000-0000-0000-0000-0000000000e5',9,'single',0.68,NULL,'0xaaa',now(),now());
SELECT _assert_eq((SELECT string_agg((b->>'listing') || ':' || (b->>'price_usd') || ':' || (b->>'moments') || ':' || (b->>'with_single') || ':' || (b->>'singles_usd') || ':' || (b->>'from_store'), ' ' ORDER BY o)
                     FROM jsonb_array_elements(get_ufc_aptos_bundles()->'bundles') WITH ORDINALITY z(b,o)),
  '0xb1:10.00:2:2:23.86:true 0xb2:100.00:2:1:1.36:false', 'B1/B2: price, singles, coverage, best first');
SELECT _assert_eq((SELECT string_agg((x->>'edition_key') || '#' || (x->>'serial') || ':' || coalesce(x->>'single_usd','-'), ' ' ORDER BY o)
                     FROM jsonb_array_elements(get_ufc_aptos_bundles()->'bundles'->1->'items') WITH ORDINALITY z(x,o)), 'K5#3:1.36 K3#4:-', 'B1: every Moment inside');
SELECT _assert(get_ufc_aptos_bundles()::text !~ '0x(a{20}|8a9444)', 'B2: no seller address');
SELECT _assert_eq(get_ufc_aptos_bundles()->>'current', 'true', 'B1: the book is current');

SELECT '✓ ufc sets + bundles invariants pass' AS result;
ROLLBACK;
