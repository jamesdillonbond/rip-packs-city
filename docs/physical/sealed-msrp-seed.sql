-- docs/physical/sealed-msrp-seed.sql — operator SQL, NOT a migration.
--
-- MSRPs gathered 2026-12-12/13 during the revenue research (release calendars and distributor listings).
-- RPC's rule is that MSRP comes from the retailer's own listing at launch, so every row is written with
-- msrp_source = 'release calendar 2026-12-13 — verify against retailer listing'; replace it with the
-- retailer URL as each MSRP is checked.
--
-- ⚠ MATCH ON THE EXACT TCGplayer NAME, NEVER A WILDCARD. The handoff's `%Booster Box%` patterns also
-- matched "Booster Box Case" and "Half Booster Box", and `%Elite Trainer Box%` matched every ETB Case
-- (preview 2026-12-13 4:32 PM PT) — a wildcard seed would have stamped a $161.64 MSRP on a 6-box case.
-- Look the exact name up first:
--   select name, group_name, product_type from sealed_products where game = '<game>' and group_name ilike '%<set>%' order by name;
--
-- APPLIED 2026-12-13 ~4:32 PM PT (17 products, each matched exactly once — ledger):
WITH seed(game, nm, msrp, packs) AS (VALUES
 ('pokemon','Flowing Fists Elite Trainer Box',49.99,9),
 ('pokemon','Flowing Fists Pokemon Center Elite Trainer Box (Exclusive)',59.99,NULL),
 ('pokemon','Flowing Fists Booster Box',161.64,36),
 ('pokemon','Flowing Fists Booster Bundle',26.94,6),
 ('pokemon','Delta Reign Booster Box',161.64,36),
 ('pokemon','Delta Reign Elite Trainer Box',49.99,9),
 ('pokemon','Perfect Order Booster Box',161.64,36),
 ('pokemon','30th Celebration Ultra-Premium Collection [Day]',179.99,NULL),
 ('pokemon','30th Celebration Ultra-Premium Collection [Night]',179.99,NULL),
 ('pokemon','30th Celebration Pokemon Center Elite Trainer Box',59.99,NULL),
 ('pokemon','30th Celebration Elite Trainer Box',49.99,NULL),
 ('pokemon','30th Celebration Booster Bundle',26.94,6),
 ('pokemon','30th Celebration Ditto Premium Collection',39.99,NULL),
 ('pokemon','30th Celebration Binder Collection',31.99,NULL),
 ('pokemon','30th Celebration Poster Collection',14.99,NULL),
 ('one_piece','Come In, World Booster Box',119.76,24),
 ('one_piece','Extra Booster: East Blue Box',119.76,24)
)
-- Step 1 — PREVIEW: every row must read n = 1.
SELECT s.game, s.nm, (SELECT count(*) FROM public.sealed_products p WHERE p.game = s.game AND p.name = s.nm) AS n
FROM seed s ORDER BY 3, 1, 2;

-- Step 2 — APPLY (replace the SELECT above with this, same seed CTE):
-- UPDATE public.sealed_products p
-- SET msrp_usd = s.msrp::numeric, pack_count = COALESCE(s.packs::int, p.pack_count),
--     msrp_source = 'release calendar 2026-12-13 — verify against retailer listing', updated_at = now()
-- FROM seed s WHERE p.game = s.game AND p.name = s.nm
-- RETURNING p.game, p.name, p.msrp_usd;
--
-- STILL TO SEED (not yet in sealed_products at 4:32 PM PT 12-13 — look the exact name up after the walk):
--   pokemon   Mega Rayquaza ex Premium Tournament Collection   49.99  (8 packs)
--   (Riftbound `Legacy - Booster Display` $120 and `Legacy - Vault Bundle` $34.99: SEEDED 2026-12-13 ~5:15 PM PT.)
--
-- Verify: select * from public.get_sealed_spread_board(null, 0, 500) where msrp_usd is not null;
-- 2026-12-13 ~6:30 PM PT: msrp_source rewritten per product to 'verified …' / 'SINGLE SOURCE …' / 'UNVERIFIED …' with the
-- page that backs it (ledger); the Poster Collection was cleared (no source). Read: select name, msrp_usd, msrp_source
-- from sealed_products where msrp_usd is not null order by msrp_source;
-- Revert: UPDATE public.sealed_products SET msrp_usd = NULL, msrp_source = NULL WHERE msrp_source LIKE '%2026-12-13%';
