// GET /api/analytics/packs/summary
//
// A per-collection summary of pack listings: counts, price stats and freshness.
// The database is asked for every collection once and the answer is kept ten
// minutes; this route picks the requested collections out of it. Why, the
// equivalence proof and the three rules that keep it honest:
// lib/analytics/packs-summary.ts.
//
// Query params:
//   collections  comma-separated list  (optional)

import { NextRequest, NextResponse } from "next/server"
import { parseCollections } from "@/lib/analytics/window"
import {
  MAX_KEPT_AGE_MS,
  keptAgeMs,
  pickPacksSummary,
  readPacksSummaryAll,
} from "@/lib/analytics/packs-summary"

export const dynamic = 'force-dynamic'
export const revalidate = 600

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  try {
    const url = new URL(req.url)
    const collections = parseCollections(url.searchParams.get("collections"))

    const all = await readPacksSummaryAll()

    const now = Date.now()
    const age = keptAgeMs(all, now)
    if (age !== null && age > MAX_KEPT_AGE_MS) {
      console.error(
        `[analytics/packs/summary] kept answer is ${Math.round(age / 60_000)} min old, past the ${MAX_KEPT_AGE_MS / 60_000} min it may be served for`
      )
      return NextResponse.json({ error: "packs_summary_failed" }, { status: 500 })
    }

    console.log(
      `[analytics/packs/summary] ok collections=${collections?.join(",") ?? "all"} elapsed=${Date.now() - t0}ms`
    )

    return NextResponse.json(pickPacksSummary(all, collections, now), {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=1200",
      },
    })
  } catch (e: any) {
    console.error("[analytics/packs/summary] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "packs_summary_failed" }, { status: 500 })
  }
}
