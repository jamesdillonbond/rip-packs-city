// lib/insights/trade-in-default.ts
//
// The /insights/trade-in board's crawlable default (cheapest pack first, across every
// player, 100 rows: the client default) in the board-cache shape
// (lib/insights/board-cache.ts), so the page has a LAST-GOOD board to fall back to
// (known-issues #33's class).
//
// Why the board needed it (2026-12-25): the page read v_insights_trade_in directly under
// the 8 s board budget with `revalidate = 3600`. The view is ~34k buffers a read: 473 ms
// on average and 20.8 s at worst (pg_stat_statements, 3,026 calls). The 4:09 PM PT
// production build met it cold, the prerender overran, and the page served "Couldn't load
// this view" as the whole board at HTTP 200 until it regenerated (post-deploy
// `board-census`, red; still degraded when read by hand at 4:28 PM). One build in the 59
// before it did this, so the board is read LIVE-FIRST and the snapshot is only what stands
// in when the live read fails; it is warmed HOURLY, which is enough for figures Top Shot
// refreshes about daily and is one read an hour, not one a tick.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchTradeInBoard, type TradeInRow } from "@/lib/insights/trade-in-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export type TradeInPayload = { rows: TradeInRow[]; fetchedAt: string | null }

/** The default view's query. The page and the warm cron must read the SAME one. */
export const TRADE_IN_DEFAULT_QUERY = { sort: "cost", limit: 100 } as const

export async function fetchTradeInDefault(): Promise<BoardLiveResult<TradeInPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const r = await fetchTradeInBoard(supabaseAdmin as never, TRADE_IN_DEFAULT_QUERY)
    // A returned error is a failed read, never "no editions count".
    if (r.error || !r.data) throw errorKeepingCode(r.error, "trade-in board read failed")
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
