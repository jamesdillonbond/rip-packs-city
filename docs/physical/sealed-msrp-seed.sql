-- docs/physical/sealed-msrp-seed.sql — operator SQL, NOT a migration. Run AFTER the nightly ingest
-- (ingest-tcgcsv-sealed) has filled sealed_products for the games below.
--
-- MSRPs gathered 2026-12-12/13 during the revenue research (release calendars and distributor listings).
-- RPC's rule is that MSRP comes from the retailer's own listing at launch, so every row is written with
-- msrp_source = 'release calendar 2026-12-13 — verify against retailer listing'; replace it with the
-- retailer URL as each MSRP is checked.
--
-- Step 1 — PREVIEW (read-only). Every pattern must match exactly the product you expect; fix a pattern
-- rather than accept a wrong or a double match.
-- ⚠ The plain ETB patterns ALSO match the Pokémon Center ETB. Step 2 lets the Pokémon Center rows
-- (ord 2) win for those products, so a plain-ETB row reading matches = 2 is expected when one of the
-- two is the Pokémon Center ETB — read matched_names.
WITH seed(game, pattern, msrp, packs) AS (VALUES
  ('pokemon',   '%Flowing Fists%Pokemon Center Elite Trainer Box%',  59.99,  NULL),
  ('pokemon',   '%Flowing Fists%Elite Trainer Box%',                  49.99,  9),
  ('pokemon',   '%Flowing Fists%Booster Box%',                       161.64,  36),
  ('pokemon',   '%Flowing Fists%Booster Bundle%',                     26.94,  6),
  ('pokemon',   '%Mega Rayquaza ex Premium Tournament Collection%',   49.99,  8),
  ('pokemon',   '%Delta Reign%Booster Box%',                         161.64,  36),
  ('pokemon',   '%Delta Reign%Elite Trainer Box%',                    49.99,  9),
  ('pokemon',   '%Perfect Order%Booster Box%',                       161.64,  36),
  ('pokemon',   '%30th Celebration%Ultra Premium Collection%',       179.99,  NULL),
  ('pokemon',   '%30th Celebration%Pokemon Center Elite Trainer Box%',59.99,  NULL),
  ('pokemon',   '%30th Celebration%Elite Trainer Box%',               49.99,  NULL),
  ('pokemon',   '%30th Celebration%Booster Bundle%',                  26.94,  6),
  ('pokemon',   '%30th Celebration%Ditto%',                           39.99,  NULL),
  ('pokemon',   '%30th Celebration%Binder%',                          31.99,  NULL),
  ('pokemon',   '%30th Celebration%Poster%',                          14.99,  NULL),
  ('riftbound', '%Legacy%Booster Display%',                          120.00,  24),
  ('riftbound', '%Legacy%Vault%',                                     34.99,  6),
  ('one_piece', '%East Blue%Booster Box%',                           119.76,  24),
  ('one_piece', '%Come In, World%Booster Box%',                      119.76,  24)
)
SELECT s.game, s.pattern, s.msrp, count(p.id) AS matches, string_agg(p.name || ' [' || p.group_name || ']', ' | ' ORDER BY p.name) AS matched_names
FROM seed s
LEFT JOIN public.sealed_products p ON p.game = s.game AND p.name ILIKE s.pattern
GROUP BY s.game, s.pattern, s.msrp
ORDER BY s.game, s.pattern;
-- ⚠ TCGplayer product names often omit the set name (it lives in group_name). If a pattern matches 0,
-- try matching the set on p.group_name and the product kind on p.name instead.

-- Step 2 — APPLY (only after every preview row reads as expected). Uncomment to run.
-- WITH seed(game, pattern, msrp, packs, ord) AS (VALUES
--   ('pokemon','%Flowing Fists%Elite Trainer Box%',49.99,9,1),
--   ('pokemon','%Flowing Fists%Booster Box%',161.64,36,1),
--   ('pokemon','%Flowing Fists%Booster Bundle%',26.94,6,1),
--   ('pokemon','%Mega Rayquaza ex Premium Tournament Collection%',49.99,8,1),
--   ('pokemon','%Delta Reign%Booster Box%',161.64,36,1),
--   ('pokemon','%Delta Reign%Elite Trainer Box%',49.99,9,1),
--   ('pokemon','%Perfect Order%Booster Box%',161.64,36,1),
--   ('pokemon','%30th Celebration%Ultra Premium Collection%',179.99,NULL,1),
--   ('pokemon','%30th Celebration%Elite Trainer Box%',49.99,NULL,1),
--   ('pokemon','%30th Celebration%Booster Bundle%',26.94,6,1),
--   ('pokemon','%30th Celebration%Ditto%',39.99,NULL,1),
--   ('pokemon','%30th Celebration%Binder%',31.99,NULL,1),
--   ('pokemon','%30th Celebration%Poster%',14.99,NULL,1),
--   ('riftbound','%Legacy%Booster Display%',120.00,24,1),
--   ('riftbound','%Legacy%Vault%',34.99,6,1),
--   ('one_piece','%East Blue%Booster Box%',119.76,24,1),
--   ('one_piece','%Come In, World%Booster Box%',119.76,24,1),
--   ('pokemon','%Flowing Fists%Pokemon Center Elite Trainer Box%',59.99,NULL,2),
--   ('pokemon','%30th Celebration%Pokemon Center Elite Trainer Box%',59.99,NULL,2)
-- )
-- UPDATE public.sealed_products p
-- SET msrp_usd = o.msrp, pack_count = COALESCE(o.packs, p.pack_count),
--     msrp_source = 'release calendar 2026-12-13 — verify against retailer listing',
--     updated_at = now()
-- FROM (SELECT DISTINCT ON (p2.id) p2.id, s.msrp, s.packs
--       FROM public.sealed_products p2 JOIN seed s ON s.game = p2.game AND p2.name ILIKE s.pattern
--       ORDER BY p2.id, s.ord DESC) o
-- WHERE p.id = o.id;
--
-- Verify: select * from public.get_sealed_spread_board('pokemon', 0, 50);
-- Revert: UPDATE public.sealed_products SET msrp_usd = NULL, msrp_source = NULL
--         WHERE msrp_source LIKE 'release calendar 2026-12-13%';
