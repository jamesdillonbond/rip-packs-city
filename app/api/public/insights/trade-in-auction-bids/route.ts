// app/api/public/insights/trade-in-auction-bids/route.ts
//
// PUBLIC INSIGHTS — the bid to beat on Top Shot's open auctions (lib/insights/auction-bids.ts). Asked for by the bid
// line on /insights/trade-in-auctions; a request here may ask Top Shot, at most once a minute per auction.
//
// Lives under /api/public/* so proxy.ts lets it through with no auth. Bidders are counted, never named.
// CACHE: 30 s at the edge, so a busy page costs one read per half minute.

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { readLiveBids } from "@/lib/insights/auction-bids"

export const dynamic = "force-dynamic"
export const maxDuration = 15

export async function GET() {
  let live
  try {
    live = await readLiveBids(supabase as never)
  } catch (e) {
    return boardUnavailable(e, "insights/trade-in-auction-bids")
  }
  const res = NextResponse.json({
    meta: { fetched_at: new Date().toISOString(), source: "NBA Top Shot auction standings", still_reading: live.pending },
    rows: live.bids,
  })
  res.headers.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=30")
  return res
}
