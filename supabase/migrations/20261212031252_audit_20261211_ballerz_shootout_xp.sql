-- audit_20261211_ballerz_shootout_xp
-- Expected points of one Streetball Shootout rack for each Baller, barefoot, from the deployed
-- StreetballShootout contract (read 2026-12-11): ten shots — 2 dunks (1 pt, chance dunks−15 %),
-- 3 midrange (2 pts, shooting−30 %), 3 threes (3 pts, shooting−42 %), 2 trick shots (4 pts,
-- playmaking−50 %); each skill capped at 99, a chance never below 0. Max 14.87 (all 99s).
-- Same formula in lib/flow-items/streetball-gear.ts (shootoutExpected), pinned by tests.
-- A stored generated column (10k rows; brief rewrite) + an index for the catalog's Shootout sort.
-- Revert: alter table public.ballerz_templates drop column shootout_xp;
set local lock_timeout = '3s';
alter table public.ballerz_templates add column if not exists shootout_xp numeric generated always as (
  round((2 * greatest(least(dunks, 99) - 15, 0)
       + 6 * greatest(least(shooting, 99) - 30, 0)
       + 9 * greatest(least(shooting, 99) - 42, 0)
       + 8 * greatest(least(playmaking, 99) - 50, 0))::numeric / 100, 2)
) stored;
create index if not exists ballerz_templates_shootout_xp_idx on public.ballerz_templates (shootout_xp desc nulls last, template_id);
comment on column public.ballerz_templates.shootout_xp is 'Expected points of one Streetball Shootout rack without a Sneaker (contract formula, read 2026-12-11).';
