-- 2026-12-21 ~10:27 PM PT (Claude Code cloud; Trevor: "Keep going and doing all you can").
-- The two candy_house_wallet_candidates flagged by the 8:33 PM PT monitor (inbox 2026-12-22T0434Z) are COLLECTORS:
-- a Candy legacy-migration pair. scripts/candy-wallet-origin-trace.mjs (GHA run 50990012971) sampled 24
-- transactions per wallet: every one is a Core CreateV2 mint into the wallet with Candy fee payer 2K9BZn, none
-- signed by the wallet, starting 7:23-7:24 AM PT 12-21 (spans 9 and 12 min). Same signature as the 12-11 and 12-19
-- reviews (20261212015402, 20261219184355). None ever bought, sold or listed (the candidate rule requires it).
-- Effect: refresh_candy_house_wallet_candidates() skips reviewed wallets, so the next run (7:49 AM PT) retires them.
-- REVERT: DELETE FROM public.candy_wallet_reviews WHERE wallet_address IN
--   ('3k82D7kHFgS5t2ReKvABmagY8YCWqTaYr2x1MbB3UYGo', 'FQjnjaci8KKbAVXejJkQpRxGTnG7WGBmRa6HG95Bzaoc');
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.candy_wallet_reviews WHERE wallet_address IN
       ('3k82D7kHFgS5t2ReKvABmagY8YCWqTaYr2x1MbB3UYGo', 'FQjnjaci8KKbAVXejJkQpRxGTnG7WGBmRa6HG95Bzaoc')) THEN
    RAISE EXCEPTION 'one of these wallets is already reviewed; re-read candy_wallet_reviews';
  END IF;
END
$guard$;

INSERT INTO public.candy_wallet_reviews (wallet_address, verdict, reason, evidence, reviewed_by) VALUES
  ('3k82D7kHFgS5t2ReKvABmagY8YCWqTaYr2x1MbB3UYGo', 'collector',
   'Late Candy migration of 12-21 (from 7:24 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 and 12-19 reviews).',
   jsonb_build_object('measured_at','2026-12-21','wmc_rows',696,'chain_signatures',568,'first_tx_pt','12/21/2026, 7:24:27 AM','span_min',9,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','trace','GHA run 50990012971, scripts/candy-wallet-origin-trace.mjs','market_activity',jsonb_build_object('sales',0,'listings',0)),
   'Claude Code under Trevor''s request (''Keep going and doing all you can''), 2026-12-21'),
  ('FQjnjaci8KKbAVXejJkQpRxGTnG7WGBmRa6HG95Bzaoc', 'collector',
   'Late Candy migration of 12-21 (from 7:23 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 and 12-19 reviews).',
   jsonb_build_object('measured_at','2026-12-21','wmc_rows',890,'chain_signatures',1032,'first_tx_pt','12/21/2026, 7:23:41 AM','span_min',12,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','trace','GHA run 50990012971, scripts/candy-wallet-origin-trace.mjs','market_activity',jsonb_build_object('sales',0,'listings',0)),
   'Claude Code under Trevor''s request (''Keep going and doing all you can''), 2026-12-21');
