-- 2026-12-21 evening: Prismatic Evolutions Pokémon Center ETB — its own product page on pokemoncenter.com
-- (SKU 100-10019, read in Trevor's Chrome) lists $59.99 (UNAVAILABLE). Revert: SET msrp_usd = NULL, msrp_source = NULL.
UPDATE public.sealed_products
   SET msrp_usd = 59.99,
       msrp_source = 'verified 2026-12-21: Pokémon Center product page SKU 100-10019 lists $59.99 (pokemoncenter.com/product/100-10019/pokemon-tcg-scarlet-and-violet-prismatic-evolutions-pokemon-center-elite-trainer-box)'
 WHERE game = 'pokemon' AND name = 'Prismatic Evolutions Pokemon Center Elite Trainer Box (Exclusive)' AND msrp_usd IS NULL;
