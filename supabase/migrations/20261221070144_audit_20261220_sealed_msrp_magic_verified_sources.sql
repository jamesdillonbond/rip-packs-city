-- Magic sealed MSRPs from strong sources (2026-12-20 ~11:01 PM PT; same rule and launch bar as
-- 20261221065600_audit_20261220_sealed_msrp_verified_sources). PHD Games distributor sheets give the display MSRP
-- with Wizards' item code; Reality Fracture and Nauctis are Wizards' own per-pack MSRPs x packs per display.
-- Left without an MSRP on purpose: the two Japanese-language FINAL FANTASY displays (no USD MSRP), the TMNT
-- Collector MasterCase, Mystery Booster Commander Edition (sold only inside a DTC bundle), Marvel: Darkhold
-- Destiny (no MSRP announced yet).
-- Revert: UPDATE public.sealed_products s SET msrp_usd = NULL, msrp_source = NULL
--         WHERE s.game = 'magic' AND s.msrp_source LIKE 'verified%2026-12-20%';  (no Magic MSRP existed before)

WITH v(game, name, msrp, src) AS (VALUES
  ('magic', 'Innistrad Remastered - Play Booster Display', 251.64, 'verified 2026-12-20: PHD Games distributor sheet WOCD3814 $251.64 (36 packs) (phdgames.com/2024/10/28/magic-the-gathering-innistrad-remastered-wizards-of-the-coast; phdgames.com/?p=76523)'),
  ('magic', 'Innistrad Remastered - Collector Booster Display', 359.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD3816 $359.88 (12 packs) (phdgames.com/2024/10/28/magic-the-gathering-innistrad-remastered-wizards-of-the-coast; phdgames.com/?p=76523)'),
  ('magic', 'Aetherdrift - Play Booster Display', 164.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD4131 $164.70 (30 packs) (phdgames.com/2024/12/10/magic-the-gathering-aetherdrift-wizards-of-the-coast)'),
  ('magic', 'Aetherdrift - Collector Booster Display', 299.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD4132 $299.88 (12 packs) (phdgames.com/2024/12/10/magic-the-gathering-aetherdrift-wizards-of-the-coast)'),
  ('magic', 'Tarkir: Dragonstorm - Play Booster Display', 164.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD4273 $164.70 (30 packs) (phdgames.com/2025/03/03/magic-the-gathering-tarkir-dragonstorm-wizards-of-the-coast)'),
  ('magic', 'Tarkir: Dragonstorm - Collector Booster Display', 299.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD4274 $299.88 (12 packs) (phdgames.com/2025/03/03/magic-the-gathering-tarkir-dragonstorm-wizards-of-the-coast)'),
  ('magic', 'FINAL FANTASY - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD3842 $209.70 (30 packs) (phdgames.com/2025/02/19/magic-the-gathering-final-fantasy-wizards-of-the-coast)'),
  ('magic', 'FINAL FANTASY - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD3844 $455.88 (12 packs) (phdgames.com/2025/02/19/magic-the-gathering-final-fantasy-wizards-of-the-coast)'),
  ('magic', 'Edge of Eternities - Play Booster Display', 164.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD4447 $164.70 (30 packs) (phdgames.com/2025/03/06/magic-the-gathering-edge-of-eternities-wizards-of-the-coast)'),
  ('magic', 'Edge of Eternities - Collector Booster Display', 299.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD4449 $299.88 (12 packs) (phdgames.com/2025/03/06/magic-the-gathering-edge-of-eternities-wizards-of-the-coast)'),
  ('magic', 'Marvel''s Spider-Man - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD4524 $209.70 (30 packs) (phdgames.com/2025/03/05/magic-the-gathering-marvels-spider-man-wizards-of-the-coast)'),
  ('magic', 'Marvel''s Spider-Man - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD4527 $455.88 (12 packs) (phdgames.com/2025/03/05/magic-the-gathering-marvels-spider-man-wizards-of-the-coast)'),
  ('magic', 'Avatar: The Last Airbender - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD4580 $209.70 (30 packs) (phdgames.com/2025/07/28/magic-the-gathering-avatar-the-last-airbender-wizards-of-the-coast)'),
  ('magic', 'Avatar: The Last Airbender - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD4582 $455.88 (12 packs) (phdgames.com/2025/07/28/magic-the-gathering-avatar-the-last-airbender-wizards-of-the-coast)'),
  ('magic', 'Avatar: The Last Airbender - Jumpstart Booster Display', 167.76, 'verified 2026-12-20: PHD Games distributor sheet WOCD4590 $167.76 (24 packs) (phdgames.com/2025/07/28/magic-the-gathering-avatar-the-last-airbender-wizards-of-the-coast)'),
  ('magic', 'Lorwyn Eclipsed - Play Booster Display', 164.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD5071 $164.70 (30 packs) (phdgames.com/2025/09/08/magic-the-gathering-lorwyn-eclipsed-wizards-of-the-coast)'),
  ('magic', 'Lorwyn Eclipsed - Collector Booster Display', 323.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD5072 $323.88 (12 packs) (phdgames.com/2025/09/08/magic-the-gathering-lorwyn-eclipsed-wizards-of-the-coast)'),
  ('magic', 'Teenage Mutant Ninja Turtles - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD5163 $209.70 (30 packs) (phdgames.com/2025/11/11/magic-the-gathering-teenage-mutant-ninja-turtles-wizards-of-the-coast)'),
  ('magic', 'Teenage Mutant Ninja Turtles - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD5165 $455.88 (12 packs) (phdgames.com/2025/11/11/magic-the-gathering-teenage-mutant-ninja-turtles-wizards-of-the-coast)'),
  ('magic', 'Secrets of Strixhaven - Play Booster Display', 164.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD5334 $164.70 (30 packs) (phdgames.com/2026/01/28/magic-the-gathering-secrets-of-strixhaven-wizards-of-the-coast)'),
  ('magic', 'Secrets of Strixhaven - Collector Booster Display', 323.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD5336 $323.88 (12 packs) (phdgames.com/2026/01/28/magic-the-gathering-secrets-of-strixhaven-wizards-of-the-coast)'),
  ('magic', 'Marvel Super Heroes - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD5356 $209.70 (30 packs) (phdgames.com/2026/01/29/magic-the-gathering-marvel-super-heroes-wizards-of-the-coast)'),
  ('magic', 'Marvel Super Heroes - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD5358 $455.88 (12 packs) (phdgames.com/2026/01/29/magic-the-gathering-marvel-super-heroes-wizards-of-the-coast)'),
  ('magic', 'Marvel Super Heroes - Jumpstart Booster Display', 167.76, 'verified 2026-12-20: PHD Games distributor sheet WOCD5363 $167.76 (24 packs) (phdgames.com/2026/01/29/magic-the-gathering-marvel-super-heroes-wizards-of-the-coast)'),
  ('magic', 'The Hobbit - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD5658 $209.70 (30 packs) (phdgames.com/2026/05/05/magic-the-gathering-the-hobbit-wizards-of-the-coast)'),
  ('magic', 'The Hobbit - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD5660 $455.88 (12 packs) (phdgames.com/2026/05/05/magic-the-gathering-the-hobbit-wizards-of-the-coast)'),
  ('magic', 'Star Trek - Play Booster Display', 209.70, 'verified 2026-12-20: PHD Games distributor sheet WOCD5894 $209.70 (30 packs) (phdgames.com/2026/08/31/magic-the-gathering-star-trek-wizards-of-the-coast)'),
  ('magic', 'Star Trek - Collector Booster Display', 455.88, 'verified 2026-12-20: PHD Games distributor sheet WOCD5896 $455.88 (12 packs) (phdgames.com/2026/08/31/magic-the-gathering-star-trek-wizards-of-the-coast)'),
  ('magic', 'Reality Fracture - Play Booster Display', 164.70, 'verified (derived) 2026-12-20: Wizards of the Coast "Play/Booster Pack: $5.49" x 30 packs (magic.wizards.com/en/news/feature/collecting-reality-fracture)'),
  ('magic', 'Reality Fracture - Collector Booster Display', 323.88, 'verified (derived) 2026-12-20: Wizards of the Coast "Collector Booster: $26.99" x 12 packs (magic.wizards.com/en/news/feature/collecting-reality-fracture)'),
  ('magic', 'Nauctis: The Sunken Realm - Booster Display', 164.70, 'verified (derived) 2026-12-20: Wizards of the Coast "Play/Booster Pack: $5.49" x 30 packs (magic.wizards.com/en/news/feature/collecting-nauctis-the-sunken-realm)'),
  ('magic', 'Nauctis: The Sunken Realm - Collector Booster Display', 323.88, 'verified (derived) 2026-12-20: Wizards of the Coast "Collector Booster: $26.99" x 12 packs (magic.wizards.com/en/news/feature/collecting-nauctis-the-sunken-realm)')
)
UPDATE public.sealed_products s
   SET msrp_usd = v.msrp, msrp_source = v.src, updated_at = now()
  FROM v
 WHERE s.game = v.game AND s.name = v.name;
