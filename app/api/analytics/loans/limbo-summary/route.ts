// GET /api/analytics/loans/limbo-summary
//
// Thin wrapper over flowty_analytics_limbo_summary(p_collections). The Limbo
// cohort is loans that originated before our backfill window (Dec 28 2025)
// but reached terminal state inside our window. Surfaced separately so they
// don't inflate the originated-in-window KPIs.
//
// Query params:
//   collections comma-separated list (optional)

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { parseCollections } from "@/lib/analytics/window"
import { refuseUnknownCollections, FLOWTY_UNATTRIBUTED } from "@/lib/analytics/refuse-unknown-collections"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import type { AnalyticsLimboSummary } from "@/lib/analytics-types"

export const dynamic = 'force-dynamic'
export const revalidate = 600

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  try {
    const url = new URL(req.url)
    const collections = parseCollections(url.searchParams.get("collections"))
    const refused = refuseUnknownCollections(collections, { alsoKnown: [FLOWTY_UNATTRIBUTED] })
    if (refused) return refused

    console.log(
      `[analytics/loans/limbo-summary] start collections=${collections?.join(",") ?? "all"}`
    )

    const { data, error } = await rpcWithRetry<AnalyticsLimboSummary>(
      supabaseAdmin,
      "flowty_analytics_limbo_summary",
      {
        p_collections: collections,
      }
    )

    if (error) {
      console.error("[analytics/loans/limbo-summary] rpc_error", error.message)
      return NextResponse.json({ error: "limbo_summary_failed" }, { status: 500 })
    }

    console.log(`[analytics/loans/limbo-summary] ok elapsed=${Date.now() - t0}ms`)

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
      },
    })
  } catch (e: any) {
    console.error("[analytics/loans/limbo-summary] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "limbo_summary_failed" }, { status: 500 })
  }
}
