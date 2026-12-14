-- Allow method 'wallet_total_match' on ufc_aptos_wallet_links: a Flow address whose total burned
-- UFC moments in the mainnet26 window (2025-07-25..10-23) equals exactly one Aptos wallet's total
-- minted (and vice versa). Used for the Aug 2025 launch-week wave, where mint txs paid up to 32
-- wallets each. refresh_ufc_aptos_wallet_links() only upserts method='burn_mint_match', so these
-- rows are never rewritten by it. No functions touched.
-- Revert: ALTER TABLE ... DROP CONSTRAINT ufc_aptos_wallet_links_method_check, ADD CONSTRAINT
--   ufc_aptos_wallet_links_method_check CHECK (method = ANY (ARRAY['burn_mint_match','user_stated','moment_identity_match']))
--   after DELETE FROM public.ufc_aptos_wallet_links WHERE method = 'wallet_total_match'.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.ufc_aptos_wallet_links
  DROP CONSTRAINT ufc_aptos_wallet_links_method_check,
  ADD CONSTRAINT ufc_aptos_wallet_links_method_check
    CHECK (method = ANY (ARRAY['burn_mint_match'::text, 'user_stated'::text, 'moment_identity_match'::text, 'wallet_total_match'::text]));