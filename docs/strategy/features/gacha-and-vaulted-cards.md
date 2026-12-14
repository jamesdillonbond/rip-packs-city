# Vaulted-card gacha and tokenized graded cards

Owner: Trevor. Started 2026-12-13. Scoping doc (Claude Docs): https://claude.ai/artifact/JqdHXqpAe8c7fgVT6sq18L

## Stance

RPC is the honest scorekeeper for vaulted-card gacha (Courtyard, Collector Crypt, Beezie, Phygitals, and the front-ends that
resell their packs: OpenSea, Jupiter, Solflare, Rarible, Trust Wallet). RPC measures machines and prices cards. It does not run a
machine, hold cards or money, earn referral fees, or promote pulls. Trevor approved a PUBLIC board on 2026-12-13 ("Public is fine").

## What is live

- **`/insights/gacha`** (2026-12-13): every Courtyard vending machine with price, Courtyard's stated EV, buyback ratio, odds bands,
  the chance a pull is worth the price, the typical pull band, pulls and spend, and the SELL-BACK RETURN
  (buyback ratio × stated EV ÷ price). `?machine=` opens one machine's bands, showcase cards and cards that left the showcase.
- **Data:** `gacha_machines`, `gacha_machine_snapshots` (a row when terms change, at least daily), `gacha_machine_cards`
  (showcase cards with grader + cert), `gacha_fetches` (pg_net state), view `v_insights_gacha_machines`, helper
  `gacha_odds_stats(jsonb, numeric)`. Writer `refresh_gacha_courtyard()`, pg_cron `rpc-gacha-courtyard-refresh` (job 1021),
  every 15 min at :04/:19/:34/:49. Migration `20261214003645_audit_20261213_gacha_machines_courtyard.sql`.
- **Source:** Courtyard's own public API, `https://api.courtyard.io/vending-machines` (no auth). That is an official source, so
  it meets the data-sourcing rule; Dune and scraper APIs (ReefAPI, Crawlora, Apify) were discovery only.

## Facts measured 2026-12-13

- 120 machines, 117 with odds. `buybackRatio` is 0.846 on every machine (a 90 % offer less the 6 % fee in Courtyard's NFT terms).
- Stated EV is 96–100 % of price. Sell-back return is 81.2–84.6 %. Chance a pull is worth the price: 12–50 %.
- Pulls in 24 h: 51,916; spend $1.23M in 24 h, $43.6M in 30 days (Courtyard's pull counts × price).
- Courtyard metadata carries Grader, Serial (= cert), Grade, Set, Year, Card Number and Event (= the pack a card came from); the
  token id is a hash of the item's fingerprint. Buybacks run mostly through router `0x7c57…e50e` into treasury `0x66db…e642`
  ($49.7M across 1.66M payouts in the 30 days to 12-13), with a smaller share as marketplace sales to the same treasury.
  Contract list: Project doc `claude/vaulted-card-gacha-census-2026-12-13.md`.

## Rules

- Platform figures (stated EV, card FMV, insured value, buyback ratio) are stored as the platform's and labelled so. Never RPC FMV.
- A buyback fill and a pull are not sales. Comps exclude every transfer into a buyback wallet.
- Odds are measured against the live pool; bought-back cards refill it.
- The cert (grader + number) is the identity across platforms, never the token. Key tokens by platform, chain and contract.
- Units are "Cards". Pricing confidence stays internal.

## Next

1. Collector Crypt (Solana) and the OpenSea / Jupiter front-ends: find an official machine feed, then add it as a second platform.
2. Phase 2: one price per graded cert from real trades (Courtyard marketplace peer sales first), then vaulted Cards in a portfolio
   by address — inside the physical-cards prototype (`docs/physical/README.md`).
3. Watch odds churn: `gacha_machine_snapshots` counts how often Courtyard changes a machine's terms.
