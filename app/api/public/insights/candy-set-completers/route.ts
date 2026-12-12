// app/api/public/insights/candy-set-completers/route.ts
//
// PUBLIC INSIGHTS — Candy Set Completers (2026-12-11): JSON twin of /insights/candy-set-completers. Every ranked
// Candy set with how many collectors hold a card of every player in it, how many are one player away, and the
// leaders. The read lives in lib/candy/set-completers.ts. A failed read is boardUnavailable, never an empty board.
// Counts are exact as of Candy's on-chain census (a full walk of every wallet), not floors.
//
// CACHE: 1-hour s-maxage (the table is rebuilt once a day, 3:23 AM PT).

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { CANDY_SET_COMPLETERS_METHOD, fetchCandySetCompleters } from "@/lib/candy/set-completers"

export async function GET() {
  const startedAt = Date.now()
  let payload
  try {
    payload = await withBoardBudget(fetchCandySetCompleters(supabase), "candy-set-completers")
  } catch (e) {
    return boardUnavailable(e, "insights/candy-set-completers")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "candy_set_completers",
      elapsed_ms: Date.now() - startedAt,
      computed_at: payload.computedAt,
      sets_total: payload.rows.length,
      counts_are_floors: false,
      method: CANDY_SET_COMPLETERS_METHOD,
    },
    rows: payload.rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=600")
  return res
}
