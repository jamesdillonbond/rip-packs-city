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

Overview (catalog size, teams, recent sales — the full backfill found 43 Offers sales, 2026-03-18 → 04-22, and none since) → Market = the catalog (team filter; sort by shooting, playmaking, defense, dunks) → Binder (own wallet box; a wallet's Ballerz read live from Gaia, non-Ballerz Gaia sets filtered out). Listed in navigation with a BETA badge; never named under FMV / pack-EV copy.

**2026-11-29:** signed in, the BALLERZ binder opens the collector's saved Dapper wallet with no address box (shared `ItemBinder` fix, 9ed0426; verified 9 Ballerz on Trevor's account). Baller art: Gaia's Display thumbnail is `ipfs://<folder-cid>/<n>.png`. Stored (`flow_items`, `ballerz_templates`) as `https://ipfs.filebase.io/ipfs/…` and rendered through the same-origin proxy `/api/public/ipfs-media/<cid>?f=<n>.png`, which races four gateways (ledger 11-29 8:45, 9:20 and 10:55 PM PT; `lib/flow-items/media.ts`, `lib/ipfs-media.ts` `IPFS_DIR_FILE_RE`). ⛔ Never hotlink `ipfs.io`: it answers a browser with a Cloudflare bot check, so every image blanks (`DeadImageGuard`). Verified in Chrome: 9/9 binder cards, 15/15 overview images.

## Next

1. Holder census (who holds Ballerz) from a Gaia Deposit history once Dune is back — the binder works per wallet today.
2. A Baller page keyed by (set, template) — sales are keyed by Gaia NFT id, so it needs the NFT id ↔ template map from that history.
3. If sales resume: price by trait comparables (team rarity, ratings) the way MFL Players are priced by rating.
