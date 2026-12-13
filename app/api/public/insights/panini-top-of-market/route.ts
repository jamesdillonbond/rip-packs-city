// app/api/public/insights/panini-top-of-market/route.ts
//
// PUBLIC INSIGHTS — Panini Top of Market (2026-12-13): JSON twin of /insights/panini-top-of-market. The 50
// highest published Panini prices with at least 3 counted sales behind them and a price at or under the median
// of the last 3. The read lives in
// lib/insights/panini-top-of-market.ts. A failed read is boardUnavailable, never an empty board.
//
// CACHE: 15-minute s-maxage (the row is rebuilt hourly at :45).

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { PANINI_TOP_OF_MARKET_METHOD, fetchPaniniTopOfMarket } from "@/lib/insights/panini-top-of-market"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export async function GET() {
  const startedAt = Date.now()
  let payload
  try {
    payload = await withBoardBudget(fetchPaniniTopOfMarket(supabase), "panini-top-of-market")
  } catch (e) {
    return boardUnavailable(e, "insights/panini-top-of-market")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "panini_top_of_market_board",
      elapsed_ms: Date.now() - startedAt,
      computed_at: payload.computedAt,
      built: payload.computedAt != null,
      priced_at_or_above_floor: payload.candidates,
      with_enough_sales: payload.withSales,
      priced_at_or_under_last_3_sales: payload.backed,
      above_10k: payload.over10k,
      pending_above_10k: payload.pendingOver10k,
      floor_usd: payload.floorUsd,
      min_counted_sales: payload.minSales,
      method: PANINI_TOP_OF_MARKET_METHOD,
    },
    cards: payload.cards.map((c) => ({
      rank: c.rank,
      player: c.player,
      set: c.set,
      product: c.product,
      sport: c.sport,
      mint_cap: c.mintCap,
      fmv_usd: c.fmvUsd,
      counted_sales: c.sales,
      last_counted_sale_usd: c.lastSaleUsd,
      last_counted_sale_at: c.lastSaleAt,
      median_last_3_counted_sales_usd: c.median3Usd,
      low_ask_usd: c.lowAskUsd,
      ask_confirmed_at: c.askConfirmedAt,
      edition_url: `${SITE_URL}/panini-blockchain/edition/${encodeURIComponent(c.externalId)}`,
    })),
  })
  res.headers.set("Cache-Control", "public, s-maxage=900, stale-while-revalidate=600")
  return res
}
