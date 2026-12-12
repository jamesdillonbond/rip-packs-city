// lib/insights/underpriced-serials-default.ts
//
// The /insights/underpriced-serials page's server reads in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-12): the page read topshot_underpriced_serials_board live on every 15-minute regeneration
// under the 8 s board budget. Vercel logs: the read overran at 10:46 AM PT 12-10, and that regeneration
// served "could not be loaded" for its window. pg_stat_statements since 08-11: 10,998 calls, mean 0.77 s,
// worst 28.0 s, ~2.9k buffers per read — cheap, so every tick.
//
// Two reads, two outcomes, and ⛔ a failure flag for ONE source must not gate a field fed by ANOTHER:
//   • rows — the board. Only a read that returned is cached; a failed one is ok:false with `rows: null`
//     (never an empty board — "No underpriced headline serials right now" is a claim about the MARKET).
//   • listingsSeenAt — when the listings spine was last refreshed (an EMPTY board has no rows to date it).
//     Its failure is null (unknown) on an otherwise ok payload and never fails the board; the client then
//     claims no freshness either way.

import { supabaseAdmin } from "@/lib/supabase"
import {
  fetchUnderpricedListingsSeenAt,
  fetchUnderpricedSerials,
  type UnderpricedRow,
} from "@/lib/underpriced-serials-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The page's default view: every headline, all tiers, any quality, any discount, discount desc, 100 rows. */
export const UNDERPRICED_SERIALS_DEFAULT = {
  headline: "all",
  tier: null,
  quality: "all",
  minDiscount: 0,
  sort: "discount",
  limit: 100,
} as const

export type UnderpricedSerialsPayload = {
  /** null = the read FAILED (never an empty board). */
  rows: UnderpricedRow[] | null
  /** When we asked; null unless the board read returned. */
  fetchedAt: string | null
  /** When the listings were last refreshed; null = unknown (its own read failed, or no row carries it). */
  listingsSeenAt: string | null
}

export async function fetchUnderpricedSerialsDefault(): Promise<BoardLiveResult<UnderpricedSerialsPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  const [board, seen] = await Promise.allSettled([
    fetchUnderpricedSerials(supabaseAdmin, { ...UNDERPRICED_SERIALS_DEFAULT }),
    fetchUnderpricedListingsSeenAt(supabaseAdmin),
  ])
  const listingsSeenAt = seen.status === "fulfilled" ? seen.value : null
  if (board.status === "rejected" || !Array.isArray(board.value)) {
    const reason = board.status === "rejected" ? board.reason : "topshot_underpriced_serials_board: no rows array"
    return {
      payload: { rows: null, fetchedAt: null, listingsSeenAt },
      ok: false,
      rowCount: null,
      error: reason instanceof Error ? reason.message : String(reason),
    }
  }
  const rows = board.value
  return { payload: { rows, fetchedAt: askedAt, listingsSeenAt }, ok: true, rowCount: rows.length }
}
