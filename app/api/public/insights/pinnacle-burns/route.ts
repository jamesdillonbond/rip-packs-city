// app/api/public/insights/pinnacle-burns/route.ts
//
// PUBLIC INSIGHTS — Disney Pinnacle Burns (2026-12-24): pins destroyed on chain, per day, finish, set and pin. JSON twin
// of /insights/pinnacle-burns; the read lives in lib/insights/pinnacle-burns.ts. ?limit=<1..300> (default 100); a
// malformed value is a 400. A failed read is boardUnavailable, never "no burns". No wallet is returned, only a count.
// `market` (2026-12-24) is what happened to cheap pins; null when that second read failed (market_ok false), never empty.
// CACHE: 10 min (the lane reads the chain every 15).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchPinnacleBurnMarket } from "@/lib/insights/pinnacle-burn-market"
import { fetchPinnacleBurns } from "@/lib/insights/pinnacle-burns"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const raw = new URL(req.url).searchParams.get("limit")
  const limit = raw == null || raw === "" ? 100 : /^\d+$/.test(raw) ? Number(raw) : NaN
  if (!(limit >= 1 && limit <= 300)) return NextResponse.json({ error: "limit must be 1..300" }, { status: 400 })
  let payload
  // Caught here, so a failure of this second read costs its own field and not the board.
  const marketRead = withBoardBudget(fetchPinnacleBurnMarket(supabase), "pinnacle-burn-market").catch((e) => {
    console.error("insights/pinnacle-burns market:", e instanceof Error ? e.message : e)
    return null
  })
  try {
    payload = await withBoardBudget(fetchPinnacleBurns(supabase, limit), "pinnacle-burns")
  } catch (e) {
    return boardUnavailable(e, "insights/pinnacle-burns")
  }
  const { rows, ...totals } = payload
  const market = await marketRead
  const res = NextResponse.json({
    meta: { fetched_at: new Date().toISOString(), source: "Flow: A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed", elapsed_ms: Date.now() - startedAt, filters: { limit } },
    ...totals,
    market_ok: market != null,
    market,
    rows,
  })
  // A partial answer is not worth ten minutes of cache.
  res.headers.set("Cache-Control", market ? "public, s-maxage=600, stale-while-revalidate=300" : "no-store")
  return res
}
