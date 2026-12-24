// app/api/public/insights/mfl-player-prices/route.ts
//
// PUBLIC INSIGHTS — MFL Player Prices (2026-12-24). JSON twin of /insights/mfl-player-prices; the read lives in
// lib/insights/mfl-player-prices.ts. A part that was not read is null and named in meta.not_read; a board with
// nothing read is boardUnavailable, never an empty 200.

import { NextResponse } from "next/server"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { fetchMflPlayerPrices, unreadParts } from "@/lib/insights/mfl-player-prices"

export async function GET() {
  const startedAt = Date.now()
  let payload
  try {
    payload = await withBoardBudget(fetchMflPlayerPrices(), "mfl-player-prices")
  } catch (e) {
    return boardUnavailable(e, "insights/mfl-player-prices")
  }
  const notRead = unreadParts(payload)
  const res = NextResponse.json({
    meta: { fetched_at: new Date().toISOString(), source: "MFL Player sales on the Flow blockchain, read by RPC", elapsed_ms: Date.now() - startedAt, not_read: notRead },
    ...payload,
  })
  // A partial answer is not worth keeping for five minutes.
  res.headers.set("Cache-Control", notRead.length ? "public, s-maxage=30" : "public, s-maxage=300, stale-while-revalidate=300")
  return res
}
