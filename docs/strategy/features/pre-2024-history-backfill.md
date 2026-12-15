# Pre-2024 wallet history backfill — scoping (2026-12-14)

Mirror of the Project doc `claude/scoping-2026-12-14-pre-2024-wallet-history-backfill.md`. Status: SCOPED, not built.

## Gap

- `sales` holds 2020–23 Top Shot prices but almost no parties: rows with a buyer — 2020 3/78,045 · 2021 1,211/167,152 · 2022 23,501/160,145 · 2023 166,866/699,201. From 2024 every row has both.
- `moment_acquisitions` and `wallet_reconstructed_rips` only see Moments a wallet still holds, so early pulls and buys that were later sold are invisible.
- Custodial-era pack prices were paid inside Dapper and are not on chain.

## Source

Dune `flow.cadence_events` (partitioned by `block_date`) has full Flow event history from 2021: 2021-03-01 held 2.27M events, 1.48M of them Top Shot. Flow's archive node serves only the current spork.

Measured on rigged (0xf77bf547fccf6656), TopShot Deposit/Withdraw naming the address: 2021 1,952/536 · 2022 16,241/13,308 · 2023 15,535/12,741. Cost 7.8 credits (medium engine; small times out at 2 min). Trades carry `TopShotMarketV3.MomentPurchased` {id, price, seller} in the same transaction.

## Recoverable

- Moment buys/sells 2020–23 with price and counterparty — yes.
- Custodial pack deliveries, including later-sold pulls — yes.
- Gifts/transfers — yes.
- Custodial pack cost — no; use the drop's retail (`retail_inferred`).
- All Day 2021–23 — same approach.

## Plan

1. Per-wallet query, proven on rigged against the counts above.
2. New history table keyed by tx hash; loader via pg_net from a committed data file (dune-proxy redeploy is pending).
3. Binder reads it (acquisitions, sold, packs).
4. Estate-wide pass to fill `sales` parties — price one month first (~42 monthly queries).
