-- TCG set readers: Ball-pattern cards get their own rarity bucket (2026-12-20, Trevor: "Yes do it all").
-- Prismatic Evolutions' Master Ball / Poké Ball pattern cards are separate TCGplayer products carrying
-- the BASE rarity, so they sat inside "Common" ($1.05 average; median $0.30). They come from their own
-- pack slot, so the readers now name them "<rarity> (Ball pattern)" — a pull rate is entered per bucket.
-- Body-only change; base is the function as created minutes earlier by 20261221041958 (no other writer).
-- Revert: re-apply both functions from 20261221041958.

-- anon-exec: unchanged (get_tcg_set_rarity_values) — CREATE OR REPLACE of an existing fn; ACL preserved (anon EXECUTE false, verified 2026-12-20).
CREATE OR REPLACE FUNCTION public.get_tcg_set_rarity_values(p_game text, p_group_id integer)
RETURNS TABLE (rarity text, cards integer, priced integer, avg_usd numeric, median_usd numeric, top_usd numeric, top_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH v AS (
    SELECT s.id, s.name, coalesce(s.rarity, 'Unknown') || CASE WHEN s.name ~* '\(([a-z ]+ )?ball pattern\)' THEN ' (Ball pattern)' ELSE '' END AS rarity,
           (SELECT p.market_usd FROM tcg_single_prices p
             WHERE p.single_id = s.id AND p.market_usd > 0 AND p.sub_type NOT ILIKE 'reverse%'
             ORDER BY (p.sub_type = 'Holofoil') DESC, (p.sub_type = 'Normal') DESC, p.market_usd DESC
             LIMIT 1) AS v
      FROM tcg_singles s
     WHERE s.game = p_game AND s.group_id = p_group_id
  )
  SELECT v.rarity, count(*)::int, count(v.v)::int,
         round(avg(v.v), 2), round((percentile_cont(0.5) WITHIN GROUP (ORDER BY v.v))::numeric, 2), max(v.v),
         (array_agg(v.name ORDER BY v.v DESC NULLS LAST))[1]
    FROM v
   GROUP BY v.rarity
   ORDER BY round(avg(v.v), 2) DESC NULLS LAST
$function$;

-- anon-exec: unchanged (get_tcg_set_overview) — CREATE OR REPLACE of an existing fn; ACL preserved (anon EXECUTE false, verified 2026-12-20).
CREATE OR REPLACE FUNCTION public.get_tcg_set_overview(p_game text)
RETURNS TABLE (
  group_id integer, group_name text, released date, cards integer, priced integer,
  top_single text, top_single_usd numeric, pack_market_usd numeric, pack_name text,
  rates_rarities integer, pack_ev_usd numeric, ev_to_price numeric, rates_sources text, reverse_holo_excluded boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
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
    SELECT DISTINCT ON (sp.group_id) sp.group_id, sp.name, l.market_usd
      FROM sealed_products sp
      JOIN LATERAL (SELECT ps.market_usd FROM sealed_price_snapshots ps
                     WHERE ps.product_id = sp.id AND ps.market_usd > 0
                     ORDER BY ps.snapshot_date DESC LIMIT 1) l ON true
     WHERE sp.game = p_game AND sp.product_type = 'booster_pack' AND sp.name !~* 'sleeved|blister|bundle'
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
