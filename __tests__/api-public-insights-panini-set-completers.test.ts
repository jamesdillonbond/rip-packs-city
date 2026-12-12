import { describe, it, expect, beforeEach, vi } from "vitest"

// Route test for app/api/public/insights/panini-set-completers/route.ts (board added 2026-12-11; this test the same
// evening — the route had none, which reddened api-route-tsx-test-completeness). Pins: a malformed limit is a 400 and
// never reaches the read; a good read returns rows with counts_are_floors stated; a failed read is a 5xx, never an
// empty board.

const state: { payload: any; throwErr: Error | null; lastLimit: number | null } = { payload: null, throwErr: null, lastLimit: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/panini-set-completers", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/panini-set-completers")>()
  return {
    ...actual,
    fetchPaniniSetCompleters: async (_db: unknown, limit: number) => {
      state.lastLimit = limit
      if (state.throwErr) throw state.throwErr
      return state.payload
    },
  }
})

import { GET } from "@/app/api/public/insights/panini-set-completers/route"

const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any
const base = "https://t/api/public/insights/panini-set-completers"

beforeEach(() => {
  state.payload = { rows: [], computedAt: null, setsTotal: null }
  state.throwErr = null
  state.lastLimit = null
})

describe("GET /api/public/insights/panini-set-completers", () => {
  it("a malformed limit is a 400 and never reaches the read", async () => {
    for (const bad of ["0", "abc", "1001", "-1"]) {
      const res = await GET(req(`${base}?limit=${bad}`))
      expect(res.status).toBe(400)
    }
    expect(state.lastLimit).toBeNull()
  })

  it("returns rows with counts stated as floors and the default limit", async () => {
    state.payload = { rows: [{ product_set_id: 1, set_name: "Base" }], computedAt: "2026-12-11T11:11:00Z", setsTotal: 1 }
    const res = await GET(req(base))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.meta.counts_are_floors).toBe(true)
    expect(body.meta.sets_total).toBe(1)
    expect(state.lastLimit).toBe(300)
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600")
  })

  it("a failed read is a 5xx, never an empty board", async () => {
    state.throwErr = new Error("boom")
    const res = await GET(req(`${base}?limit=10`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
  })
})
