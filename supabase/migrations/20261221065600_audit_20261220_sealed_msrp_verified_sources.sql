-- Sealed MSRPs from strong sources (2026-12-20 ~11:00 PM PT, under Trevor's delegation and the
-- launch bar decided earlier tonight: a verified MSRP on >=75% of the core products a game shows).
-- "verified" = the publisher's own page or store, or an authorized distributor's sell sheet (PHD Games,
-- UVS Games). "verified (derived)" = an official per-pack or per-case price divided out, the divisor named.
-- Pokémon Center exclusives have no readable official price, so two assumed/fan-sourced ones are cleared.
-- Revert: UPDATE public.sealed_products s SET msrp_usd = b.msrp_usd, msrp_source = b.msrp_source
--         FROM public.zz_sealed_msrp_backup_20261220 b WHERE b.id = s.id;   (then DROP the backup table)

CREATE TABLE IF NOT EXISTS public.zz_sealed_msrp_backup_20261220 AS
  SELECT id, msrp_usd, msrp_source FROM public.sealed_products WHERE msrp_usd IS NOT NULL OR msrp_source IS NOT NULL;
REVOKE ALL ON public.zz_sealed_msrp_backup_20261220 FROM PUBLIC, anon, authenticated;
ALTER TABLE public.zz_sealed_msrp_backup_20261220 ENABLE ROW LEVEL SECURITY;

