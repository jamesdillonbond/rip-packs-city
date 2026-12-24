import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/analytics/sales/summary. No guards; wraps
// analytics_sales_summary and returns the jsonb verbatim. Pins the happy
// pass-through and the rpc-error 500.

const rpc: { data: any; error: any; throws?: boolean } = { data: null, error: null }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async () => {
      if (rpc.throws) throw new Error("connection reset")
      return { data: rpc.data, error: rpc.error }
    },
  },
}))

import { GET } from "@/app/api/analytics/sales/summary/route"

const req = (url = "https://t/api/analytics/sales/summary") => ({ url }) as any

beforeEach(() => { rpc.data = null; rpc.error = null; rpc.throws = false })

describe("GET /api/analytics/sales/summary", () => {
  it("returns the rpc payload verbatim", async () => {
    rpc.data = { total_sales: 500, p50: 12 }
    const res = await GET(req("https://t/api/analytics/sales/summary?window=l30"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total_sales: 500, p50: 12 })
  })

  // 2026-12-24, read live on /analytics/sales with WINDOW = 2025: "+129,999.7%"
  // sale count and "+10,256.9%" volume. analytics_sales_summary never reads
  // `sales` before 2025-01-01, so the "prior period" of 2025 was 2024 with the
  // five Flow collections missing and only Pinnacle's ~1.9k sales in it.
  it("drops the comparison when the earlier period starts before the summary's floor (window = 2025)", async () => {
    rpc.data = { total_sales: 2486206, total_volume_usd: 19150000, prior_period: { total_sales: 1911, total_volume_usd: 184900 } }
    const res = await GET(req("https://t/api/analytics/sales/summary?window=y2025"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.prior_period).toBeNull()
    // the period's own figures are untouched
    expect(body.total_sales).toBe(2486206)
    expect(body.total_volume_usd).toBe(19150000)
  })

  it("NO-CHANGE CONTROL — keeps the comparison when the earlier period sits at or after the floor", async () => {
    const prior = { total_sales: 2486206, total_volume_usd: 19150000 }
    for (const w of ["y2026", "ytd", "l90", "l30", "l7"]) {
      rpc.data = { total_sales: 10, prior_period: prior }
      const body = await (await GET(req(`https://t/api/analytics/sales/summary?window=${w}`))).json()
      expect(body.prior_period, w).toEqual(prior)
    }
  })

  it("500s on an rpc error", async () => {
    rpc.error = { message: "db" }
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("summary_failed")
  })

  it("500s when the rpc throws (outer catch path)", async () => {
    rpc.throws = true
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("summary_failed")
  })
})
