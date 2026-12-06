// lib/candy/edition-floor-listing.ts
//
// Candy MLB (Top Shot parity, 2026-10-26): the edition page's outbound
// marketplace CTA. Top Shot / All Day / Golazos link the edition on
// dapper.market; Panini links its own marketplace page. Magic Eden has no
// per-EDITION page for a Candy card — it is deep-linkable per MINT only
// (MARKETPLACE_MOMENT_URL_TEMPLATES["candy-mlb"]) — so the honest edition-grain
// link is the CHEAPEST LIVE LISTING of this edition: the copy a buyer would
// actually click through to. Since 2026-12-06 that is the cheapest across Magic
// Eden AND OpenSea (an OpenSea ask links its stored item page).
//
// "Live" = the listings sweep re-saw it in the last CANDY_LISTING_CONFIRMED_HOURS
// (the same 12 h window candy_listing_floor.confirmed_* and the market bundle's
// "% Listed" use). An is_active row the sweep stopped re-seeing is NOT live —
// measured 10-26: an edition held 3 is_active rows, 2 last re-seen 10-12 and
// 08-16. A failed read returns ok:false and the CTA hides; it never links a
// listing we could not confirm.

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import { marketplaceMomentUrl } from "@/lib/collections"

export const CANDY_LISTING_CONFIRMED_HOURS = 12

export interface CandyFloorListing {
  mint: string
  priceUsd: number
  url: string
  venue: "magic_eden" | "opensea"
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
type FloorRows = Array<{ token_mint: string | null; price_usd: unknown; venue?: string | null; venue_url?: string | null }>

/** How many of the cheapest asks are read, so one without a usable link does not hide the next. */
const CANDIDATES = 5

export async function fetchCandyFloorListing(
  editionId: string,
  injected?: Db,
): Promise<{ listing: CandyFloorListing | null; ok: boolean }> {
  const db: Db = injected ?? supabaseAdmin
  const since = new Date(Date.now() - CANDY_LISTING_CONFIRMED_HOURS * 3600_000).toISOString()
  try {
    const { data, error } = await withQueryDeadline<FloorRows>(
      db.from("candy_listings")
        .select("token_mint,price_usd,venue,venue_url")
        .eq("edition_id", editionId)
        // Both venues since 2026-12-06. From 11-23 the button linked Magic Eden only, because an OpenSea ask
        // carried no item URL; the chain lane now stores one (lib/candy/opensea-chain-listings.ts), and on
        // 1,324 editions the cheapest confirmed ask was OpenSea's while the button sent the buyer to a dearer
        // Magic Eden copy. An OpenSea row WITHOUT a stored URL is still never linked.
        .in("venue", ["magic_eden", "opensea"])
        .eq("is_active", true)
        .gt("price_usd", 0)
        .gte("last_seen_at", since)
        .or(`expiry.is.null,expiry.gt.${new Date().toISOString()}`)
        .order("price_usd", { ascending: true })
        .order("token_mint", { ascending: true })
        .limit(CANDIDATES),
      "edition/candy-floor-listing",
      apiReadTimeoutMs(),
    )
    if (error) return { listing: null, ok: false }
    // The cheapest row that can actually be linked (rows arrive cheapest first).
    for (const row of data ?? []) {
      const price = Number(row.price_usd)
      if (!row.token_mint || !Number.isFinite(price) || price <= 0) continue
      if (row.venue === "opensea") {
        const u = typeof row.venue_url === "string" && row.venue_url.startsWith("https://opensea.io/") ? row.venue_url : null
        if (u) return { listing: { mint: row.token_mint, priceUsd: price, url: u, venue: "opensea" }, ok: true }
        continue
      }
      const url = marketplaceMomentUrl("candy-mlb", row.token_mint)
      if (url) return { listing: { mint: row.token_mint, priceUsd: price, url, venue: "magic_eden" }, ok: true }
    }
    return { listing: null, ok: true }
  } catch {
    return { listing: null, ok: false }
  }
}
