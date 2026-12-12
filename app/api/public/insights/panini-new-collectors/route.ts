// app/api/public/insights/panini-new-collectors/route.ts
//
// PUBLIC INSIGHTS — Panini New Collectors (2026-12-11): JSON twin of /insights/panini-new-collectors. Per PT
// month: Panini usernames whose first marketplace purchase on record fell in it, active and returning buyers,
// market $, median first purchase and (once closed) 30/60/90-day repeat; plus the gateway products and
// players of the last three complete months. The read lives in lib/insights/panini-new-collectors.ts. A failed
// read is boardUnavailable, never an empty board. Months with `complete: false` are still arriving (floors).
//
// CACHE: 1-hour s-maxage (the row is rebuilt once a day, 6:37 AM PST).

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { PANINI_NEW_COLLECTORS_METHOD, fetchPaniniNewCollectors } from "@/lib/insights/panini-new-collectors"

export async function GET() {
  const startedAt = Date.now()
  let payload
  try {
    payload = await withBoardBudget(fetchPaniniNewCollectors(supabase), "panini-new-collectors")
  } catch (e) {
    return boardUnavailable(e, "insights/panini-new-collectors")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "panini_new_collectors_board",
      elapsed_ms: Date.now() - startedAt,
      computed_at: payload.computedAt,
      built: payload.computedAt != null,
      buyers_on_record: payload.buyersOnRecord,
      first_sale_on_record: payload.firstSaleOnRecord,
      complete_through_month: payload.completeThroughMonth,
      method: PANINI_NEW_COLLECTORS_METHOD,
    },
    months: payload.months,
    gateway: {
      window: payload.gatewayWindow,
      products: payload.gatewayProducts,
      players: payload.gatewayPlayers,
      first_purchase_mix: payload.spendMix,
    },
  })
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=600")
  return res
}
