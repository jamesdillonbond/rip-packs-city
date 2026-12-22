-- 2026-12-21 evening (Trevor: "Figure out any remaining unknowns"): every core product (box / ETB / bundle,
-- last 24 months) on a launched /sealed game without a verified launch price, resolved or recorded.
--  · Marvel: Darkhold Destiny Play / Collector displays: PHD distributor sheet WOCD6461 $209.70, WOCD6463 $455.88.
--  · FINAL FANTASY (Japanese) displays: Japanese-language product, sold in yen — no US launch price exists.
--  · Prismatic Evolutions Booster Bundle Display: no bundle display on the PHD Prismatic sheet (2024-11-08 page lists
--    9 products, no bundle item at all) — a TCGplayer grouping, like the Black Bolt / White Flare / Ascended Heroes ones.
--  · TMNT Collector Booster Display MasterCase: 24 Collector displays, not a box — re-typed as a case (the ingest
--    classifier now matches "MasterCase" too, so the nightly upsert keeps it).
--  · The rest stay WITHOUT an MSRP, with why recorded (never shown — the board shows only "verified"):
--    six Pokémon Center ETBs (pokemoncenter.com refuses automated reads; press reports of $59.99 are not the
--    publisher), the Prismatic Evolutions Booster Bundle (not on the PHD sheet; only retailer listings at $26.94),
--    Mega Evolution Booster Box and Journey Together Enhanced Booster Box (the PHD sheets list ONE 36-pack display
--    each, already matched to the other TCGplayer box), the Dollar General ETB (retailer exclusive, no distributor
--    listing), Mystery Booster Commander Edition (Secret Lair direct sale; no distributor price found), Into the
--    Inkdark booster and Collector displays (not on Ravensburger's US store yet; a $420 collector box is only reported).
-- Revert: the UPDATEs below record their old values in this comment: every touched row had msrp_usd NULL and
-- msrp_source NULL; the MasterCase had product_type 'booster_box'.
UPDATE public.sealed_products SET msrp_usd = 209.70,
       msrp_source = 'verified 2026-12-21: PHD Games distributor sheet WOCD6461 $209.70 (30 packs) (phdgames.com/2026/10/14/magic-the-gathering-marvel-darkhold-destiny-wizards-of-the-coast)'
 WHERE game = 'magic' AND name = 'Marvel: Darkhold Destiny - Booster Display' AND msrp_usd IS NULL;
UPDATE public.sealed_products SET msrp_usd = 455.88,
       msrp_source = 'verified 2026-12-21: PHD Games distributor sheet WOCD6463 $455.88 (12 packs) (phdgames.com/2026/10/14/magic-the-gathering-marvel-darkhold-destiny-wizards-of-the-coast)'
 WHERE game = 'magic' AND name = 'Marvel: Darkhold Destiny - Collector Booster Display' AND msrp_usd IS NULL;
UPDATE public.sealed_products SET msrp_source = 'NO US MSRP 2026-12-21: Japanese-language product, sold in Japan in yen; no US launch price'
 WHERE game = 'magic' AND name LIKE 'FINAL FANTASY - % (Japanese)' AND msrp_usd IS NULL AND msrp_source IS NULL;
UPDATE public.sealed_products SET msrp_source = 'NO US MSRP 2026-12-21: no bundle-display item on the PHD distributor sheet for this set (phdgames.com/2024/11/08); TCGplayer grouping'
 WHERE game = 'pokemon' AND name = 'Prismatic Evolutions Booster Bundle Display' AND msrp_usd IS NULL AND msrp_source IS NULL;
UPDATE public.sealed_products SET product_type = 'booster_box_case'
 WHERE game = 'magic' AND name = 'Teenage Mutant Ninja Turtles - Collector Booster Display MasterCase' AND product_type = 'booster_box';
UPDATE public.sealed_products SET msrp_source = 'UNVERIFIED 2026-12-21: Pokémon Center product page refuses automated reads; press reports $59.99 (not the publisher)'
 WHERE game = 'pokemon' AND msrp_usd IS NULL AND msrp_source IS NULL AND name IN (
   'Delta Reign Pokemon Center Elite Trainer Box (Exclusive)', 'Ascended Heroes Pokemon Center Elite Trainer Box (Exclusive)',
   'Phantasmal Flames Pokemon Center Elite Trainer Box (Exclusive)', 'Mega Evolution Pokemon Center Elite Trainer Box (Exclusive) [Mega Lucario]',
   'Destined Rivals Pokemon Center Elite Trainer Box (Exclusive)', 'Journey Together Pokemon Center Elite Trainer Box (Exclusive)');
UPDATE public.sealed_products SET msrp_source = 'UNVERIFIED 2026-12-21: not on the PHD Prismatic sheet (2024-11-08); only retailer listings at $26.94 (Best Buy, model 10-10025-101)'
 WHERE game = 'pokemon' AND name = 'Prismatic Evolutions Booster Bundle' AND msrp_usd IS NULL AND msrp_source IS NULL;
UPDATE public.sealed_products SET msrp_source = 'UNVERIFIED 2026-12-21: the PHD sheet lists one 36-pack display for this set, already matched to the other TCGplayer box; which one it is, unknown'
 WHERE game = 'pokemon' AND name IN ('Mega Evolution Booster Box', 'Journey Together Enhanced Booster Box') AND msrp_usd IS NULL AND msrp_source IS NULL;
UPDATE public.sealed_products SET msrp_source = 'UNVERIFIED 2026-12-21: Dollar General retail exclusive; no distributor listing found'
 WHERE game = 'pokemon' AND name = 'Prismatic Evolutions Elite Trainer Box (Dollar General Exclusive)' AND msrp_usd IS NULL AND msrp_source IS NULL;
UPDATE public.sealed_products SET msrp_source = 'UNVERIFIED 2026-12-21: sold direct through Secret Lair; no distributor price found'
 WHERE game = 'magic' AND name = 'Mystery Booster Commander Edition - Booster Display' AND msrp_usd IS NULL AND msrp_source IS NULL;
UPDATE public.sealed_products SET msrp_source = 'UNVERIFIED 2026-12-21: not on Ravensburger''s US store yet (boosters page read 2026-12-21); collector box $420 is only reported by press'
 WHERE game = 'lorcana' AND name IN ('Disney Lorcana: Into the Inkdark Booster Box', 'Disney Lorcana: Into the Inkdark Collector Booster Display') AND msrp_usd IS NULL AND msrp_source IS NULL;
