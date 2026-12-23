-- 2026-12-22 evening: match a scanned or typed card line to catalogue cards. p_number is normalised the way
-- tcg_singles.number_key is (the caller may pass raw text). p_set_code narrows when given; with no set code, every set
-- whose card carries that number is a candidate (an older Pokémon card prints no set code), newest set first, so the
-- person taps the right picture. Exact set-code matches always sort first. Price = the card's main printing
-- (Holofoil, then Normal, then the highest-priced other printing) — a TCGplayer market price, never a value for a
-- specific physical copy. At most p_limit (≤ 24) rows. Service-role only: the scan route reads it server-side.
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
    JOIN public.tcg_singles s ON s.number_key = k.nk AND (p_game IS NULL OR s.game = p_game)
    LEFT JOIN LATERAL (
      SELECT p.market_usd, p.priced_on FROM public.tcg_single_prices p
       WHERE p.single_id = s.id AND p.market_usd IS NOT NULL
       ORDER BY (p.sub_type = 'Holofoil') DESC, (p.sub_type = 'Normal') DESC, p.market_usd DESC LIMIT 1) pr ON true
   WHERE k.nk <> '' AND (k.sc IS NULL OR upper(s.set_code) = k.sc OR s.set_code IS NULL)
   ORDER BY (k.sc IS NOT NULL AND upper(s.set_code) = k.sc) DESC, s.group_published_on DESC NULLS LAST, s.name, s.id
   LIMIT LEAST(GREATEST(coalesce(p_limit, 12), 1), 24)
$$;
COMMENT ON FUNCTION public.match_tcg_card(text, text, text, integer) IS 'Card-scan matcher: catalogue cards for a printed set code + number (set optional), exact set first. Service-role only. 2026-12-22.';
-- anon-exec: revoked (match_tcg_card) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.match_tcg_card(text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_tcg_card(text, text, text, integer) TO service_role;
