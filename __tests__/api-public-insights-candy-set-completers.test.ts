import { describe, it, expect, beforeEach, vi } from "vitest"

// Route test for app/api/public/insights/candy-set-completers/route.ts (2026-12-11). Pins: a good read returns the
// rows with counts stated as exact (the census is a full walk, not a sample); a failed read is a 5xx, never an
// empty board.

const state: { payload: any; throwErr: Error | null } = { payload: null, throwErr: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/candy/set-completers", async (orig) => {
  const actual = await orig<typeof import("@/lib/candy/set-completers")>()
  return {
    ...actual,
    fetchCandySetCompleters: async () => {
      if (state.throwErr) throw state.throwErr
      return state.payload
    },
  }
})

import { GET } from "@/app/api/public/insights/candy-set-completers/route"

beforeEach(() => {
  state.payload = { rows: [], computedAt: null }
  state.throwErr = null
})

describe("GET /api/public/insights/candy-set-completers", () => {
  it("returns rows, states counts are not floors, and caches an hour", async () => {
    state.payload = { rows: [{ set_id: "s", set_name: "2026 MLB Base Series ICONs", players: 100, completers: 58 }], computedAt: "2026-12-12T11:23:00Z" }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.meta.counts_are_floors).toBe(false)
    expect(body.meta.sets_total).toBe(1)
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600")
  })

  it("a failed read is a 5xx, never an empty board", async () => {
    state.throwErr = new Error("boom")
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
  })
})
