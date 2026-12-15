import { describe, it, expect } from "vitest"
import { boardSinceDate, buildGachaBoard, fetchGachaWeekly, normalizeWeeklyRow, type GachaWeeklyRow } from "@/lib/insights/gacha-onchain-board"

// lib/insights/gacha-onchain-board.ts — arithmetic + read for /insights/gacha (2026-12-14).

const row = (over: Partial<GachaWeeklyRow> = {}): GachaWeeklyRow => ({
  platform: "courtyard",
  path: "pack_contract",
  week_start: "2026-11-30",
  price_usd: 25,
  days: 7,
  last_pull_date: "2026-12-06",
  cards_pulled: 100,
  usdc_paid: 2500,
  cards_sold_back_7d: 90,
  usdc_back_7d: 1800,
  computed_at: "2026-12-14T12:00:00Z",
  ...over,
})

describe("buildGachaBoard", () => {
  it("reproduces the 12-05 cohort return from its totals (75 %)", () => {
    const b = buildGachaBoard([row({ cards_pulled: 90338, usdc_paid: 1102676, cards_sold_back_7d: 86616, usdc_back_7d: 830677 })])
    expect(b.latestComplete?.return_pct).toBeCloseTo(0.7533, 3)
    expect(b.latestComplete?.sold_back_share).toBeCloseTo(0.9588, 3)
  })
  it("keeps relayer and unpaid Cards OUT of every return figure", () => {
    const b = buildGachaBoard([
      row(),
      row({ path: "relayer", price_usd: 0, cards_pulled: 5000, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null }),
      row({ path: "pack_contract_unpaid", price_usd: 0, cards_pulled: 40, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null }),
    ])
    const w = b.weeks[0]
    expect(w.cards_pulled).toBe(100)
    expect(w.relayer_cards).toBe(5000)
    expect(w.unpaid_cards).toBe(40)
    expect(w.return_pct).toBeCloseTo(0.72, 6)
    expect(b.prices.map((p) => p.price_usd)).toEqual([25])
  })
  it("headlines the newest COMPLETE week, never a partial one", () => {
    const b = buildGachaBoard([row({ week_start: "2026-12-07", days: 3, usdc_back_7d: 2500 }), row()])
    expect(b.weeks.map((w) => w.week_start)).toEqual(["2026-12-07", "2026-11-30"])
    expect(b.weeks[0].complete).toBe(false)
    expect(b.latestComplete?.week_start).toBe("2026-11-30")
    expect(b.priceWeeks).toEqual(["2026-11-30"])
  })
  it("sums price points over the latest complete weeks, cheapest first", () => {
    const b = buildGachaBoard([
      row({ price_usd: 25 }),
      row({ price_usd: 2, cards_pulled: 100, usdc_paid: 20, cards_sold_back_7d: 100, usdc_back_7d: 14 }),
      row({ week_start: "2026-11-23", price_usd: 2, cards_pulled: 100, usdc_paid: 20, cards_sold_back_7d: 50, usdc_back_7d: 6 }),
    ])
    expect(b.prices.map((p) => p.price_usd)).toEqual([2, 25])
    expect(b.prices[0]).toMatchObject({ cards_pulled: 200, usdc_paid: 40, usdc_back_7d: 20, return_pct: 0.5 })
  })
  it("folds price points under MIN_PRICE_CARDS into one 'other' row — totals unchanged", () => {
    const b = buildGachaBoard([
      row({ price_usd: 25, cards_pulled: 500, usdc_paid: 12500, cards_sold_back_7d: 400, usdc_back_7d: 9000 }),
      row({ price_usd: 71.1, cards_pulled: 2, usdc_paid: 142.2, cards_sold_back_7d: 2, usdc_back_7d: 100 }),
      row({ price_usd: 33.33, cards_pulled: 3, usdc_paid: 100, cards_sold_back_7d: 1, usdc_back_7d: 0 }),
    ])
    expect(b.prices.map((p) => p.price_usd)).toEqual([25])
    expect(b.priceOther).toMatchObject({ price_usd: null, points: 2, cards_pulled: 5, usdc_paid: 242.2, usdc_back_7d: 100 })
    expect(b.priceOther?.return_pct).toBeCloseTo(100 / 242.2, 6)
    const sum = b.prices.reduce((s, p) => s + p.cards_pulled, 0) + (b.priceOther?.cards_pulled ?? 0)
    expect(sum).toBe(b.weeks[0].cards_pulled)
  })
  it("has no 'other' row when every price point is large enough", () => {
    expect(buildGachaBoard([row()]).priceOther).toBeNull()
  })
  it("is empty — not zero — with no rows", () => {
    const b = buildGachaBoard([])
    expect(b.latestComplete).toBeNull()
    expect(b.weeks).toEqual([])
    expect(b.computedAt).toBeNull()
  })
  it("returns null, not 0 %, for a week with nothing paid", () => {
    const b = buildGachaBoard([row({ path: "relayer", price_usd: 0, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null })])
    expect(b.weeks[0].return_pct).toBeNull()
    expect(b.latestComplete).toBeNull()
  })
})

describe("normalizeWeeklyRow / boardSinceDate", () => {
  it("parses numeric strings and refuses unknown paths", () => {
    expect(normalizeWeeklyRow({ ...row(), usdc_paid: "12.50" })?.usdc_paid).toBe(12.5)
    expect(normalizeWeeklyRow({ ...row(), path: "x" })).toBeNull()
  })
  it("starts on a Monday", () => {
    const d = boardSinceDate(new Date("2026-12-14T21:00:00Z"), 1)
    expect(d).toBe("2026-12-07")
    expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(1)
  })
})

describe("fetchGachaWeekly", () => {
  const db = (res: { data: unknown; error: { message: string } | null }) => {
    const q = { select: () => q, eq: () => q, gte: () => q, order: () => q, limit: async () => res }
    return { from: () => q }
  }
  it("returns rows on success", async () => {
    const r = await fetchGachaWeekly(db({ data: [row()], error: null }), { platform: "courtyard" })
    expect(r.error).toBeNull()
    expect(r.data).toHaveLength(1)
  })
  it("returns data:null on a failed read — never []", async () => {
    const r = await fetchGachaWeekly(db({ data: null, error: { message: "timeout" } }), { platform: "courtyard" })
    expect(r.data).toBeNull()
    expect(r.error?.message).toBe("timeout")
  })
  it("treats an unparseable row and a full 1000-row page as failed reads", async () => {
    expect((await fetchGachaWeekly(db({ data: [{ ...row(), path: "?" }], error: null }), { platform: "courtyard" })).data).toBeNull()
    expect((await fetchGachaWeekly(db({ data: Array.from({ length: 1000 }, () => row()), error: null }), { platform: "courtyard" })).data).toBeNull()
  })
})
