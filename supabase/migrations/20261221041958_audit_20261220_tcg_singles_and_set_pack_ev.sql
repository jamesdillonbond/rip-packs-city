-- TCG singles prices + set-level pack EV (2026-12-20, Trevor: "Yes do it all" — idea 2 of
-- docs/physical/product-ideas-2026-12-20.md). INTERNAL ONLY: every object is service_role only,
-- nothing public reads it.
--
-- The TCGCSV ingest (supabase/functions/ingest-tcgcsv-sealed) already downloads each group's full
-- product and price files and kept only sealed product. It now also keeps the SINGLES of the games
-- in its SINGLES_GAMES list (Pokémon EN to start) for groups published in the last 730 days:
--   tcg_singles        catalogue (card number, rarity, art, TCGplayer link)
--   tcg_single_prices  the LATEST price per single and sub-type (Normal / Holofoil / Reverse Holofoil…).
--                      Latest only — no daily history (volume); sealed keeps its own history.
--   tcg_set_pull_rates expected count of each rarity per booster pack, per set. EMPTY BY DESIGN:
--                      Pokémon publishes no official rates; which source to trust is Trevor's call
--                      (decision 2). Every row must carry its source and sample size.
-- Readers (service_role only):
--   get_tcg_set_rarity_values(game, group_id) — per rarity: cards, priced cards, average, median and top
--     market value of the card's main printing (Holofoil, else Normal, else any non-reverse sub-type).
--   get_tcg_set_overview(game)  — per recent set: cards, priced, top single, its booster pack price,
--     and pack EV only when rates exist for every rarity the rate rows name (else NULL — never a guess).
-- Reverse-holo slots are not in the EV yet (stated in the reader's output as reverse_holo_excluded).
--
-- Revert: DROP FUNCTION public.get_tcg_set_overview(text); DROP FUNCTION public.get_tcg_set_rarity_values(text, integer);
--         DROP TABLE public.tcg_set_pull_rates; DROP TABLE public.tcg_single_prices; DROP TABLE public.tcg_singles;
--         and redeploy ingest-tcgcsv-sealed from the commit before "TCG singles".

CREATE TABLE public.tcg_singles (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source              text NOT NULL DEFAULT 'tcgcsv',
  source_product_id   bigint NOT NULL,
  game                text NOT NULL,
  category_id         integer NOT NULL,
  group_id            integer NOT NULL,
  group_name          text NOT NULL,
  group_published_on  date,
  name                text NOT NULL,
  card_number         text,
  rarity              text,
  image_url           text,
  tcgplayer_url       text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_product_id)
);
CREATE INDEX tcg_singles_game_group ON public.tcg_singles (game, group_id);
ALTER TABLE public.tcg_singles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tcg_singles FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tcg_singles TO service_role;

CREATE TABLE public.tcg_single_prices (
  single_id       uuid NOT NULL REFERENCES public.tcg_singles(id) ON DELETE CASCADE,
  sub_type        text NOT NULL,
  market_usd      numeric,
  low_usd         numeric,
  mid_usd         numeric,
  high_usd        numeric,
  direct_low_usd  numeric,
  priced_on       date NOT NULL,
  written_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (single_id, sub_type)
);
ALTER TABLE public.tcg_single_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tcg_single_prices FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tcg_single_prices TO service_role;

CREATE TABLE public.tcg_set_pull_rates (
  game          text NOT NULL,
  group_id      integer NOT NULL,
  rarity        text NOT NULL,
  per_pack      numeric NOT NULL CHECK (per_pack > 0),
  source        text NOT NULL CHECK (length(trim(source)) > 0),
  sample_packs  integer CHECK (sample_packs IS NULL OR sample_packs > 0),
  note          text,
  added_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game, group_id, rarity)
);
ALTER TABLE public.tcg_set_pull_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tcg_set_pull_rates FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tcg_set_pull_rates TO service_role;

-- anon-exec: revoked (get_tcg_set_rarity_values) — new SECDEF reader; service_role only.
CREATE FUNCTION public.get_tcg_set_rarity_values(p_game text, p_group_id integer)
RETURNS TABLE (rarity text, cards integer, priced integer, avg_usd numeric, median_usd numeric, top_usd numeric, top_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH v AS (
    SELECT s.id, s.name, coalesce(s.rarity, 'Unknown') AS rarity,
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
REVOKE EXECUTE ON FUNCTION public.get_tcg_set_rarity_values(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tcg_set_rarity_values(text, integer) TO postgres, service_role;

-- anon-exec: revoked (get_tcg_set_overview) — new SECDEF reader; service_role only.
CREATE FUNCTION public.get_tcg_set_overview(p_game text)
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
    SELECT s.group_id, s.name, coalesce(s.rarity, 'Unknown') AS rarity,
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
REVOKE EXECUTE ON FUNCTION public.get_tcg_set_overview(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tcg_set_overview(text) TO postgres, service_role;
