-- 2026-12-21 evening (Trevor: "Do it all", on the offer to use the Pokémon Center standard price): the six Pokémon
-- Center ETBs whose own product page pokemoncenter.com will not serve to us get $59.99 — the price of every Pokémon
-- Center ETB we could read on the store (8 of 8: White Flare, Black Bolt, Mega Gardevoir, Perfect Order, Chaos Rising,
-- Pitch Black, Flowing Fists, Prismatic Evolutions). Marked "verified (pattern)" so the page can say it is the
-- standard price, not a per-product read. Revert: SET msrp_usd = NULL, msrp_source = the prior 'UNVERIFIED 2026-12-21: …' note.
UPDATE public.sealed_products
   SET msrp_usd = 59.99,
       msrp_source = 'verified (pattern) 2026-12-21: Pokémon Center standard ETB price $59.99 — every Pokémon Center ETB read on pokemoncenter.com (8 of 8) was $59.99; this one''s page is not served to us (bot block), so it was not read directly'
 WHERE game = 'pokemon' AND msrp_usd IS NULL AND msrp_source LIKE 'UNVERIFIED 2026-12-21: Pokémon Center product page%'
   AND name IN ('Delta Reign Pokemon Center Elite Trainer Box (Exclusive)', 'Ascended Heroes Pokemon Center Elite Trainer Box (Exclusive)',
                'Phantasmal Flames Pokemon Center Elite Trainer Box (Exclusive)', 'Mega Evolution Pokemon Center Elite Trainer Box (Exclusive) [Mega Lucario]',
                'Destined Rivals Pokemon Center Elite Trainer Box (Exclusive)', 'Journey Together Pokemon Center Elite Trainer Box (Exclusive)');
