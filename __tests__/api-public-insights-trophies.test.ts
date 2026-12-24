import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/public/insights/trophies. Thin wrapper over the
// v_insights_trophies view via a chained supabaseAdmin query builder. Pins the
// param guards (invalid collection / type / sort → 400 pre-DB) plus the happy and
// rpc-error paths through a thenable mock builder.

const state: { data: any; error: any } = { data: [], error: null }

vi.mock("@/lib/supabase", () => {
  const b: any = {
    select: () => b,
    eq: () => b,
    in: () => b,
    gte: () => b,
    gt: () => b,
    not: () => b,
    or: () => b,
    order: () => b,
    limit: () => b,
    then: (resolve: any) => resolve({ data: state.data, error: state.error }),
  }
  return { supabaseAdmin: { from: () => b, rpc: () => b } }
})

import { GET } from "@/app/api/public/insights/trophies/route"

const req = (url: string) => ({ url, nextUrl: new URL(url) }) as any
const BASE = "https://t/api/public/insights/trophies"

beforeEach(() => {
  state.data = []
  state.error = null
})

describe("GET /api/public/insights/trophies", () => {
  // 2026-10-18 RE-PINNED: laliga_golazos was the "invalid" subject, but every
  // published collection is now on the board; a slug the registry lacks is not.
  it("400s on an invalid collection", async () => {
    const res = await GET(req(`${BASE}?collection=not_a_collection`))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("collection must be one of")
  })

  it("400s on an invalid type", async () => {
    const res = await GET(req(`${BASE}?type=bogus`))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("type must be one of")
  })

  it("400s on an invalid sort", async () => {
    const res = await GET(req(`${BASE}?sort=nope`))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("sort must be one of")
  })

  it("returns trophy rows on the happy path", async () => {
    state.data = [{ edition_id: "e1", is_one_of_one: true, fmv_usd: 9000 }]
    const res = await GET(req(`${BASE}?collection=nba_top_shot&type=one_of_one&sort=fmv`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.meta.source).toBe("v_insights_trophies")
    expect(body.meta.total_rows).toBe(1)
    expect(body.rows).toHaveLength(1)
  })

  // 2026-12-24: the last sale is a second read. This mock answers it with the board's own rows, which carry no sale.
  it("carries the last sale of a 1-of-1, and says so when that read fails without failing the board", async () => {
    state.data = [{ edition_id: "e1", collection: "nba_top_shot", is_one_of_one: true, fmv_usd: 9000, price_usd: 1600, sold_at: "2026-02-21T09:21:52Z" }]
    const res = await GET(req(`${BASE}?collection=nba_top_shot`))
    const body = await res.json()
    expect(body.meta.last_sales_ok).toBe(true)
    expect(body.rows[0]).toMatchObject({ last_sale_usd: 1600, last_sale_at: "2026-02-21T09:21:52Z" })
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600")
    // 1,000 rows = a full page, so the sales read is incomplete; the board itself is fine.
    vi.spyOn(console, "error").mockImplementation(() => {})
    state.data = Array.from({ length: 1000 }, () => state.data[0])
    const partial = await GET(req(`${BASE}?collection=nba_top_shot&limit=500`))
    const pb = await partial.json()
    expect(partial.status).toBe(200)
    expect(pb.meta.last_sales_ok).toBe(false)
    expect(pb.rows[0].last_sale_usd).toBeNull()
    expect(partial.headers.get("Cache-Control")).toBe("public, s-maxage=60")
  })

  it("meta.source names the table each collection is read from, not always the view", async () => {
    state.data = []
    const pin = await (await GET(req(`${BASE}?collection=disney_pinnacle`))).json()
    expect(pin.meta.source).toBe("pinnacle_catalog")
    const all = await (await GET(req(`${BASE}`))).json()
    expect(all.meta.source).toBe("v_insights_trophies+pinnacle_catalog")
  })

  it("500s on a query error", async () => {
    state.error = { message: "db" }
    const res = await GET(req(BASE))
    expect(res.status).toBe(500)
    const body = await res.json()
    // The driver's own text must never reach an anon caller (deep-audit D3):
    // these are PUBLIC routes, so a Postgres message here is a leak.
    expect(body.error).not.toContain("db")
    expect(body.code).toBe("internal")
    expect(body.retryable).toBe(false)
  })
})
