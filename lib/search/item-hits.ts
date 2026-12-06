// lib/search/item-hits.ts
//
// MFL Players and Clubs in site search (2026-12-06). They are one-of-a-kind NFTs with no edition,
// so rpc_search_catalog never sees them: a collector typing an MFL Player's name in the header
// got nothing. These rows are APPENDED after the catalog's (a real athlete's page leads a
// same-named MFL Player — MFL names are generated) and never merged into a player hub.
//
// A failed read: with ?collection=mfl it is the whole answer, so the route says search is
// unavailable; on an all-collections search it adds nothing and meta.searches omits MFL.

import { getCollection } from "@/lib/collections"
import { cleanItemSearch, searchItems, type Read, type ItemSearchRow } from "@/lib/flow-items/read"
import { MFL_COLLECTION_ID } from "@/lib/flow-items/registry"
import { itemHref, itemSubtitle } from "@/lib/flow-items/format"
import type { SearchResult } from "@/lib/search/player-hub-hits"

/** A site-wide search adds at most this many MFL rows. */
export const MFL_SEARCH_HITS = 5
/** Shorter queries match too many of ~150k generated names to be worth a row. */
export const MFL_SEARCH_MIN_CHARS = 3

/** Whether this search should look at MFL at all: unscoped or scoped to MFL, with a long enough query. */
export function wantsMflHits(q: string, collectionParam: string | null): boolean {
  if (collectionParam !== null && collectionParam !== "mfl") return false
  const clean = cleanItemSearch(q)
  return clean !== null && clean.length >= MFL_SEARCH_MIN_CHARS
}

export function mflRowsToResults(rows: ItemSearchRow[]): SearchResult[] {
  const name = getCollection("mfl")?.label ?? "MFL"
  return rows
    .filter((r) => (r.kind === "player" || r.kind === "club") && !!r.name)
    .map((r) => ({
      kind: r.kind === "club" ? "mfl_club" : "mfl_player",
      label: r.name as string,
      sublabel: itemSubtitle(r.kind, r.overall, r.positions, r.division),
      href: itemHref("mfl", r.kind, r.nft_id),
      collection: "mfl",
      collectionName: name,
      thumbnailUrl: r.image_url,
      editionCount: null,
    }))
}

export async function mflItemHits(q: string, limit = MFL_SEARCH_HITS): Promise<Read<SearchResult[]>> {
  const res = await searchItems(MFL_COLLECTION_ID, q, limit)
  return res.ok ? { ok: true, value: mflRowsToResults(res.value) } : res
}
