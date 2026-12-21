-- Pull rates for ME Ascended Heroes (group 24541) from TCGplayer's Authentication Center study ("more than 2,000"
-- packs, recorded as 2,000), 2026-12-21 ~12:05 AM PT. Same policy as 20261221075204. Control: catalogue counts match the
-- article (DR 39 / UR 14 / Mega Attack Rare 7 / IR 33 / SIR 22 / MHR 2). God Packs (none in the sample) are not reflected.
-- Revert: DELETE FROM public.tcg_set_pull_rates WHERE game = 'pokemon' AND group_id = 24541;

INSERT INTO public.tcg_set_pull_rates (game, group_id, rarity, per_pack, source, source_kind, sample_packs, note) VALUES
  ('pokemon', 24541, 'Double Rare', 0.2037, 'TCGplayer Authentication Center study (tcgplayer.com, Ascended Heroes Pull Rates, article 60143d94-88a7-42ce-8e73-babd7b3fabd6)', 'company_study', 2000, '20.37% ± 1.70% (95% CI); "more than 2,000" packs, recorded as 2,000; God Packs not reflected'),
  ('pokemon', 24541, 'Ultra Rare', 0.0481, 'TCGplayer Authentication Center study (tcgplayer.com, Ascended Heroes Pull Rates, article 60143d94-88a7-42ce-8e73-babd7b3fabd6)', 'company_study', 2000, '4.81% ± 0.90% (summary table; the article detail table misprints 20.77%, its text says ~5%) (95% CI); "more than 2,000" packs, recorded as 2,000; God Packs not reflected'),
  ('pokemon', 24541, 'Mega Attack Rare', 0.0347, 'TCGplayer Authentication Center study (tcgplayer.com, Ascended Heroes Pull Rates, article 60143d94-88a7-42ce-8e73-babd7b3fabd6)', 'company_study', 2000, '3.47% ± 0.77% (95% CI); "more than 2,000" packs, recorded as 2,000; God Packs not reflected'),
  ('pokemon', 24541, 'Illustration Rare', 0.1125, 'TCGplayer Authentication Center study (tcgplayer.com, Ascended Heroes Pull Rates, article 60143d94-88a7-42ce-8e73-babd7b3fabd6)', 'company_study', 2000, '11.25% ± 1.33% (95% CI); "more than 2,000" packs, recorded as 2,000; God Packs not reflected'),
  ('pokemon', 24541, 'Special Illustration Rare', 0.0144, 'TCGplayer Authentication Center study (tcgplayer.com, Ascended Heroes Pull Rates, article 60143d94-88a7-42ce-8e73-babd7b3fabd6)', 'company_study', 2000, '1.44% ± 0.50% (95% CI); "more than 2,000" packs, recorded as 2,000; God Packs not reflected'),
  ('pokemon', 24541, 'Mega Hyper Rare', 0.0019, 'TCGplayer Authentication Center study (tcgplayer.com, Ascended Heroes Pull Rates, article 60143d94-88a7-42ce-8e73-babd7b3fabd6)', 'company_study', 2000, '0.19% ± 0.18% (95% CI); "more than 2,000" packs, recorded as 2,000; God Packs not reflected')
ON CONFLICT DO NOTHING;
