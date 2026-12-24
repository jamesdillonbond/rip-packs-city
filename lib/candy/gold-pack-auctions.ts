// lib/candy/gold-pack-auctions.ts
//
// What sealed 2026 MLB Gold Series packs sold for at Candy's own auctions (2026-12-24). First-party prices for a pack
// that trades about once a month outside Candy. Copied by hand from Candy's drops page, which lists every closed
// auction with its winning bid; `GOLD_AUCTIONS_READ_ON` is shown to the reader, so an old list says it is old.
//
// By hand ON PURPOSE: candy.io's terms (section 11, effective 2026-11-30) bar bots, scripts and scraping tools without
// Candy Digital's written permission, so no job may read this page (docs/strategy/collections/candy-mlb.md, 12-24).
//
// To extend: read https://drops.candy.io/, add the closed auctions on top, move the date. Only CLOSED auctions with a
// winning bid belong here; a current bid is not a price.
//
// No pull value is modelled for this pack: most of its cards sold twice or less in 90 days and 27 of its 36 Legendaries
// have no price at all, so a figure would be mostly guesswork.

export const GOLD_AUCTIONS_SOURCE = "https://drops.candy.io/"
export const GOLD_AUCTIONS_READ_ON = "2026-12-24"

export interface GoldPackAuction {
  /** YYYY-MM-DD, as Candy shows it (Eastern). */
  closed: string
  theme: string
  /** "36/36": the pack's own number of its theme's 36. */
  pack: string
  winningUsd: number
  bids: number
}

export const GOLD_PACK_AUCTIONS: readonly GoldPackAuction[] = [
  { closed: "2026-12-23", theme: "Power", pack: "17/36", winningUsd: 350, bids: 13 },
  { closed: "2026-12-22", theme: "Rookies", pack: "29/36", winningUsd: 525, bids: 17 },
  { closed: "2026-12-21", theme: "Aces", pack: "6/36", winningUsd: 500, bids: 18 },
  { closed: "2026-12-18", theme: "Rookies", pack: "1/36", winningUsd: 600, bids: 19 },
  { closed: "2026-12-17", theme: "5 Tool", pack: "5/36", winningUsd: 325, bids: 12 },
  { closed: "2026-12-16", theme: "Next Gen", pack: "30/36", winningUsd: 350, bids: 13 },
  { closed: "2026-12-15", theme: "Aces", pack: "11/36", winningUsd: 625, bids: 20 },
  { closed: "2026-12-14", theme: "Power", pack: "36/36", winningUsd: 625, bids: 21 },
]

/** The last price of each theme's launch auction, August to October 2026 (reverse auctions: the price falls). */
export const GOLD_LAUNCH_FINAL: readonly { theme: string; finalUsd: number }[] = [
  { theme: "Power", finalUsd: 1400 },
  { theme: "Next Gen", finalUsd: 700 },
  { theme: "Rookies", finalUsd: 600 },
  { theme: "Aces", finalUsd: 500 },
  { theme: "5 Tool", finalUsd: 500 },
  { theme: "Award Winners", finalUsd: 600 },
]
