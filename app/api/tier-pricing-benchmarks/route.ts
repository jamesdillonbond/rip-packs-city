import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getCollectionUuid } from "@/lib/collections"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { hasOpenEditionBook, NO_EDITION_BOOK } from "@/lib/market/edition-book"

// ── Tier-pricing benchmarks (sidebar reference table) ─────────────────────────
//
// Returns {tier: {count, floor, p25, median, avg, p75}} for the given
// collection's active cached_listings. Pairs with the relative-deals
// fallback on the sniper page so collectors can see where each listing
// sits in its tier's distribution.
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("collection") ?? ""

  const collectionId = getCollectionUuid(slug)
  if (!collectionId) {
    return NextResponse.json(
      { error: `unknown collection: ${slug}` },
      { status: 400 }
    )
  }

  const { data, error } = await boundedRead(supabaseAdmin.rpc(
    "get_tier_pricing_benchmarks",
    { p_collection_id: collectionId }
  ), "api/tier-pricing-benchmarks/get_tier_pricing_benchmarks")
  if (error) {
    return apiErrorResponse(error, "api/tier-pricing-benchmarks")
  }

  // `{}` has two meanings: no tier has two comparable asks, or there is no book to read at all
  // (lib/market/edition-book.ts). The second is refused rather than published as empty benchmarks.
  const benchmarks = data && typeof data === "object" && !Array.isArray(data) ? data : {}
  if (Object.keys(benchmarks).length === 0) {
    const book = await hasOpenEditionBook(supabaseAdmin, collectionId, "api/tier-pricing-benchmarks")
    if (!book.ok) return apiErrorResponse(book.error, "api/tier-pricing-benchmarks")
    if (!book.has) return NextResponse.json(NO_EDITION_BOOK, { status: 400 })
  }

  return NextResponse.json({
    collection: slug,
    benchmarks,
    lastRefreshed: new Date().toISOString(),
  })
}