WITH v(game, name, msrp, src) AS (VALUES
  ('pokemon', 'Mega Evolution Enhanced Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10057 (phdgames.com/2025/07/11/pokemon-tcg-mega-evolution)'),
  ('pokemon', 'Mega Evolution Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10054 (phdgames.com/2025/07/11/pokemon-tcg-mega-evolution)'),
  ('pokemon', 'Mega Evolution Elite Trainer Box [Mega Gardevoir]', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10047 (phdgames.com/2025/07/11/pokemon-tcg-mega-evolution)'),
  ('pokemon', 'Mega Evolution Elite Trainer Box [Mega Lucario]', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10047 (phdgames.com/2025/07/11/pokemon-tcg-mega-evolution)'),
  ('pokemon', 'Phantasmal Flames Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10190 (phdgames.com/2025/09/11/pokemon-tcg-phantasmal-flames)'),
  ('pokemon', 'Phantasmal Flames Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10191 (phdgames.com/2025/09/11/pokemon-tcg-phantasmal-flames)'),
  ('pokemon', 'Phantasmal Flames Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU1010186101 (phdgames.com/2025/09/11/pokemon-tcg-phantasmal-flames)'),
  ('pokemon', 'Ascended Heroes Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10315 (phdgames.com/2025/11/21/pokemon-tcg-mega-evolution-ascended-heroes)'),
  ('pokemon', 'Ascended Heroes Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10311 (phdgames.com/2025/11/21/pokemon-tcg-mega-evolution-ascended-heroes)'),
  ('pokemon', 'Perfect Order Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10380 (phdgames.com/2026/01/13/pokemon-tcg-perfect-order)'),
  ('pokemon', 'Perfect Order Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10377 (phdgames.com/2026/01/13/pokemon-tcg-perfect-order)'),
  ('pokemon', 'Perfect Order Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10372 (phdgames.com/2026/01/13/pokemon-tcg-perfect-order)'),
  ('pokemon', 'Chaos Rising Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10407 (phdgames.com/2026/03/13/pokemon-tcg-mega-evolution-chaos-rising)'),
  ('pokemon', 'Chaos Rising Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10403 (phdgames.com/2026/03/13/pokemon-tcg-mega-evolution-chaos-rising)'),
  ('pokemon', 'Chaos Rising Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10399 (phdgames.com/2026/03/13/pokemon-tcg-mega-evolution-chaos-rising)'),
  ('pokemon', 'Pitch Black Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10425 (phdgames.com/2026/05/01/pokemon-tcg-mega-evolution-pitch-black)'),
  ('pokemon', 'Pitch Black Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10422 (phdgames.com/2026/05/01/pokemon-tcg-mega-evolution-pitch-black)'),
  ('pokemon', 'Pitch Black Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10416 (phdgames.com/2026/05/01/pokemon-tcg-mega-evolution-pitch-black)'),
  ('pokemon', '30th Celebration Elite Trainer Box', 49.99, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10447 ETB case $499.90 / 10 (phdgames.com/2026/07/10/pokemon-tcg-30th-celebration)'),
  ('pokemon', '30th Celebration Booster Bundle', 26.94, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10451 bundle case $673.50 / 25 (phdgames.com/2026/07/10/pokemon-tcg-30th-celebration)'),
  ('pokemon', '30th Celebration Binder Collection', 31.99, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10450 case $191.94 / 6 (phdgames.com/2026/07/10/pokemon-tcg-30th-celebration)'),
  ('pokemon', '30th Celebration Ditto Premium Collection', 39.99, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10469 case $239.94 / 6 (phdgames.com/2026/07/10/pokemon-tcg-30th-celebration)'),
  ('pokemon', '30th Celebration Ultra-Premium Collection [Day]', 177.21, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10448 case $708.84 / 4 (phdgames.com/2026/07/10/pokemon-tcg-30th-celebration); was $179.99 from fan guides'),
  ('pokemon', '30th Celebration Ultra-Premium Collection [Night]', 177.21, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10448 case $708.84 / 4 (phdgames.com/2026/07/10/pokemon-tcg-30th-celebration); was $179.99 from fan guides'),
  ('pokemon', '30th Celebration Pokemon Center Elite Trainer Box', NULL::numeric, 'UNVERIFIED 2026-12-20: no publisher or distributor price found (Pokémon Center pages not readable); was $59.99 from trackalacker.com'),
  ('pokemon', 'Delta Reign Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10446 (phdgames.com/2026/08/20/pokemon-tcg-mega-evolution-delta-reign)'),
  ('pokemon', 'Delta Reign Elite Trainer Box', 49.99, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10438 ETB case $499.90 / 10 (phdgames.com/2026/08/20/pokemon-tcg-mega-evolution-delta-reign)'),
  ('pokemon', 'Delta Reign Booster Bundle', 26.94, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10439 bundle case $673.50 / 25 (phdgames.com/2026/08/20/pokemon-tcg-mega-evolution-delta-reign)'),
  ('pokemon', 'Flowing Fists Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10728 (phdgames.com/2026/11/19/pokemon-tcg-mega-evolution-flowing-fists)'),
  ('pokemon', 'Flowing Fists Elite Trainer Box', 49.99, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10739 ETB case $499.90 / 10 (phdgames.com/2026/11/19/pokemon-tcg-mega-evolution-flowing-fists)'),
  ('pokemon', 'Flowing Fists Booster Bundle', 26.94, 'verified (derived) 2026-12-20: PHD Games distributor sheet PKU10740 bundle case $673.50 / 25 (phdgames.com/2026/11/19/pokemon-tcg-mega-evolution-flowing-fists)'),
  ('pokemon', 'Flowing Fists Pokemon Center Elite Trainer Box (Exclusive)', NULL::numeric, 'UNVERIFIED 2026-12-20: no publisher or distributor price found; was an assumed $59.99'),
  ('pokemon', 'Black Bolt Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10115 (phdgames.com/2025/05/08/pokemon-tcg-black-bolt-white-flare)'),
  ('pokemon', 'White Flare Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10035 (phdgames.com/2025/05/08/pokemon-tcg-black-bolt-white-flare)'),
  ('pokemon', 'Black Bolt Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10037112 (phdgames.com/2025/05/08/pokemon-tcg-black-bolt-white-flare)'),
  ('pokemon', 'White Flare Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10037107 (phdgames.com/2025/05/08/pokemon-tcg-black-bolt-white-flare)'),
  ('pokemon', 'Destined Rivals Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10157 (phdgames.com/?p=78980)'),
  ('pokemon', 'Destined Rivals Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10638 (phdgames.com/?p=78980)'),
  ('pokemon', 'Destined Rivals Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10652 (phdgames.com/?p=78980)'),
  ('pokemon', 'Journey Together Booster Box', 161.64, 'verified 2026-12-20: PHD Games distributor sheet PKU10125 (phdgames.com/2025/01/09/pokemon-tcg-scarlet-violet-journey-together)'),
  ('pokemon', 'Journey Together Booster Bundle', 26.94, 'verified 2026-12-20: PHD Games distributor sheet PKU10341 (phdgames.com/2025/01/09/pokemon-tcg-scarlet-violet-journey-together)'),
  ('pokemon', 'Journey Together Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10355 (phdgames.com/2025/01/09/pokemon-tcg-scarlet-violet-journey-together)'),
  ('pokemon', 'Prismatic Evolutions Elite Trainer Box', 49.99, 'verified 2026-12-20: PHD Games distributor sheet PKU10013 (phdgames.com/2024/11/08/pokemon-tcg-scarlet-amp-violetprismatic-evolutions)'),
  ('one_piece', 'Come In, World Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-19 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/op19.html; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Extra Booster: East Blue Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com EB-06 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/eb06.html; pack count per Asmodee/retail listings)'),
  ('one_piece', 'The Dominance of God Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-18 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/op18.html; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Extra Booster: One Piece Heroines Edition Vol.2 - Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com EB-05 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/eb05.html; pack count per Asmodee/retail listings)'),
  ('one_piece', 'The World''s Strongest Warriors Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-17 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op17/; pack count per Asmodee/retail listings)'),
  ('one_piece', 'The Time of Battle Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-16 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/op16.html; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Adventure on Kami''s Island Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP15-EB04 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op15-eb04.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Extra Booster: One Piece Heroines Edition Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com EB-03 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/eb03.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'The Azure Sea''s Seven Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP14-EB04 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op14-eb04.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Carrying On His Will Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-13 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op13.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Legacy of the Master Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-12 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op12.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'A Fist of Divine Speed Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-11 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op11.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Extra Booster: Anime 25th Collection Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com EB-02 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/eb02.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Royal Blood Booster Box', 119.76, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com OP-10 "USD $4.99 per pack" x 24 packs/box (en.onepiece-cardgame.com/products/boosters/op10.php; pack count per Asmodee/retail listings)'),
  ('one_piece', 'Premium Booster Vol. 2 - Booster Box', 109.80, 'verified (derived) 2026-12-20: official en.onepiece-cardgame.com PRB-02 "USD $5.49 per pack" x 20 packs/box (en.onepiece-cardgame.com/products/boosters/prb02.php; pack count per Asmodee/retail listings)'),
  ('riftbound', 'Origins - Booster Display', 120.00, 'verified 2026-12-20: UVS Games sell sheet RB-01BD01-EN $120/display (uvsgames.com Riftbound_Sell_Sheets_Final_5-20.pdf); PHD UVSRB01BD01 $120'),
  ('riftbound', 'Spiritforged - Booster Display', 120.00, 'verified 2026-12-20: PHD Games distributor sheet UVSRB02BD01 $120, 24 packs (phdgames.com/2025/08/12/spiritforged); Riot merch store $119.99'),
  ('riftbound', 'Unleashed - Booster Display', 120.00, 'verified 2026-12-20: UVS Games sell sheet RB-03BD01-EN $120/display (uvsgames.com Riftbound-Unleashed-Sell-Sheets.pdf)'),
  ('riftbound', 'Vendetta - Booster Display', 120.00, 'verified 2026-12-20: PHD Games distributor sheet UVSRB04BP01 $120, 24 packs (phdgames.com/2026/03/12/riftbound-tcg-vendetta-uvs-games)'),
  ('riftbound', 'Radiance - Booster Display', 120.00, 'verified 2026-12-20: PHD Games distributor sheet UVSRB05BD01 $120, 24 packs (phdgames.com/2026/06/15/riftbound-tcg-radiance-uvs-games)'),
  ('lorcana', 'Disney Lorcana: Hyperia City Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Attack of the Vine! Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Wilds Unknown Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Winterspell Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Whispers in the Well Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Fabled Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Reign of Jafar Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)'),
  ('lorcana', 'Disney Lorcana: Archazia''s Island Booster Box', 143.99, 'verified 2026-12-20: Ravensburger US store (publisher) lists the booster display at $143.99 (ravensburger.us/en-US/products/disney-lorcana/boosters)')
)
UPDATE public.sealed_products s
   SET msrp_usd = v.msrp, msrp_source = v.src, updated_at = now()
  FROM v
 WHERE s.game = v.game AND s.name = v.name;
