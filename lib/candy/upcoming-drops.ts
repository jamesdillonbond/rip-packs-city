// lib/candy/upcoming-drops.ts
//
// What Candy has said about a set it has minted but not sold yet (2026-12-24). Shown on the set's page ONLY while the
// census says every card is still in Candy's own wallets (CandyCollectionItem.unsold), so the note takes itself down
// the day the first pack sells — nobody has to remember to remove it.
//
// ⛔ The licence-notes rule: every line is a CLAIM WITH A SOURCE. Take it from Candy (its blog, its CEO), name the
// source and the day it was read, and never turn "in the new year" into a date.

export interface CandyUpcomingDrop {
  when: string
  facts: { label: string; value: string }[]
  source: string
  sourceUrl: string
  /** The day the source was read, YYYY-MM-DD. */
  readOn: string
}

export const CANDY_UPCOMING_DROPS: Readonly<Record<string, CandyUpcomingDrop>> = {
  // Read 12-24. The post is dated 12-18 and first said Tuesday 12-22 (the blog index still does); edited 12-22, it now
  // says the new year. Checked on chain: 11,063 assets = 10,058 cards + 1,005 packs, plus the 150 Award Winner inserts
  // in their own collection, which is the 10,208 ICONs the post counts.
  "2026-mlb-postseason-icons": {
    when: "Candy says packs go on sale in the new year. It has not given a date.",
    facts: [
      { label: "Pack", value: "$20 for 10 ICONs, 1,005 packs" },
      { label: "In every pack", value: "at least 5 Core, 2 Uncommon and 1 Rare" },
      { label: "Epic /20", value: "1 in 1.7 packs" },
      { label: "Award Winner insert /25", value: "1 in 6.7 packs" },
      { label: "Legendary 1/1", value: "1 in 126 packs" },
    ],
    source: "Candy blog",
    sourceUrl: "https://blog.candy.io/october-lives-on-introducing-2026-mlb-postseason-icons/",
    readOn: "2026-12-24",
  },
}

export function candyUpcomingDrop(setSlug: string): CandyUpcomingDrop | null {
  return Object.prototype.hasOwnProperty.call(CANDY_UPCOMING_DROPS, setSlug) ? CANDY_UPCOMING_DROPS[setSlug] : null
}
