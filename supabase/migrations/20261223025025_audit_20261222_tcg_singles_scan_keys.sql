-- 2026-12-22 evening (Trevor: "Keep looking at how we can build physical cards into the product … I really like the
-- 'scan your cards to claim them into your profile' type of approach"). Matching keys for a card scan:
--   set_code   — the TCGCSV group abbreviation, the code printed on the card (Pokémon "SSP", One Piece "OP01",
--                Riftbound "OGN", Lorcana the set number "1"); the ingest fills it from now on.
--   number_key — card_number with spaces dropped, lower-cased and leading zeros stripped per segment, so a scan of
--                "36/191" or "036/191" and the feed's "036/191" meet ("op01-002" keeps its form).
-- tcg_singles is service_role only; nothing public changes here.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.tcg_singles ADD COLUMN IF NOT EXISTS set_code text;
ALTER TABLE public.tcg_singles ADD COLUMN IF NOT EXISTS number_key text
  GENERATED ALWAYS AS (regexp_replace(lower(replace(card_number, ' ', '')), '(^|/|-)0+([0-9])', '\1\2', 'g')) STORED;
CREATE INDEX IF NOT EXISTS tcg_singles_scan_key ON public.tcg_singles (game, number_key, set_code);
COMMENT ON COLUMN public.tcg_singles.set_code IS 'TCGCSV group abbreviation = the set code printed on the card. 2026-12-22.';
COMMENT ON COLUMN public.tcg_singles.number_key IS 'card_number normalised for scan matching (no spaces, lower case, leading zeros stripped per segment). 2026-12-22.';
