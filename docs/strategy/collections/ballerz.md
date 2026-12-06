# BALLERZ — collection plan (2026-11-28, PT)
> Dated snapshot; re-derive before quoting. Sibling and shared stack: [mfl.md](mfl.md).

Trevor, 2026-11-28: add BALLERZ alongside MFL and "go live with both collections".

## Where it stands

- **The market is dead on chain.** A full scan of every block of the 30 days to 2026-11-28 found **0** Gaia transfers; an 11-month sample found 0 storefront or offer sales. Its own marketplace contract (`GaiaOrder`) is pre-Cadence-1.0 and cannot run; its other venue, Flowty, closed 2026-05-14. Older history waits for Dune (2026-12-14).
- **What exists:** the Gaia contract `0x8b148183c28ff88f` sets 1, 2 and 3 are the three sets named "Ballerz" (Gaia also holds Sneakerz, Shareef O'Neal, Bryson DeChambeau and Championship Rings, which RPC does not list).
- ⚠ **A template is not a Baller.** Sets 1–3 hold 10,024 templates; `Gaia.getTotalMinted` shows **122 set-2 templates were never minted**, and sets 1 (#1–100) and 3 (#1001–1025) re-use numbers set 2 also minted. A Baller is a MINTED template, identified by (set, template): **9,902** of them (100 + 9,777 + 25). The catalog shows only those and names the Gaia set where a number repeats.

## Why carry it

It costs nothing extra (same lane, same pages, same tables as MFL), it is a basketball PFP whose holders overlap Top Shot's, and an honest catalog + wallet view is what a holder of a quiet collection can use. It is **not priced**: "too few recent sales to price one fairly" is the answer until sales return, and the lane would record them the same day.

## UI flow

Overview → Catalog (Market tab) → a Baller's page → Binder. Listed in navigation with a BETA badge; never named under FMV / pack-EV copy.

- **Overview:** 30-day tiles, top-rated Ballerz, "Who holds Ballerz", recorded sales as dated history, all 55 teams, recent sales.
- **Catalog:** search by Baller #; filter by team, body, role; sort by number, overall or any of the four ratings. Every card links to its Baller.
- **A Baller's page** (`/ballerz/item/baller/t<template>`, 12-06): overall and its rank among all 9,902, the four ratings with ranks, how many Ballerz share each trait, rank on its team, holder, sales, top teammates. Keyed by Gaia **template**, because every minted Baller has one and RPC knows the NFT id only for Ballerz it has located. `/ballerz/item/baller/<nft id>` resolves to the same page (canonical = the template URL).
- **Binder:** a wallet's Ballerz read live from Gaia (non-Ballerz Gaia sets filtered out), each with team, overall and ratings.

**2026-11-29:** signed in, the BALLERZ binder opens the collector's saved Dapper wallet with no address box (shared `ItemBinder` fix, 9ed0426; verified 9 Ballerz on Trevor's account). Baller art: Gaia's Display thumbnail is `ipfs://<folder-cid>/<n>.png`. Stored (`flow_items`, `ballerz_templates`) as `https://ipfs.filebase.io/ipfs/…` and rendered through the same-origin proxy `/api/public/ipfs-media/<cid>?f=<n>.png`, which races four gateways (ledger 11-29 8:45, 9:20 and 10:55 PM PT; `lib/flow-items/media.ts`, `lib/ipfs-media.ts` `IPFS_DIR_FILE_RE`). ⛔ Never hotlink `ipfs.io`: it answers a browser with a Cloudflare bot check, so every image blanks (`DeadImageGuard`). Verified in Chrome: 9/9 binder cards, 15/15 overview images.

## Holder census (2026-12-06)

The 11-28 plan waited on Dune for a Gaia Deposit history to learn (a) who holds Ballerz and (b) which NFT id is which Baller. Neither needs it.

- `Gaia.Collection.getIDs()` is public, and one script answers for **1,000 addresses in ~0.4 s** (measured 12-06 from the cloud sandbox). So the lane asks **every Flow wallet RPC knows** for its Gaia NFTs, then reads each NFT from its holder (the same holder read the sale ingest uses) for set, template and traits.
- Wallet list: `public.flow_wallet_candidates` — add-only, seeded 12-06 with 73,941 addresses (sales buyers and sellers, Pinnacle sales, MFL/BALLERZ sale parties, cached wallets, Top Shot ownership, usernames, saved wallets), topped up on each run from the last 3 days (`refresh_flow_wallet_candidates`).
- Lane: `GET/POST /api/flow-items-indexer?mode=census` (`lib/flow-items/census.ts`), pipeline `ballerz-holder-census`, daily at 3:17 AM PST from `vercel.json`; by hand: the "Flow items backfill" workflow with `task=census`.
- Writes `flow_items` (kind `baller`: NFT id, template, traits, holder). A holder is retired (`holder_address` NULL) only when THIS run read that wallet and it no longer lists the Baller; a batch that failed to scan retires nothing and fails the run.
- **Between runs (12-06):** the 10-minute lane reads `Gaia.Deposit` over its block range. A deposited Baller is re-read from the wallet it arrived in and stored with that holder; an unseen wallet joins `flow_wallet_candidates` (source `gaia_deposit`). Counts in `pipeline_runs.extra.gaia_deposits` of `flow-items-indexer`. The route's limit is 600 s since 12-06 (the census used 160 s over 296,591 wallets).
- **Shared numbers (12-06):** a Baller number is not unique. Gaia set 1 re-uses #1–100 and set 3 re-uses #1001–1025 with the same ratings and look but other teams (8 of the 55 teams exist only in set 1), and two numbers repeat inside the main set: 127 numbers in all. A Baller's page links every other Baller with its number and names each one's set; page titles of sets 1 and 3 carry "(Gaia set N)". Five main-set numbers (#1001–1005) were minted twice with the same team and art; those ten page titles carry "(Gaia template N)". A failed read of that list shows nothing rather than "no other".
- **Watch (12-06):** `ballerz-holder-census` is on `pipeline_cadence_watchlist`, armed: 27 h silent or 51 h without a success raises it (migration `20261206202118`).
- **No deposit history walk (12-06, measured):** walking the year of blocks the access node serves for `Gaia.Deposit` would cost about 141,000 requests. The sample above found 0 deposits in 120,000 blocks, so it would name at most a few hundred receiving wallets, most already known. The unlocated Ballerz have not moved since before 2025-12-29; Dune's older history (12-16 task) is the route.
- ⚠ **It is a census of the wallets RPC knows, not of the chain.** A Baller in a wallet RPC has never seen stays unlocated. Every reader says "found", never "all holders". Coverage = `get_ballerz_holder_board()` → `located` of `total`.
- **First run, 12-06 10:51 AM PT (workflow `task=census`, 88 s, ok):** 73,959 wallets scanned, 0 batches failed; 2,019 hold Gaia NFTs (19,866 NFTs, 14,018 of them other Gaia sets); **5,848 of 9,902 Ballerz located (59 %) in 1,434 wallets**, 5,848 written, 0 unread. Read back: 5,848 distinct templates, every one a minted template of the matching set, no row without a holder, all 49 sale NFTs present. The largest holder found is `0x85ba66d7c1735c27` (281 Ballerz, 818 Gaia NFTs, no RPC username) — not confirmed as a person or a custody account; add it to `flowty_excluded_addresses` if it turns out to be one.
- **Wider list, 12-06 11:01 AM PT:** the wallet list grew to 296,591 (pack openers, Atlas market parties, recovered sale counterparties, Pinnacle and MFL wallets, Flowty loan parties; `source = 'widen_20261206'`). Second run: ok, 160 s, **7,591 of 9,902 located (77 %) in 2,165 wallets**. By set: main set 7,591 of 9,777; Gaia sets 1 and 3: 0 of 125 — none of those is in any wallet RPC knows. ⚠ 160 s of the route's 300 s budget: near ~500k wallets, raise `maxDuration` or the scan concurrency.
- `0x85ba66d7c1735c27` read on chain 12-06: no contracts, 31 public collections (Doodles, Flunks, Top Shot, All Day…) — a collector, kept on the board.
- **Third run, 12-06 11:52 AM PT (300,172 wallets, 183 s):** **7,641 located** — 7,618 with collectors in 2,178 wallets, 23 in the project's own wallet. Unlocated 2,261: 2,159 of the main set, all 100 of Gaia set 1, 2 of set 3. Every wallet-bearing table RPC has is now on the list, plus the 2023 Flowty sellers that hold Gaia NFTs; the next source is a Dune Gaia Deposit history (credits spent until 12-14).
- **The project's own wallet:** `0x9eef2e4511390ce4` is a Gaia set creator / allowed minter (read from `Gaia.getSetInfo`). It holds 23 of the 25 set 3 Ballerz and 4,779 Bryson DeChambeau NFTs. It is in `flowty_excluded_addresses` as "BALLERZ project wallet": off the holder board, named on a Baller's page, counted as `system_held`. The other three Gaia project accounts (`0x2f0533311ae9ab7a`, `0x5f14b7e68e0bc3c3`, `0x8b148183c28ff88f`) hold no Gaia NFTs.
- **Other Gaia sets seen in known wallets (12-06):** Sneakerz 16,505 · Shareef O'Neal 820 + Birthday 779 · Bryson DeChambeau 142 (+4,779 in the project wallet) · Championship Rings 73. RPC does not list them.
- **Deposit watch proven on a real deposit (12-06):** run against blocks 149,282,000–149,282,499 with writes captured: Gaia NFT 5402 → wallet `0xf9a5…a4f4` → Baller #3383.
- Probe before the lane existed: 2,000 known wallets → 56 holding 494 Gaia NFTs; the 10 wallets from recorded sales hold 2,123.
- System accounts are kept off the holder board through `flowty_excluded_addresses`.

## Recorded sales

49 rows from the full backfill (2025-12-29 on), all Dapper OffersV2: **47 sales** (2026-02-07 → 04-22, middle sale $50, highest $1,000) and **2 one-cent transfers** left out by the 12-06 transfer rule (`TRANSFER_MAX_USD`). None since 04-22. Shown as dated history; ⛔ never as a price.

## Next

1. ~~Holder census.~~ Done 12-06 without Dune. 2,261 Ballerz are still unlocated (2,159 main set, all 100 of Gaia set 1, 2 of set 3); a Dune Gaia Deposit history (credits renew 12-14) is the remaining route. The 12-16 scheduled task (`trig_01Gm5GcD6GC8Gf2VAuSXoVFU`, 11:41 AM PT) was narrowed 12-06 ~12:11 PM PT: its step 1 now asks Dune only for wallet addresses that received Gaia NFTs, adds the new ones to `flow_wallet_candidates`, dispatches `task=census` and reports located before/after plus Gaia set 1.
2. ~~A Baller page keyed by (set, template).~~ Done 12-06.
3. ~~Baller pages in the sitemap.~~ Done 12-06 (segment 9). The Search Console read is scheduled: `trig_01JeQgvDXXn47L6QhY4YpHZA`, Sun 12-20 1:20 PM PT, needs Trevor's computer (Chrome); it writes a dated "Search Console read" block here.
4. ~~Team header and "closest to a full team".~~ Done 12-06 (catalog `?team=`, binder). A team page opened from a binder (`?team=…&wallet=0x…`) outlines the Ballerz that wallet holds.
5. ~~Concierge: Baller by number, holders.~~ Done 12-06; tried in the live chat signed in, correct.
6. If sales resume: price by trait comparables (team rarity, ratings) the way MFL Players are priced by rating. Watch non-Dapper venues first — a Gaia Withdraw count settles "dead market vs blind venue" (see the 11-28 scan). **Measured 12-06:** 480 random 250-block windows between blocks 137,390,342 and 172,646,056 (120,000 blocks, 0.34 % of the year) held 0 `Gaia.Deposit` events, while the same read finds the known 04-22 deposit. Gaia NFTs are barely moving on any venue: the market is quiet, not hidden from RPC.
7. ~~Holder moves between daily runs.~~ Done 12-06 (Gaia.Deposit on the 10-minute lane).
