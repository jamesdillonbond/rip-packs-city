import { describe, it, expect, beforeEach, vi } from "vitest"

// Route test for app/api/public/insights/panini-new-collectors/route.ts (board added 2026-12-11 evening). Pins: a
// good read returns the months with the method stated and built=true; an unbuilt table says built=false (never
// an empty board read as "no collectors"); a failed read is a 5xx, never an empty board.

const state: { payload: unknown; throwErr: Error | null } = { payload: null, throwErr: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/panini-new-collectors", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/panini-new-collectors")>()
  return {
    ...actual,
    fetchPaniniNewCollectors: async () => {
      if (state.throwErr) throw state.throwErr
      return state.payload
    },
  }
})

import { GET } from "@/app/api/public/insights/panini-new-collectors/route"
import { EMPTY_PANINI_NEW_COLLECTORS } from "@/lib/insights/panini-new-collectors"

beforeEach(() => {
  state.payload = EMPTY_PANINI_NEW_COLLECTORS
  state.throwErr = null
})

describe("GET /api/public/insights/panini-new-collectors", () => {
  it("returns months, gateway and the method, with built=true", async () => {
    state.payload = {
      ...EMPTY_PANINI_NEW_COLLECTORS,
      months: [{ month: "2026-10-01", complete: true, new_buyers: 92 }],
      gatewayProducts: [{ name: "WC", slug: "wc", sport: "Soccer", buyers: 3 }],
      buyersOnRecord: 10539,
      computedAt: "2026-12-12T14:37:00Z",
    }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.months).toHaveLength(1)
    expect(body.gateway.products).toHaveLength(1)
    expect(body.meta.built).toBe(true)
    expect(body.meta.method).toMatch(/still arriving/)
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600")
  })

  it("an unbuilt table says built=false", async () => {
    const body = await (await GET()).json()
    expect(body.meta.built).toBe(false)
    expect(body.months).toEqual([])
  })

  it("a failed read is a 5xx, never an empty board", async () => {
    state.throwErr = new Error("boom")
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.months).toBeUndefined()
  })
})
