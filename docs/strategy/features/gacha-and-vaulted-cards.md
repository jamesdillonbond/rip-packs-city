# Vaulted-card gacha and tokenized graded cards

Owner: Trevor. Started 2026-12-13. Scoping doc (Claude Docs): https://claude.ai/artifact/JqdHXqpAe8c7fgVT6sq18L

## Stance

RPC is the honest scorekeeper for vaulted-card gacha (Courtyard, Collector Crypt, Beezie, Phygitals, and the front-ends that
resell their packs: OpenSea, Jupiter, Solflare, Rarible, Trust Wallet). RPC measures machines and prices cards. It does not run a
machine, hold cards or money, earn referral fees, or promote pulls.

## ⛔ Platform APIs are off-limits — PUBLIC CHAIN DATA ONLY (Trevor, 2026-12-13 ~6:40 PM PT)

The first board (`/insights/gacha`, live ~5 PM PT 12-13) read Courtyard's API every 15 minutes and republished its odds, stated
values and showcase cards. That evening it was taken down, because:

- **Courtyard Terms of Service** (last updated 2024-12-23; https://intercom.help/courtyardio/en/articles/13854269-terms-of-service):
  §11.1 licenses the service for personal, non-commercial use only and excludes data mining / robots / extraction and public
  display of Content; §14.8 bars any robot, crawler, scraper, script or other automated means Courtyard has not authorised.
- **Collector Crypt Terms** (collectorcrypt.com/terms-of-service): bars "any robot, spider, or other automatic device, process or
  means to access the Website for any purpose, including monitoring or copying", and copying / republishing any part of the
  Service without express written consent. So its public `gacha.collectorcrypt.com/api/machines` feed was NOT built on.
- RPC had already recorded this for Courtyard on 2026-11-22 (`lib/physical/courtyard-trades.ts` header: card identity "needs a
  data partnership"). The board was built without re-reading it. **Before using any platform's API, read its terms.** An
  unauthenticated, public endpoint is not permission.

Trevor's choices: take the board down; cover gacha from **on-chain returns only** (what rippers paid and got back, read from the
public chain — no platform API, so odds and stated values cannot be shown). A platform's data comes back only with written
permission.

## What was removed (2026-12-13 evening)

- Page `/insights/gacha`, API `/api/public/insights/gacha`, `lib/insights/gacha-board.ts`, their tests, and every link (insights
  index card, Packs menu entry, sitemap, `llms.txt`, smoke list, board registry).
- pg_cron `rpc-gacha-courtyard-refresh` unscheduled; anon / authenticated read revoked on `v_insights_gacha_machines`,
  `gacha_machines`, `gacha_machine_snapshots`, `gacha_machine_cards` (the read policies were dropped). Migration
  `20261214022956_audit_20261213_gacha_courtyard_takedown.sql`. The tables stay, service-role only, holding one evening of
  Courtyard data; `refresh_gacha_courtyard()` stays defined but has no caller.

## Facts measured 2026-12-13 (from the chain, Dune)

- Courtyard (Polygon) buybacks run mostly through router `0x7c57…e50e` into treasury `0x66db…e642` ($49.7M across 1.66M payouts
  in the 30 days to 12-13), with a smaller share as marketplace sales to the same treasury. Contract list: Project doc
  `claude/vaulted-card-gacha-census-2026-12-13.md`.
- Collector Crypt (Solana): pulls are paid in USDC to its gacha wallets (same doc).

## Rules

- Public chain data only, unless a platform grants written permission.
- A buyback fill and a pull are not sales. Comps exclude every transfer into a buyback wallet.
- The cert (grader + number) is the identity across platforms, never the token. Key tokens by platform, chain and contract.
- Units are "Cards". Pricing confidence stays internal.

## Next

1. On-chain returns board: per platform and day, what rippers paid into the machines and what the platform paid back on
   buybacks, from public chain data only.
2. Phase 2 (unchanged): one price per graded cert from real peer trades, then vaulted Cards in a portfolio by address — inside the
   physical-cards prototype (`docs/physical/README.md`). Card identity for Courtyard still needs a data partnership.
