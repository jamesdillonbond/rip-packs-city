# Trust Health `offer_edition_gap_max_usd` BREACH (74 vs 50): one $80 edition offer from June on Anthony Edwards Holo Icon `53:2453` that Top Shot's own top offer ($6) does not show

- **Filed by:** rpc-daytime-monitor, Sun 12-06 5:06 PM PT
- **Priority:** MEDIUM (a trust-board breach; one edition, one offer)
- **Source:** `rpc_ops_snapshot()` → `trust_health_breaches`; `v_offer_sanity_flags`; `offers`

## What was read (read-only, 12-06 ~5:05 PM PT)

- `v_rpc_trust_health.offer_edition_gap_max_usd` = **74.00**, status BREACH (breach_at 50). The board has read 0–5 here for months (ledger 11-16, 11-23; inbox 09-08).
- The whole breach is ONE row of `v_offer_sanity_flags` (has_sub_serial = false, past the grace arms):
  `53:2453` Anthony Edwards — Holo Icon · `chain_open_offers` 2 · `chain_max_offer` **$80.00** · `gql_highest_offer` **$6** · flag `chain_exceeds_gql` · `top_offer_created_at` **2026-06-29 1:47 AM PT** · `offers_refreshed_at` 12-06 4:46 PM PT.
- The two `offers` rows with `status='open'` for that edition (Top Shot, collection-scoped):
  - `127543351511324` · `edition` · $80.00 · created 2026-06-29
  - `103354095795227` · `edition` · $6.00 · created 2026-09-27
- The sweep ran on this edition 19 minutes before the read, and the source still names $6 as the top offer.

## Two readings — not settled here

1. **A phantom open offer (more likely on its face, NOT measured):** the $80 offer was cancelled, filled or lapsed on chain and our `offers` row never got its close event, so it still reads `open` five months later. That is the add-only refresh shape (CLAUDE.md, Honesty: an add-only refresh never retires what its source stopped returning). If so, the metric is right to fire, but the defect is in `offers` status upkeep, not in `edition_offers`.
2. **A real offer the edition-grain surface is missing:** the metric's own `catches` text. Then the $80 bid belongs on the edition's page.

Why it crossed today and not before is unknown: the $80 row is five months old, so either it was re-opened or re-written recently, or the $6 GQL top moved under a different earlier top. Nothing here shows which.

## Suggested action (night pass)

1. Read offer `127543351511324`'s state on chain (or the Top Shot offer by id through the existing proxy). Gone → close the row through the normal writer path. Then grep how many other `offers` rows are `open` and older than ~90 days with no matching GQL top. If there are many, that count is the finding, not this one row.
2. Still open on chain → it is reading 2; find why `raise_edition_offers_from_chain` / offers-sweep does not surface it.
3. Do NOT raise `breach_at` and do NOT add a suppression: either outcome removes the cause.

Not observed under a saturation spell in the sense of 1c (no timeout, all reads fast), though a `pg_stat_activity` sample showed 5 of 6 active sessions in IO wait at that moment. No duration claims are made here.


## Status 2026-12-06 7:28 PM PT — CLOSED (Claude Code cloud)

This was reading 2, a real bid: offer `127543351511324` is open on chain (`getOfferIds` contains it, `getDetails` → `purchased=false`), and Atlas's own edition object reported `highestOfferCents` 8000. The edition top offer on an incomplete Atlas walk now takes Atlas `highestOfferCents` as its floor (ledger 12-06 5:39 PM PT). `v_rpc_trust_health` read `offer_edition_gap_max_usd` = 0, status ok, at 7:28 PM PT. No `breach_at` change, no suppression.
