import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/market-analytics (GET).
// Guard: unknown ?collection (not in COLLECTION_UUID_BY_SLUG) → 400. The base
// time-series comes from the get_daily_marketplace_volume RPC. Pins the unknown-
// collection 400, a basic-detail happy path (empty daily), and the daily-RPC 500.

const state: { daily: any } = { daily: { data: [], error: null } }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (name: string) =>
      name.includes("daily_marketplace_volume") ? state.daily : { data: [], error: null },
  },
}))

import { GET } from "@/app/api/market-analytics/route"

const req = (u: string) => ({ nextUrl: new URL(u) }) as any

beforeEach(() => {
  state.daily = { data: [], error: null }
})

describe("GET /api/market-analytics", () => {
  it("400s on an unknown collection", async () => {
    const res = await GET(req("https://t/api/market-analytics?collection=bogus"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Unknown collection")
  })

  // 2026-10-23: a bare COLLECTION_UUID_MAP[slug] read resolved "constructor" to
  // Object's constructor (truthy), so a crafted slug skipped this 400.
  it("400s on an Object.prototype key, never treating it as a collection", async () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const res = await GET(req(`https://t/api/market-analytics?collection=${key}`))
      expect(res.status, key).toBe(400)
    }
  })

  // 2026-12-04: `sales` holds zero Panini rows (its sales are in panini_sales), so the shared RPCs
  // answered 0 sales / $0 for a collection with 36,219 sales in 30 days. The route must not publish that.
  it("refuses Panini instead of answering a zero from a table that holds none of its sales", async () => {
    let dailyReads = 0
    state.daily = { get data() { dailyReads++; return [] }, error: null }
    const res = await GET(req("https://t/api/market-analytics?collection=panini-blockchain&period=30d&detail=full&comparison=true"))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.totals).toBeUndefined()
    expect(body.daily).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain("totalSales")
    expect(body.see).toBe("/panini-blockchain/analytics")
    expect(dailyReads).toBe(0)
  })

  it("returns a basic-detail payload with empty totals when there are no sales", async () => {
    const res = await GET(req("https://t/api/market-analytics?collection=nba-top-shot&period=30d"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.period).toBe("30d")
    expect(body.totals).toEqual({ totalSales: 0, totalVolume: 0 })
    expect(body.daily).toEqual([])
  })

  it("500s when the daily-volume RPC errors", async () => {
    state.daily = { data: null, error: { message: "agg fail" } }
    const res = await GET(req("https://t/api/market-analytics?collection=nba-top-shot"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("Query failed")
  })
})
