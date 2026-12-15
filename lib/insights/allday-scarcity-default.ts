// lib/insights/allday-scarcity-default.ts
//
// The /insights/allday-scarcity page's server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-14): the page read allday_scarcity_board live on every 30-minute regeneration and in the deploy's
// BUILD prerender. board-census named it on two production deploys in the same evening band — `ca29d9d` (4:32 PM PT
// 12-12) and `06fa774` (5:29 PM PT 12-14), each "1 of 1 section could not be loaded (Scarcity board)" at age 0 s
// (inbox 2026-12-13T0135Z, 2026-12-15T0136Z). pg_stat_statements at 12-14 ~10 PM PT for the page's query shape:
// 2,861 calls, mean 1.4 s, worst 29.9 s, ~28.6k buffers per read; the liveness probe read 9.5 s against its
// 8.3 s cap at 4:28 PM PT 12-14. The standing rule is to move a board census names onto the ladder.
//
// What is cached: only a read that RETURNED. A failed read is ok:false with `rows: null` — never an empty board —
// so on the `live-degraded` path the page shows the failure notice, and the reader falls back to the last snapshot.

import { fetchAllDayScarcityBoard } from "@/lib/insights/allday-scarcity-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The page's default view: families of 3+, scarcer than their family, scarcity desc, 100 rows. */
export const ALLDAY_SCARCITY_DEFAULT = { limit: 100 } as const

export type AllDayScarcitySnapshot = {
  /** null = the read FAILED (never an empty board). */
  rows: unknown[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchAllDayScarcityDefault(): Promise<BoardLiveResult<AllDayScarcitySnapshot>> {
  // Stamped before the read: when we asked, carried only on the ok branch.
  const askedAt = new Date().toISOString()
  const fail = (error: string): BoardLiveResult<AllDayScarcitySnapshot> => ({
    payload: { rows: null, fetchedAt: null },
    ok: false,
    rowCount: null,
    error,
  })
  try {
    const { data, error } = await fetchAllDayScarcityBoard({ ...ALLDAY_SCARCITY_DEFAULT })
    if (error) return fail(error.message)
    if (!Array.isArray(data)) return fail("allday_scarcity_board: no rows array")
    return { payload: { rows: data, fetchedAt: askedAt }, ok: true, rowCount: data.length }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}
