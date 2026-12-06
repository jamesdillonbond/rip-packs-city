-- audit_20261206_ufc_aptos_collections_holder_counts
--
-- 2026-12-06 ~10:27 AM PT (Cowork cloud; Trevor: "Do a full audit and QA on everything related to UFC Strike ...
-- look for new features ... pipeline improvements").
--
-- ufc_aptos_collections.current_supply was read ONCE, on 2026-11-15, and never refreshed, while UFC's issuer keeps
-- minting migrations (60 mint_for batches 10-23..11-25). It is also the most useful UFC number RPC does not show:
-- 526,487 of 1,990,001 minted Moments (26.5 %) exist on Aptos — the rest never left Flow, where nothing trades —
-- so an edition minted to 1,309 can have a tradable float of a few hundred.
--
-- This adds the columns the new lane scripts/ufc-aptos-supply.mjs fills (workflow ufc-aptos-sales-ingest.yml step 5):
--   holders          distinct Aptos accounts holding >= 1 token of the collection (store + issuer included)
--   issuer_held      tokens held by UFC's store wallet (0x8a94...8e7f) or the issuer (0x80f6...6cdb)
--   holders_read_at  when those two were read (current_supply keeps its own supply_read_at)
-- Read by lib/ufc-aptos-floor.ts for the edition page ("On Aptos" tile, % Listed). NULL = not read yet, never 0.
-- No new grants: the table is service-role only (RLS on, anon/authenticated revoked) and stays so.
--
-- Revert: ALTER TABLE public.ufc_aptos_collections DROP COLUMN holders, DROP COLUMN issuer_held, DROP COLUMN holders_read_at;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.ufc_aptos_collections
  ADD COLUMN IF NOT EXISTS holders integer,
  ADD COLUMN IF NOT EXISTS issuer_held integer,
  ADD COLUMN IF NOT EXISTS holders_read_at timestamptz;

COMMENT ON COLUMN public.ufc_aptos_collections.holders IS 'Distinct Aptos accounts holding >= 1 token (store + issuer included). scripts/ufc-aptos-supply.mjs. NULL = not read yet.';
COMMENT ON COLUMN public.ufc_aptos_collections.issuer_held IS 'Tokens held by the UFC Strike store wallet or the issuer account. NULL = not read yet.';
