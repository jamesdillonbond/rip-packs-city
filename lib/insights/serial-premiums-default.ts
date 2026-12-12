// lib/insights/serial-premiums-default.ts
//
// The /insights/serial-premiums page's (Top Shot) server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-12): the page read topshot_serial_premiums_board live on every 15-minute regeneration under
// the 8 s board budget. Vercel logs: the read overran at 6:02 PM PT 12-10, and that regeneration served
// "could not be loaded" for its window. pg_stat_statements since 08-11: 7,145 calls, mean 1.3 s, worst
// 29.7 s, ~1.6k buffers per read — cheap, so every tick.
//
// What is cached: only a read that RETURNED. A failed read is ok:false with `rows: null` — never an empty
// board ("No qualifying sales in this window" is a claim about the window).

import { supabaseAdmin } from "@/lib/supabase"
import { fetchSerialPremiums, type SerialBoardRow } from "@/lib/serial-premiums-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The page's default view: Top Shot #1 mint, all tiers, 90 days, 5×+ premium, premium desc, 100 rows. */
export const SERIAL_PREMIUMS_DEFAULT = {
  mode: "no1",
  tier: null,
  windowDays: 90,
  minPremium: 5,
  sort: "premium",
  limit: 100,
} as const

export type SerialPremiumsPayload = {
  /** null = the read FAILED (never an empty board). */
  rows: SerialBoardRow[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchSerialPremiumsDefault(): Promise<BoardLiveResult<SerialPremiumsPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const rows = await fetchSerialPremiums(supabaseAdmin, { ...SERIAL_PREMIUMS_DEFAULT })
    if (!Array.isArray(rows)) throw new Error("topshot_serial_premiums_board: no rows array")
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
