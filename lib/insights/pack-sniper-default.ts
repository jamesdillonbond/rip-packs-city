// lib/insights/pack-sniper-default.ts
//
// The /insights/pack-sniper board's crawlable default (Top Shot, 200 rows, high-variance
// INCLUDED — the client default; see app/insights/pack-sniper/page.tsx) in the board-cache
// shape, so a cold ISR regeneration that overruns its 8 s budget serves the last COMPLETE
// board under that board's own fetchedAt instead of caching a degraded page for the whole
// revalidate window (known-issues #33's class; 10 such overruns on 11-29/30 while every
// backing read measured < 100 ms warm).
//
// The page reads it LIVE-FIRST (readBoardOrLive `liveFirst`): asks are live prices, so the
// snapshot is only the fallback, never served ahead of a healthy live read.

import { getPackDeals, type BookFreshness, type PackDeal } from "@/lib/packs/pack-deals"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

export type PackSniperPayload = { deals: PackDeal[]; book: BookFreshness | null; fetchedAt: string | null }

export async function fetchPackSniperDefault(): Promise<BoardLiveResult<PackSniperPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const res = await getPackDeals("nba-top-shot", { limit: 200, includeHighVariance: true })
    return { payload: { deals: res.deals, book: res.book, fetchedAt: askedAt }, ok: true, rowCount: res.deals.length }
  } catch (e) {
    // ok:false is never cached and sends the reader to the last-good snapshot.
    return {
      payload: { deals: [], book: null, fetchedAt: null },
      ok: false,
      rowCount: null,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
