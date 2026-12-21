-- get_tcg_set_overview: compare a set's hit EV with its BOOSTER PACK price only (2026-12-20 ~11:52 PM PT).
-- The first pull rates entered (Phantasmal Flames) showed the reader pricing the set's "Fun Pack" ($7.69,
-- a small promo pack), because it took the cheapest booster-type product, instead of the Booster Pack
-- ($11.52). Now only a product named "... Booster Pack" counts; a set without one has no pack price (null,
-- never a guess). Body otherwise unchanged from the live definition (20261221050411).
-- anon-exec: unchanged (get_tcg_set_overview) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- Revert: re-apply the body from 20261221050411_audit_20261220_tcg_readers_ball_pattern_bucket.sql.

CREATE OR REPLACE FUNCTION public.get_tcg_set_overview(p_game text)
 RETURNS TABLE(group_id integer, group_name text, released date, cards integer, priced integer, top_single text, top_single_usd numeric, pack_market_usd numeric, pack_name text, rates_rarities integer, pack_ev_usd numeric, ev_to_price numeric, rates_sources text, reverse_holo_excluded boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH sets AS (
    SELECT s.group_id, max(s.group_name) AS group_name, max(s.group_published_on) AS released, count(*)::int AS cards
      FROM tcg_singles s WHERE s.game = p_game GROUP BY s.group_id
  ), vals AS (
    SELECT s.group_id, s.name, coalesce(s.rarity, 'Unknown') || CASE WHEN s.name ~* '\(([a-z ]+ )?ball pattern\)' THEN ' (Ball pattern)' ELSE '' END AS rarity,
           (SELECT p.market_usd FROM tcg_single_prices p
             WHERE p.single_id = s.id AND p.market_usd > 0 AND p.sub_type NOT ILIKE 'reverse%'
             ORDER BY (p.sub_type = 'Holofoil') DESC, (p.sub_type = 'Normal') DESC, p.market_usd DESC LIMIT 1) AS v
      FROM tcg_singles s WHERE s.game = p_game
  ), per_set AS (
    SELECT group_id, count(v)::int AS priced,
           (array_agg(name ORDER BY v DESC NULLS LAST))[1] AS top_single, max(v) AS top_usd
      FROM vals GROUP BY group_id
  ), rar AS (
    SELECT group_id, rarity, avg(v) AS avg_v, count(v) AS n FROM vals GROUP BY group_id, rarity
  ), ev AS (
    SELECT r.group_id, count(*)::int AS rates_rarities,
           -- Every rated rarity must have priced cards; one unpriced rarity makes the EV unknown.
           CASE WHEN bool_and(x.n > 0) THEN round(sum(r.per_pack * x.avg_v), 2) END AS pack_ev,
           string_agg(DISTINCT r.source, '; ') AS sources
      FROM tcg_set_pull_rates r
      LEFT JOIN rar x ON x.group_id = r.group_id AND x.rarity = r.rarity
     WHERE r.game = p_game
     GROUP BY r.group_id
  ), pack AS (
    -- The set's own booster pack only (not a Fun Pack, mini tin, blister or sleeved pack).
    SELECT DISTINCT ON (sp.group_id) sp.group_id, sp.name, l.market_usd
      FROM sealed_products sp
      JOIN LATERAL (SELECT ps.market_usd FROM sealed_price_snapshots ps
                     WHERE ps.product_id = sp.id AND ps.market_usd > 0
                     ORDER BY ps.snapshot_date DESC LIMIT 1) l ON true
     WHERE sp.game = p_game AND sp.product_type = 'booster_pack'
       AND sp.name ~* 'booster pack$' AND sp.name !~* 'sleeved|blister|bundle|fun pack'
     ORDER BY sp.group_id, l.market_usd
  )
  SELECT s.group_id, s.group_name, s.released, s.cards, coalesce(ps.priced, 0),
         ps.top_single, ps.top_usd, pk.market_usd, pk.name,
         coalesce(e.rates_rarities, 0), e.pack_ev,
         CASE WHEN e.pack_ev IS NOT NULL AND pk.market_usd > 0 THEN round(e.pack_ev / pk.market_usd, 2) END,
         e.sources, true
    FROM sets s
    LEFT JOIN per_set ps ON ps.group_id = s.group_id
    LEFT JOIN ev e ON e.group_id = s.group_id
    LEFT JOIN pack pk ON pk.group_id = s.group_id
   ORDER BY s.released DESC NULLS LAST, s.group_id DESC
$function$;
