-- Pull-rate source policy, enforced in the table (2026-12-20, decided under Trevor's delegation:
-- "Do what you think is best and consider RPC long term, trends, and our users").
-- Pokémon publishes no official pull rates, and Trevor's standing rule for outside data is
-- "legitimate, strong sources — not crowdsourced" (2026-11-08). So a tcg_set_pull_rates row must be:
--   'official'       — odds the publisher itself prints (e.g. on the product or its site), or
--   'company_study'  — a named company's own measured openings with a stated sample of ≥ 1,000 packs.
-- Forum, Reddit, YouTube or single-collector tallies are not accepted. The table was empty when this
-- ran (count 0 at ~10:30 PM PT), so the NOT NULL column needs no backfill.
-- Revert: ALTER TABLE public.tcg_set_pull_rates DROP CONSTRAINT tcg_set_pull_rates_source_policy,
--         DROP COLUMN source_kind;

-- lock_timeout: the table was empty and unread when this ran; the line keeps the lock-taking-DDL guard satisfied.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.tcg_set_pull_rates
  ADD COLUMN source_kind text NOT NULL CHECK (source_kind IN ('official', 'company_study')),
  ADD CONSTRAINT tcg_set_pull_rates_source_policy
    CHECK (source_kind = 'official' OR (sample_packs IS NOT NULL AND sample_packs >= 1000));

COMMENT ON TABLE public.tcg_set_pull_rates IS
  'Expected count of each rarity bucket per booster pack, per set. Sources: official publisher odds, or a named company''s own study of >= 1,000 packs (source_kind). Never forum or social tallies. Decided 2026-12-20; see docs/physical/README.md.';
