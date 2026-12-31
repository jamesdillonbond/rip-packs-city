// lib/seo-index-policy.ts
//
// Which catalogue pages RPC asks search engines to index. ONE rule, read by both
// halves: the page's own robots tag and the sitemap. They must never disagree — a
// listed URL that says noindex is a contradiction Search Console reports, and an
// unlisted URL that says index is still crawled through our own links.
//
// 2026-12-31 (Trevor: "Do what you think is best", on the Search Console read of the
// same day). Search impressions fell from ~75 a day to ~5 around 12-11/12-12, inside
// Google's December core update; the home page held and the catalogue pages went. The
// sitemap had grown from ~84K URLs (10-28) to 193,541. These families earned no search
// click in 90 days, so they stop asking for one:
//   - a Candy card with no price: 18,674 of 22,033 (0 clicks for all Candy cards);
//   - a page about ONE NFT on an item-grain collection: BALLERZ Ballerz and Sneakerz
//     (~30.6K, 0 impressions), MFL Players, Clubs and Packs (~5.7K, 1 impression).
// The pages stay up, linked and shareable. `follow` stays on.
//
// NOT here, on purpose: Panini cards. 80K URLs, and the family that earned 69 of the
// 74 clicks edition pages got from 10-01 to 12-10.
//
// To bring a family back, add its kind to SEARCHABLE_ITEM_KINDS (or take its slug out
// of PRICED_ONLY_EDITION_COLLECTIONS). Nothing else needs to change.

import type { FlowItemKind } from "@/lib/flow-items/registry"

/** The robots value of a page that stays public but asks not to be listed. */
export const NOT_LISTED_ROBOTS = { index: false, follow: true } as const

/** Collections (URL slug) whose edition pages are indexable only while the edition has a price. */
export const PRICED_ONLY_EDITION_COLLECTIONS: ReadonlySet<string> = new Set(["candy-mlb"])

/** Item kinds whose single-NFT pages are indexable. None today. A Pack TYPE page is not a single NFT. */
export const SEARCHABLE_ITEM_KINDS: ReadonlySet<FlowItemKind> = new Set<FlowItemKind>([])

export function isEditionSearchable(collectionUrlSlug: string, fmvUsd: number | null | undefined): boolean {
  if (!PRICED_ONLY_EDITION_COLLECTIONS.has(collectionUrlSlug)) return true
  return typeof fmvUsd === "number" && Number.isFinite(fmvUsd) && fmvUsd > 0
}

export function isItemKindSearchable(kind: FlowItemKind): boolean {
  return SEARCHABLE_ITEM_KINDS.has(kind)
}
