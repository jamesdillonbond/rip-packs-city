-- 2026-12-22 ~1:08 PM PT (Claude Code cloud; Trevor: "Keep going").
-- The two candy_house_wallet_candidates flagged by the 8:33 AM PT monitor (inbox 2026-12-22T1635Z) are COLLECTORS:
-- the rest of the 12-21 legacy-migration batch. scripts/candy-wallet-origin-trace.mjs (GHA run 51169704828, after
-- two fixes to the trace that same hour) sampled 24 transactions per wallet: every one is a Core CreateV2 mint into
-- the wallet with Candy fee payer 2K9BZn, none signed by the wallet, from 7:23-7:24 AM PT 12-21 (spans 10 and 12 min).
-- Control in the same run: 3k82D7 (reviewed 20261222062802) read 568 signatures and 24/24 CreateV2 again.
-- None ever bought, sold or listed (the candidate rule requires it).
-- Effect: refresh_candy_house_wallet_candidates() skips reviewed wallets, so the next run (7:49 AM PT) retires them.
-- REVERT: DELETE FROM public.candy_wallet_reviews WHERE wallet_address IN
--   ('6Ay4rdbze7KwBccCa216pD495zP7DvV5CvhX9WiHisZL', '7BunAxfPHtjZQNcFMjFoGvczSv37ybSq7coMSM9A4ZbH');
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.candy_wallet_reviews WHERE wallet_address IN
       ('6Ay4rdbze7KwBccCa216pD495zP7DvV5CvhX9WiHisZL', '7BunAxfPHtjZQNcFMjFoGvczSv37ybSq7coMSM9A4ZbH')) THEN
    RAISE EXCEPTION 'one of these wallets is already reviewed; re-read candy_wallet_reviews';
  END IF;
END
$guard$;

INSERT INTO public.candy_wallet_reviews (wallet_address, verdict, reason, evidence, reviewed_by) VALUES
  ('6Ay4rdbze7KwBccCa216pD495zP7DvV5CvhX9WiHisZL', 'collector',
   'Late Candy migration of 12-21 (from 7:24 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11, 12-19 and 12-21 reviews).',
   jsonb_build_object('measured_at','2026-12-22','wmc_rows',541,'chain_signatures',449,'first_tx_pt','12/21/2026, 7:24:07 AM','span_min',10,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','trace','GHA run 51169704828, scripts/candy-wallet-origin-trace.mjs','market_activity',jsonb_build_object('sales',0,'listings',0)),
   'Claude Code under Trevor''s request (''Keep going''), 2026-12-22'),
  ('7BunAxfPHtjZQNcFMjFoGvczSv37ybSq7coMSM9A4ZbH', 'collector',
   'Late Candy migration of 12-21 (from 7:23 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11, 12-19 and 12-21 reviews).',
   jsonb_build_object('measured_at','2026-12-22','wmc_rows',573,'chain_signatures',491,'first_tx_pt','12/21/2026, 7:23:41 AM','span_min',12,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','trace','GHA run 51169704828, scripts/candy-wallet-origin-trace.mjs','market_activity',jsonb_build_object('sales',0,'listings',0)),
   'Claude Code under Trevor''s request (''Keep going''), 2026-12-22');
