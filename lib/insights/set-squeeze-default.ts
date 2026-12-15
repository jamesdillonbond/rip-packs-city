// lib/insights/set-squeeze-default.ts
//
// The /insights/set-squeeze page's server read (Top Shot) in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
// NFL All Day's page has its own key and builder (lib/insights/allday-set-squeeze-default.ts).
//
// Why (2026-12-14): the page read topshot_set_squeeze_board live on every 5-minute regeneration and in the deploy's
// BUILD prerender. board-census named it on the `06fa774` production deploy (5:29 PM PT 12-14, "1 of 1 section
// could not be loaded (Set squeeze leaderboard)", age 0 s; inbox 2026-12-15T0136Z). pg_stat_statements at 12-14
// ~10 PM PT for the page's query shape: 6,957 calls, mean 0.9 s, worst 30.0 s, ~98.7k buffers per read — the
// heaviest board read still on the render path. A 15-minute warm replaces ~288 regenerations a day with a PK read.
//
// What is cached: only a read that RETURNED. A failed read is ok:false with `rows: null` — never an empty board —
// so on the `live-degraded` path the page shows the failure notice, and the reader falls back to the last snapshot.

import { fetchSetSqueezeBoard } from "@/lib/insights/set-squeeze-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The page's default view: Top Shot, avg squeeze desc, 100 sets. */
export const SET_SQUEEZE_DEFAULT = { collection: "nba-top-shot", limit: 100 } as const

export type SetSqueezeSnapshot = {
  /** null = the read FAILED (never an empty board). */
  rows: unknown[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchSetSqueezeDefault(): Promise<BoardLiveResult<SetSqueezeSnapshot>> {
  // Stamped before the read: when we asked, carried only on the ok branch.
  const askedAt = new Date().toISOString()
  const fail = (error: string): BoardLiveResult<SetSqueezeSnapshot> => ({
    payload: { rows: null, fetchedAt: null },
    ok: false,
    rowCount: null,
    error,
  })
  try {
    const { data, error } = await fetchSetSqueezeBoard({ ...SET_SQUEEZE_DEFAULT })
    if (error) return fail(error.message)
    if (!Array.isArray(data)) return fail("topshot_set_squeeze_board: no rows array")
    return { payload: { rows: data, fetchedAt: askedAt }, ok: true, rowCount: data.length }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}
