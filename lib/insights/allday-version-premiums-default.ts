// lib/insights/allday-version-premiums-default.ts
//
// The /insights/allday-version-premiums page's server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-12): the page read get_allday_version_premiums live on every hourly regeneration through
// fetchBoardForPage's 8 s budget. Its header said "~150 ms"; pg_stat_statements read 12-12 ~1:15 PM PT says
// 43 calls, mean 3.5 s, max 15.9 s, ~9.5k buffers per call (2.3k of them from disk). The 11:28 AM PT 12-12
// regeneration overran ("[insights/All Day version premiums] initial fetch … read exceeded 8000ms") and
// served "couldn't load" for the hour. The standing rule is to move a board that overruns onto the ladder.
// Its sales are a closed catalogue's (All Day stopped minting 2026-05-13), so a 15-min warm is far fresher
// than the answer needs; it is every tick only because that is what keeps the function's pages hot.
//
// What is cached: only a read that RETURNED. A thrown read (a statement timeout, a PostgREST error) is
// ok:false with `rows: null` — never an empty board — so on the `live-degraded` path the page shows the
// failure notice, and the reader falls back to the last snapshot.

import { supabaseAdmin } from "@/lib/supabase"
import type { BoardLiveResult } from "@/lib/insights/board-cache"
import {
  fetchAllDayVersionPremiums,
  type AllDayVersionPremiumRow,
  type AllDayVersionPremiumSummary,
} from "@/lib/insights/allday-version-premiums"

export type AllDayVersionPremiumsSnapshot = {
  /** null = the read FAILED (never an empty board). */
  rows: AllDayVersionPremiumRow[] | null
  summary: AllDayVersionPremiumSummary[] | null
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchAllDayVersionPremiumsDefault(): Promise<BoardLiveResult<AllDayVersionPremiumsSnapshot>> {
  try {
    const p = await fetchAllDayVersionPremiums(supabaseAdmin)
    return { payload: { rows: p.rows, summary: p.summary, fetchedAt: p.fetchedAt }, ok: true, rowCount: p.rows.length }
  } catch (e) {
    return {
      payload: { rows: null, summary: null, fetchedAt: null },
      ok: false,
      rowCount: null,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
