-- 2026-12-21: mark Pokémon catalogue rows that have NO US launch price, so the /sealed launch bar does not
-- count them as missing MSRPs. msrp_usd stays NULL (the board shows "no MSRP on file").
--   · Half Booster Boxes: UK newsagent exclusives (18 packs), priced in GBP; no US SKU on any PHD sheet.
--   · Costco / Sam's Club multi-packs: retailer-assembled bundles, no publisher or distributor MSRP.
--   · Black Bolt / White Flare / Ascended Heroes "Booster Bundle Display": no such item on the PHD sheets
--     (phdgames.com 2025-05-08 Black Bolt/White Flare, 2025-11-21 Ascended Heroes) — a TCGplayer grouping.
-- Revert: UPDATE ... SET msrp_source = NULL WHERE game = 'pokemon' AND msrp_source LIKE 'NO US MSRP%';
UPDATE public.sealed_products
   SET msrp_source = 'NO US MSRP 2026-12-21: UK newsagent-exclusive 18-pack half box (GBP RRP); no US SKU'
 WHERE game = 'pokemon' AND product_type = 'booster_box' AND msrp_usd IS NULL
   AND name ILIKE '%half booster box%' AND msrp_source IS NULL;
UPDATE public.sealed_products
   SET msrp_source = 'NO US MSRP 2026-12-21: retailer-assembled club bundle (Costco / Sam''s Club); no publisher or distributor MSRP'
 WHERE game = 'pokemon' AND product_type IN ('booster_box','etb','booster_bundle') AND msrp_usd IS NULL AND msrp_source IS NULL
   AND (name ILIKE 'costco%' OR name ILIKE '%(sam''s club)%');
UPDATE public.sealed_products
   SET msrp_source = 'NO US MSRP 2026-12-21: no bundle-display item on the PHD distributor sheet for this set; TCGplayer grouping'
 WHERE game = 'pokemon' AND msrp_usd IS NULL AND msrp_source IS NULL
   AND name IN ('Black Bolt Booster Bundle Display','White Flare Booster Bundle Display','Ascended Heroes Booster Bundle Display');
