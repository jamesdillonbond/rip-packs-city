-- audit_20261224 — UFC Strike: the Set Tracker says WHICH Moment is missing and what it costs; bundles get a reader.
--
-- 1. get_ufc_set_progress adds, per set, `missing`: each edition the collector lacks, with its cheapest live single ask
--    on Aptos (listings checked within 48 h; null = no live ask) and its FMV. It said "3 of 4 owned" and never named
--    the fourth. Of 9 saved wallets with an Aptos link, 8 are one Moment away from at least one set (116 sets in all).
--    Everything it returned before is unchanged.
-- 2. get_ufc_aptos_bundles(): the bundles for sale now, every Moment inside, and what those Moments cost bought one at
--    a time at each edition's cheapest single ask. A lower bound: a second copy costs at least the first. Bundles are
--    the only UFC listings that can undercut (FMV is capped at the live single ask): 2 of 8 do on 12-24.
--    Carries no wallet; `from_store` says the UFC Strike store is selling.
--
-- anon-exec: unchanged (get_ufc_set_progress) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
SET LOCAL lock_timeout = '3s';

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
REVOKE EXECUTE ON FUNCTION public.get_ufc_aptos_bundles() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ufc_aptos_bundles() TO service_role;
