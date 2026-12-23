-- 2026-12-23 ~11:55 AM PT (Cowork cloud; Trevor 11:29 AM PT "Yes do it all": automate the Candy migration-batch
-- wallet reviews). The new lane candy-wallet-auto-review (scripts/candy-wallet-auto-review.mjs, GitHub workflow
-- candy-wallet-auto-review.yml, twice a day) reports rows_found = the house-wallet candidates it was handed. There
-- are none except in the hours after Candy runs a legacy-migration batch or opens a buyback wallet (12-08, 12-18,
-- 12-21, 12-22 so far), so a run of zeros after a batch is its normal state. check_zero_yield_lanes() would list it
-- as soon as a batch aged out of the recent window. Suppressed WITH the lane, with the table's re-check condition.
-- No schema change. REVERT: DELETE FROM public.pipeline_zero_yield_suppressions WHERE pipeline = 'candy-wallet-auto-review';
INSERT INTO public.pipeline_zero_yield_suppressions (pipeline, reason, added_by) VALUES
('candy-wallet-auto-review',
 'EVENT-DRIVEN LANE, suppressed with its first ship 2026-12-23. It reviews the wallets on candy_house_wallet_candidates, and that list is empty except after Candy runs a legacy-migration batch or opens a buyback wallet (batches so far 12-08, 12-18, 12-21, 12-22: 15 wallets). Zero candidates on most runs is correct, and the independent instrument is the trust arm candy_house_wallet_candidates, which stays red for any wallet this lane did not review. RE-CHECK CONDITION: remove this row if candy_house_wallet_candidates holds a row for more than 24 hours while this lane''s runs report 0 candidates, or while it has no run at all.',
 'cowork-cloud 2026-12-23 under Trevor''s request (''Yes do it all'')')
ON CONFLICT (pipeline) DO NOTHING;
