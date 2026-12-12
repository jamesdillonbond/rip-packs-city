-- audit_20261211_sneakerz_rarity_tier
--
-- Sort key for Gaia's six Sneakerz rarities, rarest first by how many exist (read 2026-12-11):
-- Iconic 501 · Custom 732 · Legendary 1,500 · Rare 4,002 · Uncommon 5,400 · Common 8,600.
-- PostgREST cannot order by a custom list, so the catalog's Rarity sort orders by this column.
-- Revert: alter table public.sneakerz_templates drop column rarity_tier;

set local lock_timeout = '3s';

alter table public.sneakerz_templates
  add column if not exists rarity_tier smallint generated always as (
    case rarity when 'Iconic' then 1 when 'Custom' then 2 when 'Legendary' then 3 when 'Rare' then 4 when 'Uncommon' then 5 when 'Common' then 6 end
  ) stored;
create index if not exists sneakerz_templates_tier_idx on public.sneakerz_templates (rarity_tier, sneaker_number);
