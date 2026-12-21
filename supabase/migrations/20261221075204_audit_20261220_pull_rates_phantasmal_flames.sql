-- First pull rates under the 2026-12-20 source policy (official odds, or a named company's own study of
-- >= 1,000 packs): Pokémon ME02 Phantasmal Flames (TCGplayer group 24448), from TCGplayer's own study —
-- "The TCGplayer Authentication Center opened more than 5,000 booster packs" (Peter Day, "Pokémon TCG:
-- Phantasmal Flames Pull Rates", tcgplayer.com/content/article/…/9abae60d-b7fb-448f-874e-176f78d6a6ca/,
-- updated Nov 9, 2026). Rates are per pack, 95% CI in the note. Only the five hit rarities are published,
-- so the EV built from these is a HIT EV (Commons, Uncommons, Rares and reverse holos are not included).
-- Control: our catalogue holds exactly the card counts the article states (DR 10, UR 17, IR 13, SIR 5, MHR 1).
-- Revert: DELETE FROM public.tcg_set_pull_rates WHERE game = 'pokemon' AND group_id = 24448;

INSERT INTO public.tcg_set_pull_rates (game, group_id, rarity, per_pack, source, source_kind, sample_packs, note) VALUES
  ('pokemon', 24448, 'Double Rare',               0.2077, 'TCGplayer Authentication Center study (tcgplayer.com, Phantasmal Flames Pull Rates)', 'company_study', 5000, '20.77% ± 1.12% (95% CI); "more than 5,000" packs, recorded as 5,000'),
  ('pokemon', 24448, 'Ultra Rare',                0.0806, 'TCGplayer Authentication Center study (tcgplayer.com, Phantasmal Flames Pull Rates)', 'company_study', 5000, '8.06% ± 0.75% (95% CI)'),
  ('pokemon', 24448, 'Illustration Rare',         0.1097, 'TCGplayer Authentication Center study (tcgplayer.com, Phantasmal Flames Pull Rates)', 'company_study', 5000, '10.97% ± 0.86% (95% CI)'),
  ('pokemon', 24448, 'Special Illustration Rare', 0.0125, 'TCGplayer Authentication Center study (tcgplayer.com, Phantasmal Flames Pull Rates)', 'company_study', 5000, '1.25% ± 0.31% (95% CI)'),
  ('pokemon', 24448, 'Mega Hyper Rare',           0.0008, 'TCGplayer Authentication Center study (tcgplayer.com, Phantasmal Flames Pull Rates)', 'company_study', 5000, '0.08% ± 0.08% (95% CI); one card')
ON CONFLICT DO NOTHING;
