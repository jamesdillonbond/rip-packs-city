# Daytime monitor 12-22 8:33 AM PT: `candy_house_wallet_candidates` still at BREACH (2). The two wallets reviewed last night dropped off, and two new wallets from the same batch replaced them.

Source: `rpc_ops_snapshot()` → `trust_health_breaches`, `candy_house_wallet_candidates`, `candy_wallet_reviews`, pg_cron job 1014.

## What changed
- The ledger entry for 12-21 (migration `audit_20261221_candy_wallet_reviews_12_21_migration_pair`) expected the 7:49 AM PT refresh (job 1014) to clear the arm. Job 1014 ran at 7:49 AM PT and succeeded in 35 s. `3k82D7…` and `FQjnja…` are off the candidate list as planned.
- The arm is still **2**, now for two different wallets. Both were first seen at the same time as the pair reviewed last night (12-21 1:57 PM PT census pass):
  - `6Ay4rdbze7KwBccCa216pD495zP7DvV5CvhX9WiHisZL`: 541 rows, all of them new in the last 7 days
  - `7BunAxfPHtjZQNcFMjFoGvczSv37ybSq7coMSM9A4ZbH`: 573 rows, all of them new in the last 7 days
- Neither wallet has a row in `candy_wallet_reviews`. Last night the arm showed only the two largest wallets from the batch. These two were below that cut or had not yet crossed the 500-row threshold, so a review that covers only the wallets on the arm handles a batch in pieces.

## Risk read
Low, and probably benign. The pattern matches the reviewed 12-18 and 12-21 migration batches: a large number of new census rows in one pass and no market activity. Until they are reviewed, the trust arm stays red and anyone reading it learns nothing new.

## Suggested action (night pass)
1. Run `scripts/candy-wallet-origin-trace.mjs` (the GHA run used for the 12-19 and 12-21 reviews) on both wallets. If the trace shows Core CreateV2 mints with Candy as fee payer and 0 transactions signed by the wallet, insert `collector` reviews the same way as `audit_20261221_…`.
2. In the same trace, check the whole 12-21 1:57 PM PT first-seen cohort for other wallets with 300–500 new rows, and review them in one migration so the arm does not trip again for the same batch.
3. Falsifier: if the trace shows the wallet signing transfers in from other owners, treat the wallet as a genuine house or market-maker candidate. Do not mark it `collector`.

## Also seen this tick (not new, not re-filed)
- `topshot-parallel-on-base-watch` ok=false at 6:27 AM PT: one unqueued offer fill, `53471933` (base 282:9702), pending 12,459, oldest 41.8 h. The ledger entry for 6:47 AM PT 12-22 covers this (drain-conflated-subeditions reserves its resolver trigger). Watch: 12:30 PM PT drain → `topshot-subedition-backfill` row. If no backfill row appears by 1 PM PT, the fix did not work.
- pg_cron `rpc-topshot-unsold-parallel-comps` (job 949) failed with a statement timeout at 6:53 AM PT. The runs before it succeeded in about 33 s. Vercel logs show user-facing statement timeouts and read-bound misses between 6:18 and 7:25 AM PT, inside the morning spell already filed. Recorded as a symptom only. Re-measure in a quiet window before acting. Clears if the 6:53 PM PT run succeeds.
- `apply-fmv-haircut` 12-21 (5/9 legs failed in the 12-21 afternoon spell; filed in `2026-12-21T2238Z`, `2026-12-22T0346Z`), `ufc-aptos-census` (Geomi credit cap), `ballerz-evm-read` (flowscan 403), Atlas 403 info rows: already owned.
