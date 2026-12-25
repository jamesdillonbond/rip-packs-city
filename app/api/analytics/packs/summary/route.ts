// GET /api/analytics/packs/summary
//
// A per-collection summary of pack listings: counts, price stats and freshness.
// The database is asked for every collection once and the answer is kept ten
// minutes (an hour at most, then the request waits for a fresh read); this
// route picks the requested collections out of it. Why, the equivalence proof
// and the three rules that keep it honest: lib/analytics/packs-summary.ts.
//
// Query params:
//   collections  comma-separated list  (optional)

import { NextRequest, NextResponse } from "next/server"
import { parseCollections } from "@/lib/analytics/window"
import { refuseUnknownCollections } from "@/lib/analytics/refuse-unknown-collections"
import { isLastAnswer, pickPacksSummary, readPacksSummaryAll } from "@/lib/analytics/packs-summary"

export const dynamic = 'force-dynamic'
export const revalidate = 600

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  try {
    const url = new URL(req.url)
    const collections = parseCollections(url.searchParams.get("collections"))
    const refused = refuseUnknownCollections(collections)
    if (refused) return refused

    const all = await readPacksSummaryAll()
    // The last answer, standing in for a read that just failed: it says when it was read, and it is
    // kept a minute at the CDN, not thirty, so the next request asks the database again.
    const last = isLastAnswer(all, Date.now())

    console.log(
      `[analytics/packs/summary] ok collections=${collections?.join(",") ?? "all"} elapsed=${Date.now() - t0}ms${last ? " last_answer=1" : ""}`
    )

    return NextResponse.json(pickPacksSummary(all, collections, Date.now()), {
      headers: {
        "Cache-Control": last
          ? "public, max-age=0, s-maxage=60"
          : "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
      },
    })
  } catch (e: any) {
    console.error("[analytics/packs/summary] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "packs_summary_failed" }, { status: 500 })
  }
}
