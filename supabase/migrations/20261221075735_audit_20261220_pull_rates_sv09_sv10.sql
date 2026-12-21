-- Pull rates for SV10 Destined Rivals (24269) and SV09 Journey Together (24073) from TCGplayer's Authentication Center
-- studies ("more than 8,000" packs each, recorded as 8,000), 2026-12-21 ~12:10 AM PT. Same policy as 20261221075204.
-- Control: catalogue counts match each article (DR 17 / UR 22 / IR 23 / SIR 11 / HR 6; DR 16 / UR 11 / IR 11 / SIR 6 / HR 3).
-- Revert: DELETE FROM public.tcg_set_pull_rates WHERE game = 'pokemon' AND group_id IN (24269, 24073);

INSERT INTO public.tcg_set_pull_rates (game, group_id, rarity, per_pack, source, source_kind, sample_packs, note) VALUES
  ('pokemon', 24269, 'Double Rare', 0.1983, 'TCGplayer Authentication Center study (tcgplayer.com, Destined Rivals Pull Rates, article 43ba832e-44c9-45a4-ae2e-594df2defdda)', 'company_study', 8000, '19.83% ± 0.84% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24269, 'Ultra Rare', 0.0639, 'TCGplayer Authentication Center study (tcgplayer.com, Destined Rivals Pull Rates, article 43ba832e-44c9-45a4-ae2e-594df2defdda)', 'company_study', 8000, '6.39% ± 0.52% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24269, 'Illustration Rare', 0.0829, 'TCGplayer Authentication Center study (tcgplayer.com, Destined Rivals Pull Rates, article 43ba832e-44c9-45a4-ae2e-594df2defdda)', 'company_study', 8000, '8.29% ± 0.58% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24269, 'Special Illustration Rare', 0.0106, 'TCGplayer Authentication Center study (tcgplayer.com, Destined Rivals Pull Rates, article 43ba832e-44c9-45a4-ae2e-594df2defdda)', 'company_study', 8000, '1.06% ± 0.22% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24269, 'Hyper Rare', 0.0067, 'TCGplayer Authentication Center study (tcgplayer.com, Destined Rivals Pull Rates, article 43ba832e-44c9-45a4-ae2e-594df2defdda)', 'company_study', 8000, '0.67% ± 0.17% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24073, 'Double Rare', 0.2029, 'TCGplayer Authentication Center study (tcgplayer.com, Journey Together Pull Rates, article 1b9f379f-97cb-45cc-b6f6-a1a070a422cd)', 'company_study', 8000, '20.29% ± 0.85% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24073, 'Ultra Rare', 0.0654, 'TCGplayer Authentication Center study (tcgplayer.com, Journey Together Pull Rates, article 1b9f379f-97cb-45cc-b6f6-a1a070a422cd)', 'company_study', 8000, '6.54% ± 0.52% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24073, 'Illustration Rare', 0.0850, 'TCGplayer Authentication Center study (tcgplayer.com, Journey Together Pull Rates, article 1b9f379f-97cb-45cc-b6f6-a1a070a422cd)', 'company_study', 8000, '8.50% ± 0.59% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24073, 'Special Illustration Rare', 0.0116, 'TCGplayer Authentication Center study (tcgplayer.com, Journey Together Pull Rates, article 1b9f379f-97cb-45cc-b6f6-a1a070a422cd)', 'company_study', 8000, '1.16% ± 0.23% (95% CI); "more than 8,000" packs, recorded as 8,000'),
  ('pokemon', 24073, 'Hyper Rare', 0.0073, 'TCGplayer Authentication Center study (tcgplayer.com, Journey Together Pull Rates, article 1b9f379f-97cb-45cc-b6f6-a1a070a422cd)', 'company_study', 8000, '0.73% ± 0.18% (95% CI); "more than 8,000" packs, recorded as 8,000')
ON CONFLICT DO NOTHING;
