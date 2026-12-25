// GET /api/analytics/listings/summary
//
// Thin wrapper over analytics_listings_summary(p_collections). Returns
// three sections — open Flowty loan offers, Top Shot orderbook sample,
// and per-collection Sniper-feed marketplace asks — plus methodology
// caveats describing the data sources.
//
// 2026-12-18: when the request includes Top Shot it also carries
// `topshot_listed_census` — Top Shot's own listed counts summed, with the
// coverage a reader needs to tell a whole-market total from a partial read
// (lib/analytics/topshot-listed-census.ts). `null` there means that read failed.
//
// Query params:
//   collections  comma-separated list  (optional)

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { parseCollections } from "@/lib/analytics/window"
import { refuseUnknownCollections, FLOWTY_UNATTRIBUTED } from "@/lib/analytics/refuse-unknown-collections"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import type { ListingsSummaryResponse } from "@/lib/analytics-types"
import { computeUfcAptosSniperFeed } from "@/lib/sniper/ufc-aptos"
import { summarizeUfcAptosBook, withUfcAptosBook } from "@/lib/analytics/ufc-aptos-book"
import { boundedRead } from "@/lib/api/bounded-read"
import { parseTopshotCensus } from "@/lib/analytics/topshot-listed-census"

/** The census is a decoration on a summary that already answered: a short budget of its own. */
const TOPSHOT_CENSUS_TIMEOUT_MS = 3000

export const dynamic = 'force-dynamic'
export const revalidate = 300

export async function GET(req: NextRequest) {
  const t0 = Date.now()
  try {
    const url = new URL(req.url)
    const collections = parseCollections(url.searchParams.get("collections"))
    const refused = refuseUnknownCollections(collections, { alsoKnown: [FLOWTY_UNATTRIBUTED] })
    if (refused) return refused

    console.log(
      `[analytics/listings/summary] start collections=${collections?.join(",") ?? "all"}`
    )

    const { data, error } = await rpcWithRetry<ListingsSummaryResponse>(
      supabaseAdmin,
      "analytics_listings_summary",
      { p_collections: collections }
    )

    if (error) {
      console.error("[analytics/listings/summary] rpc_error", error.message)
      return NextResponse.json({ error: "listings_summary_failed" }, { status: 500 })
    }

    // 2026-11-26: UFC Strike trades on Aptos; the RPC reads Flow listings only. Its row is
    // rebuilt from the live Aptos book (lib/analytics/ufc-aptos-book.ts). A failed Aptos read
    // fails the request — the card says "couldn't load", never "No live listings."
    if (data && collections?.includes("ufc")) {
      const feed = await computeUfcAptosSniperFeed({})
      data.marketplace_listings = withUfcAptosBook(
        data.marketplace_listings,
        summarizeUfcAptosBook(feed.deals.map((d) => d.askPrice)),
      )
    }

    // 2026-12-18: Top Shot's own listed counts, summed (topshot_listed_census, migration
    // 20261218215948). A separate, bounded read: the RPC above reads ts_listings, a 24 h window
    // that cannot count the book (#149). A failed read answers `null` — the panels then say they
    // could not load the count; it never fails the rest of the summary and is never a zero.
    if (data && (!collections || collections.includes("topshot"))) {
      const census = await boundedRead(
        (supabaseAdmin as any).rpc("topshot_listed_census"),
        "analytics/listings/summary/topshot_listed_census",
        TOPSHOT_CENSUS_TIMEOUT_MS,
      )
      if (census.error) console.log("[analytics/listings/summary] census_error", census.error.message)
      data.topshot_listed_census = census.error ? null : parseTopshotCensus(census.data)
    }

    console.log(
      `[analytics/listings/summary] ok elapsed=${Date.now() - t0}ms loan_offers=${data?.loan_offers?.count ?? 0} ts_orderbook=${data?.topshot_orderbook?.count ?? 0}`
    )

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600",
      },
    })
  } catch (e: any) {
    console.error("[analytics/listings/summary] error", e?.message || e, `elapsed=${Date.now() - t0}ms`)
    return NextResponse.json({ error: "listings_summary_failed" }, { status: 500 })
  }
}
