// lib/insights/allday-serial-premiums-default.ts
//
// The /insights/allday-serial-premiums page's server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-09): the page read allday_serial_premiums_board live on every render, including
// the deploy's BUILD prerender and each 15-min regeneration. board-census named it on the
// 4:05 PM PT 12-08 production deploy ("1 of 1 section could not be loaded (Serial premiums)",
// age=0s, smoke-tests run 48192863007); the next census read 46/46 ok, so it was one failed
// regeneration, not a broken view. The view is cheap (measured 12-09 ~7:20 AM PT, cold:
// 1,464 buffers, 0.42 s; ~1 s of that disk on an IO spell), so a 15-min warm costs nothing and
// the next overrun serves the last good board under its own age instead of the notice.
// The standing rule is to move a board census names onto the ladder.
//
// What is cached: only a read that RETURNED. A thrown read (a statement timeout, a PostgREST
// error) is ok:false with `rows: null` — never an empty board — so on the `live-degraded` path
// the page shows the failure notice, and the reader falls back to the last snapshot.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchSerialPremiums, type SerialBoardRow } from "@/lib/serial-premiums-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

/** The default view: #1 mint, all tiers, 90 days, 5×+ premium, premium desc, 100 rows. */
export const ALLDAY_SERIAL_PREMIUMS_DEFAULT = {
  mode: "no1",
  collection: "nfl-all-day",
  tier: null,
  windowDays: 90,
  minPremium: 5,
  sort: "premium",
  limit: 100,
} as const

export type AllDaySerialPremiumsPayload = {
  /** null = the read FAILED (never an empty board). */
  rows: SerialBoardRow[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchAllDaySerialPremiumsDefault(): Promise<BoardLiveResult<AllDaySerialPremiumsPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const rows = await fetchSerialPremiums(supabaseAdmin, { ...ALLDAY_SERIAL_PREMIUMS_DEFAULT })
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
