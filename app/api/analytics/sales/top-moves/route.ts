// GET /api/analytics/sales/top-moves
//
// Thin wrapper over analytics_sales_top_moves(p_start_at, p_end_at,
// p_collections, p_limit). Returns the largest single sales in the
// window, with edition/player/marketplace context already JOINed.
//
// Query params:
//   window      l7 | l30 | l90 | ytd | y2026 | y2025 | all  (default all)
//   collections comma-separated list                         (optional)
//   limit       1..100                                       (default 20)

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { parseWindow, windowRange, parseCollections } from "@/lib/analytics/window"
import { refuseUnknownCollections, refuseUnknownWindow } from "@/lib/analytics/refuse-unknown-collections"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import { readStoredSalesPanel } from "@/lib/analytics/sales-panel-stored"
import type { SalesTopMoveRow } from "@/lib/analytics-types"

export const dynamic = 'force-dynamic'
export const revalidate = 600

function parseLimit(raw: string | null): number {
  const n = parseInt(raw || "20", 10)
  if (!Number.isFinite(n) || n <= 0) return 20
  return Math.min(100, n)
}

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
    const limit = parseLimit(url.searchParams.get("limit"))
    const range = windowRange(window)

    console.log(
      `[analytics/sales/top-moves] start window=${window} collections=${collections?.join(",") ?? "all"} limit=${limit}`
    )

    // A window longer than 90 days comes from the database's stored answer, with the time it was read
    // (lib/analytics/sales-panel-stored.ts); with none young enough it is read live, as before.
    const stored = limit === 20 ? await readStoredSalesPanel<SalesTopMoveRow>("sales_top_moves", window, collections) : null
    if (stored) {
      return NextResponse.json(
        { rows: stored.rows, as_of: stored.as_of },
        { headers: { "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=1200" } }
      )
    }

    const { data, error } = await rpcWithRetry<SalesTopMoveRow[]>(
      supabaseAdmin,
      "analytics_sales_top_moves",
      {
        p_start_at: range.startISO,
        p_end_at: range.endISO,
        p_collections: collections,
        p_limit: limit,
      }
    )

    if (error) {
      console.error("[analytics/sales/top-moves] rpc_error", error.message)
      return NextResponse.json({ error: "top_moves_failed" }, { status: 500 })
    }

    const rows = (data ?? []) as SalesTopMoveRow[]
    console.log(
      `[analytics/sales/top-moves] ok elapsed=${Date.now() - t0}ms rows=${rows.length}`
    )

    return NextResponse.json(
      { rows },
      {
        headers: {
          "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
        },
      }
    )
  } catch (e: any) {
    console.error("[analytics/sales/top-moves] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "top_moves_failed" }, { status: 500 })
  }
}
