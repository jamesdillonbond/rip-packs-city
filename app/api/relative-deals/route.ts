import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getCollectionUuid } from "@/lib/collections"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { hasOpenEditionBook, NO_EDITION_BOOK } from "@/lib/market/edition-book"

// ── Relative-deals fallback for ASK_ONLY collections ──────────────────────────
//
// When FMV for a collection is purely ask-derived (Golazos / UFC today),
// "discount off FMV" is circular and the sniper feed returns 0 deals. This
// route exposes the Supabase get_relative_deals RPC, which compares each
// listing's ask against its tier's median ask instead. Paired with
// /api/tier-pricing-benchmarks on the sidebar, it gives users a usable
// ranking even when sales data is thin.
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = "force-dynamic"

// The RPC ranks LISTINGS, cheapest first inside a tier, so an edition with twenty copies listed took twenty rows.
// Read 2026-12-28 on Golazos: 1,000 rows were 273 editions, and 200 rows held none asked below its own FMV. The
// answer is one row per edition, its cheapest ask; the pool is read wide because the repeats go after the read.
const LISTING_POOL = 1000

function cheapestPerEdition(rows: any[]): any[] {
  const seen = new Set<string>()
  return rows.filter((r) => {
    const key = r?.edition_key
    if (key == null) return true
    if (seen.has(String(key))) return false
    seen.add(String(key))
    return true
  })
}

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("collection") ?? ""
  const minDiscountRaw = req.nextUrl.searchParams.get("minDiscount")
  const limitRaw = req.nextUrl.searchParams.get("limit")

  const collectionId = getCollectionUuid(slug)
  if (!collectionId) {
    return NextResponse.json(
      { error: `unknown collection: ${slug}` },
      { status: 400 }
    )
  }

  const minDiscount = (() => {
    const n = Number(minDiscountRaw)
    return Number.isFinite(n) && n >= 0 ? n : 10
  })()
  const limit = (() => {
    const n = Number(limitRaw)
    return Number.isFinite(n) && n > 0 && n <= 200 ? Math.floor(n) : 50
  })()

  const { data, error } = await boundedRead(supabaseAdmin.rpc("get_relative_deals", {
    p_collection_id: collectionId,
    p_min_discount: minDiscount,
    p_limit: LISTING_POOL,
  }), "api/relative-deals/get_relative_deals")
  if (error) {
    return apiErrorResponse(error, "api/relative-deals")
  }

  const deals = cheapestPerEdition(Array.isArray(data) ? data : []).slice(0, limit)
  // An empty ranking has two meanings: no ask sits under its tier median, or there is no book to
  // rank (Top Shot, Pinnacle, UFC Strike, Panini and Candy on 2026-12-04). Only the first is
  // "0 deals"; the second is refused, and a probe that fails is a failed read, not either answer.
  if (deals.length === 0) {
    const book = await hasOpenEditionBook(supabaseAdmin, collectionId, "api/relative-deals")
    if (!book.ok) return apiErrorResponse(book.error, "api/relative-deals")
    if (!book.has) return NextResponse.json(NO_EDITION_BOOK, { status: 400 })
  }
  return NextResponse.json({
    collection: slug,
    minDiscount,
    count: deals.length,
    deals,
    lastRefreshed: new Date().toISOString(),
  })
}
