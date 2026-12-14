// __tests__/gacha-board.test.ts
//
// The public /insights/gacha board (lib/insights/gacha-board.ts). Pins the honesty properties:
//   • a machine without a positive price is DROPPED, never rendered as a $0 pack;
//   • a missing platform figure stays NULL (never a fabricated 0) and the headline skips it;
//   • a malformed odds band is skipped, never read as 0 %;
//   • a null sort key sorts LAST, so a machine with no odds never tops "best shot at the price".

import { describe, expect, it } from "vitest"
import { normalizeGachaRow, parseGachaBands, sortGachaRows, summarizeGacha, type GachaRow } from "@/lib/insights/gacha-board"

function row(over: Partial<Record<string, unknown>>): GachaRow {
  const r = normalizeGachaRow({ machine_id: "m", title: "M", price_usd: 100, source_url: "https://courtyard.io/vending-machine/m", ...over })
  if (!r) throw new Error("fixture dropped")
  return r
}

describe("normalizeGachaRow", () => {
  it("drops a machine whose price is missing, zero or negative instead of rendering a $0 pack", () => {
    expect(normalizeGachaRow({ machine_id: "a", price_usd: null })).toBeNull()
    expect(normalizeGachaRow({ machine_id: "a", price_usd: 0 })).toBeNull()
    expect(normalizeGachaRow({ machine_id: "a", price_usd: -5 })).toBeNull()
    expect(normalizeGachaRow({ machine_id: "", price_usd: 25 })).toBeNull()
  })

  it("keeps a missing stated EV, buyback ratio and pull count as null, not 0", () => {
    const r = row({ stated_ev_usd: null, buyback_ratio: "", pulls_24h: undefined })
    expect(r.stated_ev_usd).toBeNull()
    expect(r.buyback_ratio).toBeNull()
    expect(r.pulls_24h).toBeNull()
  })

  it("reads numeric strings from PostgREST numeric columns", () => {
    const r = row({ price_usd: "1000.00", stated_ev_usd: "960.00", sellback_return_pct: "0.8122" })
    expect(r.price_usd).toBe(1000)
    expect(r.stated_ev_usd).toBe(960)
    expect(r.sellback_return_pct).toBeCloseTo(0.8122)
  })
})

describe("parseGachaBands", () => {
  it("skips a malformed band rather than reading it as 0 % and sorts by value", () => {
    const bands = parseGachaBands({
      buckets: [
        { minValueUsd: 1000, maxValueUsd: 2000, oddsPercent: 48 },
        { minValueUsd: "x", maxValueUsd: 765, oddsPercent: 50 },
        { minValueUsd: 527.5, maxValueUsd: 765, oddsPercent: 50 },
      ],
    })
    expect(bands).toEqual([
      { min: 527.5, max: 765, pct: 50 },
      { min: 1000, max: 2000, pct: 48 },
    ])
  })

  it("returns no bands when the platform publishes none", () => {
    expect(parseGachaBands(null)).toEqual([])
    expect(parseGachaBands({ buckets: "nope" })).toEqual([])
  })
})

describe("sortGachaRows", () => {
  it("puts a machine with no odds LAST on the chance sort, never first", () => {
    const rows = [row({ machine_id: "none", chance_at_price_high: null }), row({ machine_id: "low", chance_at_price_high: 12 }), row({ machine_id: "high", chance_at_price_high: 50 })]
    expect(sortGachaRows(rows, "chance").map((r) => r.machine_id)).toEqual(["high", "low", "none"])
  })

  it("sorts cheapest first on the price sort and does not mutate its input", () => {
    const rows = [row({ machine_id: "b", price_usd: 500 }), row({ machine_id: "a", price_usd: 25 })]
    const sorted = sortGachaRows(rows, "price")
    expect(sorted.map((r) => r.machine_id)).toEqual(["a", "b"])
    expect(rows.map((r) => r.machine_id)).toEqual(["b", "a"])
  })
})

describe("summarizeGacha", () => {
  it("leaves a headline figure null when no machine carries it, instead of reporting 0", () => {
    const s = summarizeGacha([row({ sellback_return_pct: null, spend_24h_usd: null })])
    expect(s.sellbackMin).toBeNull()
    expect(s.spend24h).toBeNull()
    expect(s.machines).toBe(1)
  })

  it("sums spend and spans the sell-back range over the machines that carry them", () => {
    const s = summarizeGacha([
      row({ machine_id: "a", sellback_return_pct: 0.812, spend_24h_usd: 1000 }),
      row({ machine_id: "b", sellback_return_pct: 0.846, spend_24h_usd: null }),
      row({ machine_id: "c", sellback_return_pct: null, spend_24h_usd: 500 }),
    ])
    expect(s.sellbackMin).toBeCloseTo(0.812)
    expect(s.sellbackMax).toBeCloseTo(0.846)
    expect(s.spend24h).toBe(1500)
  })
})
