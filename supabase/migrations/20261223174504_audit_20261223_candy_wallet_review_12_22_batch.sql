-- 2026-12-23 ~9:45 AM PT (Cowork cloud; Trevor 9:03 AM PT: "Keep going and make sure nothing is left unresolved").
-- The candy_house_wallet_candidates row flagged by the 8:33 AM PT monitor (inbox 2026-12-23T1636Z item 1) is a COLLECTOR:
-- another late legacy-migration batch, this one from 12-22. scripts/candy-wallet-origin-trace.mjs (GHA run 51396317108)
-- read 494 signatures (listing complete), sampled 24: every one a Core CreateV2 mint into the wallet with Candy fee payer
-- 2K9BZn, none signed by the wallet, 8:46-8:51 AM PT 12-22 (span 5 min). Control in the same run: 3k82D7
-- (reviewed 20261222062802) read 568 signatures and 24/24 CreateV2 again.
-- The filing's falsifier (transfers in, signed by the wallet) was not met.
-- Effect: refresh_candy_house_wallet_candidates() skips reviewed wallets, so its next run (7:49 PM PT) retires the row.
-- REVERT: DELETE FROM public.candy_wallet_reviews WHERE wallet_address = 'HVYyDNCJnsbBtsnMMsPzufEPuWkaeEddBNpBVmXpAhfY';
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.candy_wallet_reviews WHERE wallet_address = 'HVYyDNCJnsbBtsnMMsPzufEPuWkaeEddBNpBVmXpAhfY') THEN
    RAISE EXCEPTION 'this wallet is already reviewed; re-read candy_wallet_reviews';
  END IF;
END
$guard$;

INSERT INTO public.candy_wallet_reviews (wallet_address, verdict, reason, evidence, reviewed_by) VALUES
  ('HVYyDNCJnsbBtsnMMsPzufEPuWkaeEddBNpBVmXpAhfY', 'collector',
   'Late Candy migration of 12-22 (from 8:46 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners.',
   jsonb_build_object('measured_at','2026-12-23','wmc_rows',876,'candidate_rows',866,'chain_signatures',494,'listing_complete',true,'first_tx_pt','12/22/2026, 8:46:26 AM','span_min',5,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','trace','GHA run 51396317108, scripts/candy-wallet-origin-trace.mjs','control','3k82D7: 568 signatures, 24/24 CreateV2'),
   'Cowork under Trevor''s request (''Keep going and make sure nothing is left unresolved''), 2026-12-23');
