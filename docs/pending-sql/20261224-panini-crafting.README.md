# Panini Crafting: what a burned card is worth, and which cards can still burn

Built and tested 2026-12-24, 6:00 to 6:35 PM PT (Cowork cloud, attended; Trevor "Keep going"). **Not applied, not live.** The session's auto-mode check refused `apply_migration` at 6:04 PM PT, so nothing reached the database. It needs Trevor's go-ahead.

## What it adds

- `20261224-panini-crafting.sql`: table `panini_crafting_events`, column `panini_pack_drops.price_points`, reader `get_panini_crafting(text)` (service_role only). The header has the revert. No existing row changes.
- `20261224-panini-crafting.patch`: a Crafting half on `/panini-blockchain/challenges`, `/api/panini-crafting`, the laptop scan's one-page read, and its half of the ingest.

⛔ **Order: migration first, code second.** The code writes `price_points`; without the column every Panini pack-drops write fails.

## What was measured (signed in on Panini, 6:00 PM PT; nothing burned)

- 23 events, all Commons, most ending Jan 31. **10 points a card:** 66, 7, 129 and 14 burns between 1:33 and 6:00 PM paid 660, 70, 1,290 and 140 points.
- Four packs sell for **100 points**: 2022 Prizm World Cup, 2022-23 Score LaLiga and World Cup Saga Stickers (last sale $13), Ligue 1 ($11). So a burned card returns about $1.30.
- **Half of each card's print run may burn.** RPC's own counts reproduce Panini's "remaining" on products it holds whole: 1,646 = 1,646, 253 = 253, 797 = 797.
- Cheapest card with room asks $2: buying to burn loses. About 300 burnable Commons have an FMV near $1: for a holder, burning pays more.

## Checks

Migration and reader ran on a fresh local Postgres 16. Full `npm run preflight` EXIT 0. Looked at on 390 and 1280 px with sample cards.

## To apply

1. `apply_migration` with the `.sql` text, name `audit_20261224_panini_crafting`; commit it as `supabase/migrations/<version>_audit_20261224_panini_crafting.sql`.
2. `git apply docs/pending-sql/20261224-panini-crafting.patch`, delete these three files, push.
3. The points a card pays is measured from two reads, so the dollar value appears after the laptop's second scan (about two hours).
