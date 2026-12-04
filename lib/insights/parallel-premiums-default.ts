// lib/insights/parallel-premiums-default.ts
//
// The /insights/parallel-premiums board's crawlable default (both sides priced with
// enough sales behind them, premium ≥ 1.5×, largest premium first, 100 rows — the
// client default) in the board-cache shape (lib/insights/board-cache.ts), so the page
// gets the fresh → live → last-good ladder the other hot boards have (known-issues
// #33's class).
//
// Why the board needed it (2026-12-04): the page read v_topshot_parallel_premiums
// directly under a 25 s budget. The read is ~76k buffers: 0.6 s warm, 11.5 s on a cold
// call measured that morning, and pgss has seen 29.9 s. The 4:37 AM PT deploy's build
// prerender overran the 25 s ("read exceeded 25000ms" in the build log, which no runtime
// log records) and the page served "1 of 1 section could not be loaded" as the whole
// board until its next regeneration, while the API answered in 0.6 s. Raising the budget
// further is not available: service_role's statement_timeout is 30 s. Warming every cron
// tick keeps the view's pages hot and gives a failed live read a COMPLETE last-good board
// to fall back to, under that board's own fetchedAt.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchParallelPremiums, type ParallelRow } from "@/lib/parallel-premiums-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

export type ParallelPremiumsPayload = { rows: ParallelRow[]; fetchedAt: string | null }

/** The default view's query. The page and the warm cron must read the SAME one. */
export const PARALLEL_PREMIUMS_DEFAULT_QUERY = {
  parallelName: null,
  minPremium: 1.5,
  highConfOnly: true,
  sort: "premium",
  limit: 100,
} as const

export async function fetchParallelPremiumsDefault(): Promise<BoardLiveResult<ParallelPremiumsPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    // fetchParallelPremiums THROWS on a returned error, so a failed read lands in the catch.
    const rows = await fetchParallelPremiums(supabaseAdmin as never, PARALLEL_PREMIUMS_DEFAULT_QUERY)
    return { payload: { rows, fetchedAt: askedAt }, ok: true, rowCount: rows.length }
  } catch (e) {
    // ok:false is never cached and sends the reader to the last-good snapshot.
    return {
      payload: { rows: [], fetchedAt: null },
      ok: false,
      rowCount: null,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
