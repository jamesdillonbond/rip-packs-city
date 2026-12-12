import { describe, it, expect, beforeEach, vi } from "vitest"

// Route test for app/api/public/insights/allday-version-premiums/route.ts (2026-12-11). Pins: a good read returns
// rows + summary with the window and minimum stated; a failed read is a 5xx, never an empty board.

const state: { payload: any; throwErr: Error | null } = { payload: null, throwErr: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/allday-version-premiums", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/allday-version-premiums")>()
  return {
    ...actual,
    fetchAllDayVersionPremiums: async () => {
      if (state.throwErr) throw state.throwErr
      return state.payload
    },
  }
})

import { GET } from "@/app/api/public/insights/allday-version-premiums/route"

beforeEach(() => {
  state.payload = { rows: [], summary: [], fetchedAt: null }
  state.throwErr = null
})

describe("GET /api/public/insights/allday-version-premiums", () => {
  it("returns rows and summary, states the window and minimum, and caches an hour", async () => {
    state.payload = { rows: [{ external_id: "4672", premium_mult: 31 }], summary: [{ label: "/25 vs /299", rows: 3, median_mult: 4 }], fetchedAt: "2026-12-12T03:40:00Z" }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.summary[0].label).toBe("/25 vs /299")
    expect(body.meta.window_days).toBe(180)
    expect(body.meta.min_sales_each_side).toBe(3)
    expect(body.meta.fetched_at).toBe("2026-12-12T03:40:00Z")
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
