# gacha-onchain-backfill-20261214.txt

One-time backfill of `public.gacha_onchain_cohorts` (2026-12-14): Dune query 9304703, execution
01M9VKYW7KKH8TG8B01JGVA90E, `days_back` = 60 → pull dates 2026-10-09 … 2026-12-07, 2,035 rows, 27.5 credits.
Public Polygon aggregates only (no addresses, no hashes).

Encoding, `;`-separated: `MMDD` (year 2026) + path code + fields.
- `P<price>,<cards>,<usdc_paid>,<cards_sold_back_7d>,<usdc_back_7d>` — pack_contract, USDC-paid
- `U<cards>` — pack_contract_unpaid · `R<cards>` — relayer

Loaded through pg_net from this file's raw GitHub URL (the dune-proxy worker could not yet be redeployed with the
query id). Kept as the record of what was loaded; the daily lane rewrites the newest 3 closed dates.
