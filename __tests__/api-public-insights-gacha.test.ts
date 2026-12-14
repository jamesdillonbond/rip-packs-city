import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-14: /api/public/insights/gacha — the on-chain Courtyard pull-returns board (public Polygon records via Dune).
// Pins: an unknown platform is REFUSED (never answered with Courtyard's figures — the substitution face); a failed or
// thrown read maps to the shared 5xx envelope (never an empty board); an empty-but-ok read answers 200 with a null
// headline (never a 0 %); the response carries totals only — no wallet address or transaction hash — and its note says
// what is and is not counted.

type Res = { data: unknown; error: unknown }
const state: { res: Res; throwErr: Error | null; calls: number } = { res: { data: [], error: null }, throwErr: null, calls: 0 }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/gacha-onchain-board", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/gacha-onchain-board")>()
  return {
    ...actual,
    fetchGachaWeekly: async () => {
      state.calls++
      if (state.throwErr) throw state.throwErr
      return state.res
    },
  }
})

import { GET } from "@/app/api/public/insights/gacha/route"

const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as unknown as Parameters<typeof GET>[0]
const base = "https://t/api/public/insights/gacha"
const row = {
  platform: "courtyard", path: "pack_contract", week_start: "2026-11-30", price_usd: 25, days: 7, last_pull_date: "2026-12-06",
  cards_pulled: 90338, usdc_paid: 1102676, cards_sold_back_7d: 86616, usdc_back_7d: 830677, computed_at: "2026-12-14T20:00:00Z",
}

beforeEach(() => {
  state.res = { data: [], error: null }
  state.throwErr = null
  state.calls = 0
})

describe("GET /api/public/insights/gacha", () => {
  it("returns the weekly board with the headline week, the note and a cache header", async () => {
    state.res = { data: [row], error: null }
    const res = await GET(req(base))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.latest_complete_week.week_start).toBe("2026-11-30")
    expect(body.latest_complete_week.return_pct).toBeCloseTo(0.7533, 3)
    expect(body.prices.rows).toHaveLength(1)
    expect(body.meta.units).toBe("Cards")
    expect(body.meta.note).toMatch(/relayer path are counted as Cards but not in any return figure/)
    expect(body.meta.note).toMatch(/not odds/)
    expect(res.headers.get("Cache-Control")).toMatch(/s-maxage=3600/)
  })

  it("carries no wallet address or transaction hash", async () => {
    state.res = { data: [row], error: null }
    const body = JSON.stringify(await (await GET(req(base))).json())
    expect(body).not.toMatch(/0x[0-9a-f]{6,}/i)
  })

  it("answers an empty-but-ok read with a null headline, never 0 %", async () => {
    const res = await GET(req(base))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.latest_complete_week).toBeNull()
    expect(body.weeks).toEqual([])
  })

  it("refuses an unknown platform instead of answering with Courtyard's figures", async () => {
    state.res = { data: [row], error: null }
    const res = await GET(req(`${base}?platform=collector_crypt`))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.weeks).toBeUndefined()
    expect(JSON.stringify(body)).not.toMatch(/830677|2026-11-30/)
    expect(state.calls).toBe(0)
  })

  it("maps a failed read to a 5xx, never an empty board", async () => {
    state.res = { data: null, error: { message: "timeout" } }
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.weeks).toBeUndefined()
    expect(body.latest_complete_week).toBeUndefined()
  })

  it("maps a thrown read to a 5xx", async () => {
    state.throwErr = new Error("boom")
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
  })
})
