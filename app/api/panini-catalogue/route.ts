// app/api/panini-catalogue/route.ts
//
// Every Panini league / brand and product, for the browse sheet on each Panini page (2026-12-24). GET-only, no
// session, catalogue data only — public like its sibling /api/panini-properties. A failed read is a 503 through
// apiErrorResponse, never an empty catalogue; so is a failed league board, because a sheet with no leagues would
// read as "Panini has none".

import { NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { fetchPaniniCatalogue } from "@/lib/panini/catalogue-read"

export const dynamic = "force-dynamic"

const FAIL = "The Panini product list is unavailable right now."
const TAG = "api/panini-catalogue"

export async function GET() {
  try {
    const read = await fetchPaniniCatalogue()
    if (!read) return apiErrorResponse(new Error("product rollup read failed"), TAG, FAIL)
    if (!read.leaguesOk) return apiErrorResponse(new Error("league board read failed"), TAG, FAIL)
    if (read.catalogue.products.length === 0) return apiErrorResponse(new Error("no product in the newest rollup run"), TAG, FAIL)
    return NextResponse.json(read.catalogue, {
      headers: { "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600" },
    })
  } catch (e) {
    return apiErrorResponse(e, TAG, FAIL)
  }
}
