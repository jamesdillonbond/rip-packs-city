// lib/insights/allday-set-squeeze-default.ts
//
// The /insights/allday-set-squeeze page's server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-12): the page read allday_set_squeeze_board live on every 5-minute regeneration under the 8 s
// board budget. Vercel logs, 7 days to 12-12 1:25 PM PT: the read overran twice ("[insights/allday-set-squeeze]
// initial fetch … read exceeded 8000ms", 12-07 4:51 AM and 12-10 8:19 PM PT), each serving "could not be loaded"
// until the next regeneration. pg_stat_statements: mean 0.55 s, worst 15.0 s, ~46k buffers per read. Every tick
// (15 min): lock counts move hourly and asks continuously, the same reason as the All Day squeeze board.
//
// What is cached: only a read that RETURNED. A failed read is ok:false with `rows: null` — never an empty board —
// so on the `live-degraded` path the page shows the failure notice, and the reader falls back to the last snapshot.

import { fetchSetSqueezeBoard } from "@/lib/insights/set-squeeze-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The page's default view: All Day, avg squeeze desc, 100 sets. */
export const ALLDAY_SET_SQUEEZE_DEFAULT = { collection: "nfl-all-day", limit: 100 } as const

export type AllDaySetSqueezeSnapshot = {
  /** null = the read FAILED (never an empty board). */
  rows: unknown[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchAllDaySetSqueezeDefault(): Promise<BoardLiveResult<AllDaySetSqueezeSnapshot>> {
  // Stamped before the read: when we asked, carried only on the ok branch.
  const askedAt = new Date().toISOString()
  const fail = (error: string): BoardLiveResult<AllDaySetSqueezeSnapshot> => ({
    payload: { rows: null, fetchedAt: null },
    ok: false,
    rowCount: null,
    error,
  })
  try {
    const { data, error } = await fetchSetSqueezeBoard({ ...ALLDAY_SET_SQUEEZE_DEFAULT })
    if (error) return fail(error.message)
    if (!Array.isArray(data)) return fail("allday_set_squeeze_board: no rows array")
    return { payload: { rows: data, fetchedAt: askedAt }, ok: true, rowCount: data.length }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}
