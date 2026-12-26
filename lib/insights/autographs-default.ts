// lib/insights/autographs-default.ts
//
// The /insights/autographs board's crawlable default (NBA Top Shot, cheapest live ask
// first, 200 rows — the client default) in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder
// the other hot boards have (known-issues #33's class).
//
// Why the board needed it (2026-12-04): the page read v_insights_autographs directly
// under the 8 s board budget with `revalidate = 3600`. The view is ~9.8k buffers and
// 47 ms warm, but an hour between reads leaves its sales-index pages cold: the API
// leg measured 5.6 s on a cold call and the page read overran 8 s at 12-03 2:36 AM,
// 12:19 PM and again in the 12-04 ~4 AM build prerender. Each overrun cached
// "Couldn't load this view" as the whole board for up to an hour, while the same read
// answered in under 100 ms a minute later. Warming every cron tick keeps those pages
// hot (so the warm itself is cheap) and gives a failed live read a COMPLETE last-good
// board to fall back to, under that board's own fetchedAt.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchAutographsBoard, type AutographRow } from "@/lib/insights/autographs-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export type AutographsPayload = { rows: AutographRow[]; fetchedAt: string | null }

/** The default view's query. The page and the warm cron must read the SAME one. */
export const AUTOGRAPHS_DEFAULT_QUERY = { collection: "nba_top_shot", sort: "listed", limit: 200 } as const

export async function fetchAutographsDefault(): Promise<BoardLiveResult<AutographsPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const r = await fetchAutographsBoard(supabaseAdmin as never, AUTOGRAPHS_DEFAULT_QUERY)
    // A returned error is a failed read, never "no signed editions".
    if (r.error || !r.data) throw errorKeepingCode(r.error, "autographs board read failed")
    return { payload: { rows: r.data, fetchedAt: askedAt }, ok: true, rowCount: r.data.length }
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
