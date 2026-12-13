import { describe, it, expect, beforeEach, vi } from "vitest"

// Route test for app/api/public/insights/panini-top-of-market/route.ts (board added 2026-12-13). Pins: a good
// read returns the cards with the method stated and built=true, and never the internal external id field or a
// confidence tier; an unbuilt table says built=false; a failed read is a 5xx, never an empty board.

const state: { payload: unknown; throwErr: Error | null } = { payload: null, throwErr: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/panini-top-of-market", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/panini-top-of-market")>()
  return {
    ...actual,
    fetchPaniniTopOfMarket: async () => {
      if (state.throwErr) throw state.throwErr
      return state.payload
    },
  }
})

import { GET } from "@/app/api/public/insights/panini-top-of-market/route"
import { EMPTY_PANINI_TOP_OF_MARKET, parsePaniniTopOfMarket } from "@/lib/insights/panini-top-of-market"

beforeEach(() => {
  state.payload = EMPTY_PANINI_TOP_OF_MARKET
  state.throwErr = null
})

describe("GET /api/public/insights/panini-top-of-market", () => {
  it("returns the cards and the method, with built=true", async () => {
    state.payload = parsePaniniTopOfMarket(
      { cards: [{ external_id: "packcard-1_a", player: "LeBron James", set: "Base Prizms Gold", fmv_usd: 50000, sales: 12, last_sale_usd: 50001, low_ask_usd: null }], with_sales: 228, backed: 167, over_10k: 8, pending_over_10k: 4, floor_usd: 1000, min_sales: 3 },
      "2026-12-13T19:45:00Z",
    )
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.cards).toHaveLength(1)
    expect(body.cards[0].fmv_usd).toBe(50000)
    expect(body.cards[0].counted_sales).toBe(12)
    expect(body.cards[0].low_ask_usd).toBeNull()
    expect(body.cards[0].edition_url).toMatch(/\/panini-blockchain\/edition\/packcard-1_a$/)
    expect(JSON.stringify(body)).not.toMatch(/confidence/i)
    expect(body.meta.built).toBe(true)
    expect(body.meta.above_10k).toBe(8)
    expect(body.meta.with_enough_sales).toBe(228)
    expect(body.meta.priced_at_or_under_last_3_sales).toBe(167)
    expect(body.meta.pending_above_10k).toBe(4)
    expect(body.meta.method).toMatch(/at least 3 counted sales/)
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=900")
  })

  it("an unbuilt table says built=false", async () => {
    const body = await (await GET()).json()
    expect(body.meta.built).toBe(false)
    expect(body.cards).toEqual([])
  })

  it("a failed read is a 5xx, never an empty board", async () => {
    state.throwErr = new Error("boom")
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.cards).toBeUndefined()
  })
})
