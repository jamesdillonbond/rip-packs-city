// GET /api/analytics/sales/summary
//
// Thin wrapper over analytics_sales_summary(p_start_at, p_end_at, p_collections).
// Returns the jsonb response verbatim — totals, percentile spread, prior-period
// deltas, and per-collection / per-marketplace roll-ups.
//
// Query params:
//   window      l7 | l30 | l90 | ytd | y2026 | y2025 | all  (default all)
//   collections comma-separated list                         (optional)

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { parseWindow, windowRange, parseCollections, priorPeriodPredatesSalesFloor } from "@/lib/analytics/window"
import { refuseUnknownCollections, refuseUnknownWindow } from "@/lib/analytics/refuse-unknown-collections"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import type { SalesSummaryResponse } from "@/lib/analytics-types"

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
    const range = windowRange(window)

    console.log(
      `[analytics/sales/summary] start window=${window} collections=${collections?.join(",") ?? "all"}`
    )

    // Always pass an explicit p_end_at — when window=all, windowRange returns
    // null endISO. The RPC's prior-period delta logic only computes when both
    // start and end bounds are set, so we anchor end to "now" so the SalesDashboard
    // delta chips populate correctly for every window.
    const endISO = range.endISO ?? new Date().toISOString()

    const { data, error } = await rpcWithRetry<SalesSummaryResponse>(
      supabaseAdmin,
      "analytics_sales_summary",
      {
        p_start_at: range.startISO,
        p_end_at: endISO,
        p_collections: collections,
      }
    )

    if (error) {
      console.error("[analytics/sales/summary] rpc_error", error.message)
      return NextResponse.json({ error: "summary_failed" }, { status: 500 })
    }

    console.log(
      `[analytics/sales/summary] ok elapsed=${Date.now() - t0}ms total_sales=${data?.total_sales ?? 0}`
    )

    // 2026-12-24: the RPC never reads `sales` before its floor, so a comparison
    // period that starts before it is not a baseline (WINDOW = 2025 published
    // "+129,999.7% sale count" against 2024). Drop the comparison, keep the
    // period's own figures. null is what the dashboard already draws as no chip.
    const body =
      data && typeof data === "object" && priorPeriodPredatesSalesFloor(range.startISO, endISO)
        ? { ...data, prior_period: null }
        : data

    return NextResponse.json(body, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
      },
    })
  } catch (e: any) {
    console.error("[analytics/sales/summary] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "summary_failed" }, { status: 500 })
  }
}
