-- 2026-12-22 evening: the scan's second try. Measured on six real card images the same evening, OCR read the card
-- number right but the set total wrong ("156/182" as "156/152", "170/182" as "170/752"). When the exact read matches
-- nothing, the route sends the total's confusable variants (lib/physical/card-scan.ts confusableNumbers); this returns
-- the cards whose number_key is any of them, so the person checks the picture ("we read 156/152 — is this yours?").
-- Same columns and price rule as match_tcg_card. Service-role only.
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
    JOIN public.tcg_singles s ON s.number_key = k.nk AND (p_game IS NULL OR s.game = p_game)
    LEFT JOIN LATERAL (
      SELECT p.market_usd, p.priced_on FROM public.tcg_single_prices p
       WHERE p.single_id = s.id AND p.market_usd IS NOT NULL
       ORDER BY (p.sub_type = 'Holofoil') DESC, (p.sub_type = 'Normal') DESC, p.market_usd DESC LIMIT 1) pr ON true
   WHERE k.nk <> ''
   ORDER BY s.group_published_on DESC NULLS LAST, s.name, s.id
   LIMIT LEAST(GREATEST(coalesce(p_limit, 12), 1), 24)
$$;
COMMENT ON FUNCTION public.match_tcg_card_any(text, text[], integer) IS 'Card-scan fallback: catalogue cards for any of up to 40 candidate numbers (OCR confusion variants). Service-role only. 2026-12-22.';
-- anon-exec: revoked (match_tcg_card_any) — new SECDEF read; only the server (service_role) calls it.
REVOKE EXECUTE ON FUNCTION public.match_tcg_card_any(text, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_tcg_card_any(text, text[], integer) TO service_role;