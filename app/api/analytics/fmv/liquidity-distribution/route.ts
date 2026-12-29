// GET /api/analytics/fmv/liquidity-distribution
//
// Per-collection roll-ups of editions bucketed by liquidity_rating (L5..L1
// plus a 'cold' bucket for editions with no rating), from
// analytics_liquidity_distribution(p_collections). Each collection's answer is
// kept (four hours at most) and carries the time it was read (`as_of`); why, and
// the rules that keep a kept answer honest: lib/analytics/liquidity-distribution.ts.
//
// Query params:
//   collections  comma-separated list  (optional — null = all)

import { NextRequest, NextResponse } from "next/server"
import { parseCollections } from "@/lib/analytics/window"
import { refuseUnknownCollections } from "@/lib/analytics/refuse-unknown-collections"
import { isLastAnswer, readLiquidityDistribution } from "@/lib/analytics/liquidity-distribution"

export const dynamic = 'force-dynamic'
export const revalidate = 600

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  try {
    const url = new URL(req.url)
    const collections = parseCollections(url.searchParams.get("collections"))
    const refused = refuseUnknownCollections(collections)
    if (refused) return refused

    const payload = await readLiquidityDistribution(collections)
    // The last answer, standing in for a read that just failed: it says when it was read, and it is
    // kept a minute at the CDN, not thirty, so the next request asks the database again.
    const last = isLastAnswer(payload, Date.now())

    console.log(
      `[analytics/fmv/liquidity-distribution] ok collections=${collections?.join(",") ?? "all"} elapsed=${Date.now() - t0}ms rows=${payload.rows.length}${last ? " last_answer=1" : ""}`
    )

    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": last
          ? "public, max-age=0, s-maxage=60"
          : "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
      },
    })
  } catch (e: any) {
    console.error("[analytics/fmv/liquidity-distribution] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "liquidity_distribution_failed" }, { status: 500 })
  }
}
