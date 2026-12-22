-- Audit 2026-12-21: re-source the two Riftbound Legacy MSRPs from the distributor sheet (was riftbound.org).
-- Values unchanged ($120 display, $34.99 vault bundle). Revert: restore the prior msrp_source text.
UPDATE public.sealed_products
   SET msrp_source = 'verified 2026-12-21: PHD Games distributor sheet UVSRB06BD01 $120 (24 packs), releases 2027-01-29 (phdgames.com/2026/08/11/riftbound-tcg-legacy-uvs-games)'
 WHERE game = 'riftbound' AND name = 'Legacy - Booster Display' AND msrp_usd = 120;
UPDATE public.sealed_products
   SET msrp_source = 'verified 2026-12-21: PHD Games distributor sheet UVSRB06VB01 $34.99, releases 2027-01-29 (phdgames.com/2026/08/11/riftbound-tcg-legacy-uvs-games)'
 WHERE game = 'riftbound' AND name = 'Legacy - Vault Bundle' AND msrp_usd = 34.99;
