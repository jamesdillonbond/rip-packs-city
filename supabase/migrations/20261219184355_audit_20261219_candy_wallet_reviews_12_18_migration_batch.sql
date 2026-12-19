-- 2026-12-19 (Claude Code cloud, attended; Trevor: "You do it all").
-- The nine candy_house_wallet_candidates flagged 12-18/19 are COLLECTORS: a Candy
-- legacy-migration batch. scripts/candy-wallet-origin-trace.mjs (GHA run 50524978895)
-- sampled 24 transactions per wallet: every one but a single transfer is a Core
-- CreateV2 mint into the wallet with Candy fee payer 2K9BZn, none signed by the
-- wallet, all starting 6:51 AM PT 12-18 (most within 21-42 min). Same signature as
-- the 12-11 J3XX review (migration 20261212015402). None ever bought, sold or listed.
-- Effect: refresh_candy_house_wallet_candidates() skips reviewed wallets, so the
-- next run (7:49 PM PT) retires them; they keep ranking on the holder boards.
-- REVERT: DELETE FROM public.candy_wallet_reviews WHERE reviewed_at::date = '2026-12-19'
--   AND reviewed_by LIKE 'Claude Code under Trevor%2026-12-19';
DO $guard$
BEGIN
  IF (SELECT count(*) FROM public.candy_wallet_reviews) <> 1 THEN
    RAISE EXCEPTION 'expected exactly the 12-11 review row before this migration';
  END IF;
END
$guard$;

INSERT INTO public.candy_wallet_reviews (wallet_address, verdict, reason, evidence, reviewed_by) VALUES
  ('8UDAnWbPVNveCsDtpmoQQS3KYEq8kHfZed9SautcoGHf', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 23 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',1213,'chain_signatures',1562,'first_tx_pt','12/18/2026, 6:51:24 AM','span_min',1518,'sampled',24,'create_v2',23,'transfer',1,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('98sE7bzzTayFYEdZQwM5vRyRK6jQ17E7Uukxt7ku639q', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',1003,'chain_signatures',944,'first_tx_pt','12/18/2026, 6:51:36 AM','span_min',21,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('9JkaWnMsjhfFESmN6Hf31XztyDotnjcbmgMd9PnFxAFU', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',824,'chain_signatures',812,'first_tx_pt','12/18/2026, 6:51:34 AM','span_min',21,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('4fDAkA6FWWixPeAsFsWsxA3vNsp2PbJTZ52PzCWjcGFA', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',748,'chain_signatures',806,'first_tx_pt','12/18/2026, 6:51:56 AM','span_min',21,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('6hgwrY6tuC7G91zhMqzcQyd6KLSasHQeebF77oHwppJa', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',682,'chain_signatures',657,'first_tx_pt','12/18/2026, 6:51:59 AM','span_min',21,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('4r36Y4RFvprJ9qiKey8maQGXAbMkyJzg2Xpe8XfUHsCt', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',664,'chain_signatures',831,'first_tx_pt','12/18/2026, 6:51:35 AM','span_min',42,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('E4zSxWxFdQK5KqWQu1Fkp5jT4Gd67unFLqyVLN5ggsbA', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',584,'chain_signatures',626,'first_tx_pt','12/18/2026, 6:51:27 AM','span_min',21,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('ADUTUxfFtYEH54FphVt725CgE19WkTQtsyz7zKLFDr4o', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',559,'chain_signatures',470,'first_tx_pt','12/18/2026, 11:19:58 AM','span_min',7,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19'),
  ('2MpN63P8vi8h7YpJiTebZ73LQ3Npnx5eRusCg8yLVqRt', 'collector',
   'Late Candy migration batch of 12-18 (from 6:51 AM PT): 24 of 24 sampled transactions are Core CreateV2 mints into this wallet with Candy fee payer 2K9BZn, 0 signed by the wallet — a customer''s legacy cards minted to their Candy Wallet, not cards moved in from other owners (same signature as the 12-11 J3XX review).',
   jsonb_build_object('measured_at','2026-12-19','wmc_rows',530,'chain_signatures',583,'first_tx_pt','12/18/2026, 6:51:35 AM','span_min',34,'sampled',24,'create_v2',24,'transfer',0,'wallet_signed',0,'fee_payer','2K9BZn (Candy)','market_activity',jsonb_build_object('sales',0,'listings',0),'trace','GHA run 50524978895, scripts/candy-wallet-origin-trace.mjs'),
   'Claude Code under Trevor''s request (''You do it all''), 2026-12-19')
ON CONFLICT (wallet_address) DO NOTHING;

DO $post$
BEGIN
  IF (SELECT count(*) FROM public.candy_wallet_reviews WHERE verdict = 'collector') <> 10 THEN
    RAISE EXCEPTION 'expected 10 collector reviews after insert';
  END IF;
END
$post$;
