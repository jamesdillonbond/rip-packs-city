// GET /api/analytics/sales/summary
//
// analytics_sales_summary(p_start_at, p_end_at, p_collections): totals,
// percentile spread, prior-period deltas, and per-collection / per-marketplace
// roll-ups. Each answer the Analytics pages ask for is kept (an hour at most;
// a window longer than 90 days comes from the database's stored answers) and carries the time it was read (`as_of`); why, and the rules that keep a
// kept answer honest: lib/analytics/sales-summary.ts.
//
// Query params:
//   window      l7 | l30 | l90 | ytd | y2026 | y2025 | all  (default all)
//   collections comma-separated list                         (optional)

import { NextRequest, NextResponse } from "next/server"
import { parseWindow, parseCollections } from "@/lib/analytics/window"
import { refuseUnknownCollections, refuseUnknownWindow } from "@/lib/analytics/refuse-unknown-collections"
import { isLastAnswer, readSalesSummary } from "@/lib/analytics/sales-summary"

export const dynamic = 'force-dynamic'
export const revalidate = 600

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  try {
    const url = new URL(req.url)
    const refusedWindow = refuseUnknownWindow(url.searchParams.get("window"))
    if (refusedWindow) return refusedWindow
    const window = parseWindow(url.searchParams.get("window"))
    const collections = parseCollections(url.searchParams.get("collections"))
    const refused = refuseUnknownCollections(collections)
    if (refused) return refused

    const payload = await readSalesSummary(window, collections)
    // The last answer, standing in for a read that just failed: it says when it was read, and it is
    // kept a minute at the CDN, not thirty, so the next request asks the database again.
    const last = isLastAnswer(payload, Date.now())

    console.log(
      `[analytics/sales/summary] ok window=${window} collections=${collections?.join(",") ?? "all"} elapsed=${Date.now() - t0}ms total_sales=${payload.total_sales}${last ? " last_answer=1" : ""}`
    )

    // `last_answer` is for a reader that prints no time (the Analytics hub's Sales card): it must not
    // judge by the answer's age, because its own fetch is cached for 30 minutes on top of this route's hour.
    return NextResponse.json(last ? { ...payload, last_answer: true } : payload, {
      headers: {
        "Cache-Control": last
          ? "public, max-age=0, s-maxage=60"
          : "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
      },
    })
  } catch (e: any) {
    console.error("[analytics/sales/summary] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "summary_failed" }, { status: 500 })
  }
}
