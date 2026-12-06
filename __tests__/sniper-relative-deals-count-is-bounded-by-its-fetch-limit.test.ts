import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

// 2026-12-05: the Golazos Sniper's tier-median fallback fetches one page of
// /api/relative-deals and the stats bar counted that page. Live, 200+ qualified
// and the bar read "50 tier-median deals". The bar renders "N+" when `capped`;
// this pins that the CALLER derives `capped` from the SAME limit it fetched with,
// so retuning one cannot silently strand the other.
const SRC = readFileSync("app/(collections)/[collection]/sniper/SniperClient.tsx", "utf8")

describe("Sniper tier-median count is bounded by its own fetch limit", () => {
  it("one constant feeds both the fetch limit and the capped flag", () => {
    expect(SRC).toMatch(/^const RELATIVE_DEALS_LIMIT = \d+;$/m)
    expect(SRC).toContain("/api/relative-deals?collection=${encodeURIComponent(collectionSlug)}&minDiscount=10&limit=${RELATIVE_DEALS_LIMIT}`")
    expect(SRC).toContain("capped: relativeDeals.length >= RELATIVE_DEALS_LIMIT")
    // no literal page size left in the fetch
    expect(SRC).not.toMatch(/\/api\/relative-deals\?[^`]*limit=\d+/)
  })
})
