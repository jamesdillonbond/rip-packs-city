-- 2026-12-26: Japanese Pokémon singles join the catalogue (game 'pokemon_jp', TCGCSV category 85; Trevor: "Keep going and
-- do it all"). Its sets reuse English numbers: 019/078 is Slowpoke in Pokémon GO and Wiglett in Scarlet ex. With no game
-- named, the scanner's two lookups now leave Japan out, so an English scan answers exactly as before. A caller that names
-- 'pokemon_jp' (the collector picked it, or the card's Japanese set code was read) gets only Japanese cards.
-- Bodies otherwise unchanged. Revert: the definitions in 20261223025047 and 20261223033321.
-- anon-exec: unchanged (match_tcg_card) — CREATE OR REPLACE of an existing fn; ACL preserved, read 2026-12-26: anon=false, authenticated=false.
-- anon-exec: unchanged (match_tcg_card_any) — CREATE OR REPLACE of an existing fn; ACL preserved, read 2026-12-26: anon=false, authenticated=false.
CREATE OR REPLACE FUNCTION public.match_tcg_card(p_game text, p_set_code text, p_number text, p_limit integer DEFAULT 12)
RETURNS TABLE(single_id uuid, game text, set_name text, set_code text, released_on date, name text, card_number text,
              rarity text, image_url text, tcgplayer_url text, market_usd numeric, priced_on date, set_match boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH k AS (
    SELECT regexp_replace(lower(replace(coalesce(p_number, ''), ' ', '')), '(^|/|-)0+([0-9])', '\1\2', 'g') AS nk,
           NULLIF(upper(btrim(coalesce(p_set_code, ''))), '') AS sc
  )
  SELECT s.id, s.game, s.group_name, s.set_code, s.group_published_on, s.name, s.card_number, s.rarity, s.image_url,
         s.tcgplayer_url, pr.market_usd, pr.priced_on, (k.sc IS NOT NULL AND upper(s.set_code) = k.sc)
    FROM k
    JOIN public.tcg_singles s ON s.number_key = k.nk AND (s.game = p_game OR (p_game IS NULL AND s.game <> 'pokemon_jp'))
    LEFT JOIN LATERAL (
      SELECT p.market_usd, p.priced_on FROM public.tcg_single_prices p
       WHERE p.single_id = s.id AND p.market_usd IS NOT NULL
       ORDER BY (p.sub_type = 'Holofoil') DESC, (p.sub_type = 'Normal') DESC, p.market_usd DESC LIMIT 1) pr ON true
   WHERE k.nk <> '' AND (k.sc IS NULL OR upper(s.set_code) = k.sc OR s.set_code IS NULL)
   ORDER BY (k.sc IS NOT NULL AND upper(s.set_code) = k.sc) DESC, s.group_published_on DESC NULLS LAST, s.name, s.id
   LIMIT LEAST(GREATEST(coalesce(p_limit, 12), 1), 24)
$$;

CREATE OR REPLACE FUNCTION public.match_tcg_card_any(p_game text, p_numbers text[], p_limit integer DEFAULT 12)
RETURNS TABLE(single_id uuid, game text, set_name text, set_code text, released_on date, name text, card_number text,
              rarity text, image_url text, tcgplayer_url text, market_usd numeric, priced_on date, set_match boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH k AS (
    SELECT DISTINCT regexp_replace(lower(replace(x, ' ', '')), '(^|/|-)0+([0-9])', '\1\2', 'g') AS nk
      FROM unnest((coalesce(p_numbers, ARRAY[]::text[]))[1:40]) AS x
  )
  SELECT s.id, s.game, s.group_name, s.set_code, s.group_published_on, s.name, s.card_number, s.rarity, s.image_url,
         s.tcgplayer_url, pr.market_usd, pr.priced_on, false
    FROM k
    JOIN public.tcg_singles s ON s.number_key = k.nk AND (s.game = p_game OR (p_game IS NULL AND s.game <> 'pokemon_jp'))
    LEFT JOIN LATERAL (
      SELECT p.market_usd, p.priced_on FROM public.tcg_single_prices p
       WHERE p.single_id = s.id AND p.market_usd IS NOT NULL
       ORDER BY (p.sub_type = 'Holofoil') DESC, (p.sub_type = 'Normal') DESC, p.market_usd DESC LIMIT 1) pr ON true
   WHERE k.nk <> ''
   ORDER BY s.group_published_on DESC NULLS LAST, s.name, s.id
   LIMIT LEAST(GREATEST(coalesce(p_limit, 12), 1), 24)
$$;
