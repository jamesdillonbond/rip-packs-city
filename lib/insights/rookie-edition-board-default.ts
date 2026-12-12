// lib/insights/rookie-edition-board-default.ts
//
// The /insights/rookie-board page's server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
// ⚠ Not the `rookies` key: that is the Rookie INDEX (/insights/rookies), a different page.
//
// Why (2026-12-12): the page read topshot_rookie_edition_board live on every 15-minute regeneration under the
// 8 s board budget. Vercel logs: the read overran at 4:02 AM PT 12-11 ("[insights/Rookie board] initial
// fetch … exceeded"), and that regeneration served "could not be loaded" for its window. pg_stat_statements
// since 08-11: 7,313 calls, mean 1.2 s, worst 29.3 s, ~7.2k buffers per read — cheap, so every tick.
//
// What is cached: only a read that RETURNED. A failed read is ok:false with `rows: null` — never an empty
// board — so on the `live-degraded` path the page shows the failure notice, and the reader falls back to
// the last snapshot.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchRookieEditionBoard, type RookieEditionRow } from "@/lib/rookie-edition-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The page's default view: every rookie edition, FMV desc. */
export const ROOKIE_EDITION_BOARD_DEFAULT = {
  mode: "board",
  tier: null,
  parallelId: null,
  player: null,
  set: null,
  sort: "fmv",
  // ⚠ Was 500 while the view held 551 rows (2026-10-22): the board silently
  // dropped its 51 lowest-FMV editions. 1000 is PostgREST's cap.
  limit: 1000,
} as const

export type RookieEditionBoardPayload = {
  /** null = the read FAILED (never an empty board). */
  rows: RookieEditionRow[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchRookieEditionBoardDefault(): Promise<BoardLiveResult<RookieEditionBoardPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const rows = await fetchRookieEditionBoard(supabaseAdmin, { ...ROOKIE_EDITION_BOARD_DEFAULT })
    if (!Array.isArray(rows)) throw new Error("topshot_rookie_edition_board: no rows array")
    return { payload: { rows, fetchedAt: askedAt }, ok: true, rowCount: rows.length }
  } catch (e) {
    return {
      payload: { rows: null, fetchedAt: null },
      ok: false,
      rowCount: null,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
