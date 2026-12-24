// app/api/marketplace-status/route.ts
//
// Thin client-side bridge over `getMarketplaceStatus()`. Sniper / market /
// collection / overview are all client components, so they fetch status
// through this route instead of importing the helper directly.
//
// The helper reads the database on every call (3 buffers, 1.5 ms). The CDN
// header below is the only cache: one function call per collection per 5
// minutes, and never an answer more than about 6 minutes old. Do not add a
// second keep underneath it (lib/marketplace-status.ts says why).

import { NextRequest, NextResponse } from "next/server"
import { getMarketplaceStatus } from "@/lib/marketplace-status"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const collection = req.nextUrl.searchParams.get("collection") ?? ""
  if (!collection) {
    return NextResponse.json(
      { error: "collection param required" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    )
  }
  const status = await getMarketplaceStatus(collection)
  // A failed read is not a status: answer 503, uncached, so the client hook keeps
  // its optimistic no-banner state and asks again, instead of caching "unknown —
  // buy flows disabled" for a healthy collection (2026-10-09).
  if (status.readFailed) {
    return NextResponse.json(
      { error: "marketplace status temporarily unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } }
    )
  }
  return NextResponse.json(status, {
    headers: {
      "Cache-Control": "s-maxage=300, stale-while-revalidate=60",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
