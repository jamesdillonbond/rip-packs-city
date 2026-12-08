// lib/insights/market-cap-default.ts
//
// The /insights/market-cap page's three server reads in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-07): the page read all three live on every render, including the deploy's
// BUILD prerender. The 5:23 PM PT production build baked "1 of 3 sections could not be
// loaded (Collection market caps)" into the served page, and board-census named it.
// `get_market_cap_board('collection')` measured 5.0 s warm and 29.8 s on a busy disk
// (25 s of it writing a 45 MB sort spill) against the 8 s live budget; the standing rule
// is to move a board census names onto the ladder.
//
// What is cached: only a read where ALL THREE sections returned. A section that failed
// is `null` in the payload (never an empty board), so on the `live-degraded` path the
// page can still render the sections that did read, each one's failure named on its own.
// A partial read is never cached: the reader falls back to the last complete snapshot.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchMarketCapBoard, type MarketCapBoard } from "@/lib/insights/market-cap-board"
import { fetchTopShotIssuerSplit, type IssuerSplitRow } from "@/lib/insights/topshot-issuer-split"
import { describeBoardFailures, type BoardLiveResult } from "@/lib/insights/board-cache"

export const MARKET_CAP_DEFAULT_DRILL_COLLECTION = "nba_top_shot"
export const MARKET_CAP_DEFAULT_DRILL_GROUP = "player" as const

export type MarketCapPayload = {
  /** null = this section's read FAILED (never an empty board). */
  collections: MarketCapBoard | null
  drill: MarketCapBoard | null
  split: IssuerSplitRow[] | null
  /** When we asked; null unless every section read. */
  fetchedAt: string | null
}

async function attempt<T>(run: () => Promise<T>): Promise<{ value: T | null; error: string | null }> {
  try {
    return { value: await run(), error: null }
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function fetchMarketCapDefault(): Promise<BoardLiveResult<MarketCapPayload>> {
  // Stamped before the reads: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  const [collections, drill, split] = await Promise.all([
    attempt(() => fetchMarketCapBoard(supabaseAdmin, "collection", null, 50)),
    attempt(() =>
      fetchMarketCapBoard(supabaseAdmin, MARKET_CAP_DEFAULT_DRILL_GROUP, MARKET_CAP_DEFAULT_DRILL_COLLECTION, 50),
    ),
    attempt(() => fetchTopShotIssuerSplit(supabaseAdmin)),
  ])
  const ok = collections.value !== null && drill.value !== null && split.value !== null
  return {
    payload: {
      collections: collections.value,
      drill: drill.value,
      split: split.value,
      fetchedAt: ok ? askedAt : null,
    },
    ok,
    rowCount: ok ? (collections.value?.rows.length ?? 0) + (drill.value?.rows.length ?? 0) : null,
    error: describeBoardFailures([
      { label: "Collection market caps", ok: collections.value !== null, error: collections.error },
      { label: "Market cap drill-down", ok: drill.value !== null, error: drill.error },
      { label: "Top Shot issuer-held split", ok: split.value !== null, error: split.error },
    ]),
  }
}
