-- Pull rates for ME05 Pitch Black (group 24688) from TCGplayer's Authentication Center study ("more than 4,000"
-- packs, recorded as 4,000), 2026-12-21 ~12:00 AM PT. Same policy as 20261221075204. Control: catalogue counts match
-- the article (DR 10 / UR 18 / IR 11 / SIR 6 / MHR 1).
-- Revert: DELETE FROM public.tcg_set_pull_rates WHERE game = 'pokemon' AND group_id = 24688;

INSERT INTO public.tcg_set_pull_rates (game, group_id, rarity, per_pack, source, source_kind, sample_packs, note) VALUES
  ('pokemon', 24688, 'Double Rare', 0.2102, 'TCGplayer Authentication Center study (tcgplayer.com, Pitch Black Pull Rates, article 069a5fda-2d1f-44a1-97de-b6dcdc5abfb8)', 'company_study', 4000, '21.02% ± 1.21% (95% CI); "more than 4,000" packs, recorded as 4,000'),
  ('pokemon', 24688, 'Ultra Rare', 0.0830, 'TCGplayer Authentication Center study (tcgplayer.com, Pitch Black Pull Rates, article 069a5fda-2d1f-44a1-97de-b6dcdc5abfb8)', 'company_study', 4000, '8.30% ± 0.82% (95% CI); "more than 4,000" packs, recorded as 4,000'),
  ('pokemon', 24688, 'Illustration Rare', 0.1101, 'TCGplayer Authentication Center study (tcgplayer.com, Pitch Black Pull Rates, article 069a5fda-2d1f-44a1-97de-b6dcdc5abfb8)', 'company_study', 4000, '11.01% ± 0.93% (95% CI); "more than 4,000" packs, recorded as 4,000'),
  ('pokemon', 24688, 'Special Illustration Rare', 0.0125, 'TCGplayer Authentication Center study (tcgplayer.com, Pitch Black Pull Rates, article 069a5fda-2d1f-44a1-97de-b6dcdc5abfb8)', 'company_study', 4000, '1.25% ± 0.33% (95% CI); "more than 4,000" packs, recorded as 4,000'),
  ('pokemon', 24688, 'Mega Hyper Rare', 0.0009, 'TCGplayer Authentication Center study (tcgplayer.com, Pitch Black Pull Rates, article 069a5fda-2d1f-44a1-97de-b6dcdc5abfb8)', 'company_study', 4000, '0.09% ± 0.09% (95% CI); "more than 4,000" packs, recorded as 4,000')
ON CONFLICT DO NOTHING;
