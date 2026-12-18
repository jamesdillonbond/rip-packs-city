import { describe, it, expect, beforeEach, vi } from "vitest"

// /api/analytics/listings/summary — wrapper over analytics_listings_summary(p_collections)
// via rpcWithRetry. Returns the RPC payload verbatim. Pins the happy path and
// the rpc-error → 500.

const state: { data: any; error: any; throws?: boolean; census?: { data: any; error: any } | "throws"; calls: string[] } = { data: null, error: null, calls: [] }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (name: string) => {
      state.calls.push(name)
      // 2026-12-18: the route makes a SECOND read (topshot_listed_census) when Top Shot is in
      // scope. It is answered separately so a test can fail one read and not the other.
      if (name === "topshot_listed_census") {
        if (state.census === "throws") throw new Error("census connection reset")
        return state.census ?? { data: null, error: null }
      }
      if (state.throws) throw new Error("connection reset")
      return { data: state.data, error: state.error }
    },
  },
}))

import { GET } from "@/app/api/analytics/listings/summary/route"

const req = (u: string) => ({ url: u }) as any

beforeEach(() => { state.data = null; state.error = null; state.throws = false; state.census = undefined; state.calls = [] })

describe("GET /api/analytics/listings/summary", () => {
  it("returns the RPC payload verbatim", async () => {
    state.data = { loan_offers: { count: 3 }, topshot_orderbook: { count: 5 } }
    const res = await GET(req("https://t/api/analytics/listings/summary?collections=nba_top_shot"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(state.data)
  })

  it("500s with listings_summary_failed on an rpc error", async () => {
    state.error = { message: "boom" }
    const res = await GET(req("https://t/api/analytics/listings/summary"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("listings_summary_failed")
  })

  it("500s when the rpc throws (outer catch path)", async () => {
    state.throws = true
    const res = await GET(req("https://t/api/analytics/listings/summary"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("listings_summary_failed")
  })

  // ── Top Shot's own listed count (2026-12-18) ───────────────────────────────
  const CENSUS = {
    editions_known: 15554, editions_read: 15554, editions_listed: 14900, copies_listed: 1050000,
    oldest_seen_at: "2026-12-18T20:00:00Z", newest_seen_at: "2026-12-18T21:59:00Z", age_hours: 1.98,
  }

  it("an unscoped request carries Top Shot's listed census beside the RPC payload", async () => {
    state.data = { loan_offers: { count: 3 }, topshot_orderbook: { count: 5 } }
    state.census = { data: CENSUS, error: null }
    const res = await GET(req("https://t/api/analytics/listings/summary"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ loan_offers: { count: 3 }, topshot_orderbook: { count: 5 }, topshot_listed_census: CENSUS })
  })

  it("a request scoped to topshot carries it too", async () => {
    state.data = { topshot_orderbook: { count: 5 } }
    state.census = { data: CENSUS, error: null }
    const body = await (await GET(req("https://t/api/analytics/listings/summary?collections=topshot"))).json()
    expect(body.topshot_listed_census).toEqual(CENSUS)
  })

  it("a request scoped to ANOTHER collection neither reads it nor carries the key", async () => {
    state.data = { marketplace_listings: [] }
    state.census = { data: CENSUS, error: null }
    const body = await (await GET(req("https://t/api/analytics/listings/summary?collections=allday"))).json()
    expect("topshot_listed_census" in body).toBe(false)
    expect(state.calls).not.toContain("topshot_listed_census")
  })

  it("a FAILED census read answers null for the block and 200 for the rest — never a zero, never a 500", async () => {
    state.data = { loan_offers: { count: 3 } }
    state.census = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const res = await GET(req("https://t/api/analytics/listings/summary"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.loan_offers).toEqual({ count: 3 })
    expect(body.topshot_listed_census).toBeNull()
  })

  it("a census read that THROWS also answers null for the block and 200 for the rest", async () => {
    state.data = { loan_offers: { count: 3 } }
    state.census = "throws"
    const res = await GET(req("https://t/api/analytics/listings/summary"))
    expect(res.status).toBe(200)
    expect((await res.json()).topshot_listed_census).toBeNull()
  })

  it("a census payload of the wrong shape is null, not passed through", async () => {
    state.data = { loan_offers: { count: 3 } }
    state.census = { data: { copies_listed: "1050000" }, error: null }
    expect((await (await GET(req("https://t/api/analytics/listings/summary"))).json()).topshot_listed_census).toBeNull()
  })

  it("the census is not read at all when the summary RPC itself failed", async () => {
    state.error = { message: "boom" }
    state.census = { data: CENSUS, error: null }
    const res = await GET(req("https://t/api/analytics/listings/summary"))
    expect(res.status).toBe(500)
    expect(state.calls).not.toContain("topshot_listed_census")
  })
})
