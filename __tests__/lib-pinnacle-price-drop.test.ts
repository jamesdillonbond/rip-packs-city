import { describe, it, expect } from "vitest"
import { median, pinPriceDrop } from "@/lib/pinnacle/price-drop"

// The pin page's one-pin twin of get_pinnacle_recent_sales_medians (2026-12-06).
const NOW = Date.parse("2026-12-06T20:00:00Z")
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString()
const sale = (price: number, d: number) => ({ sale_price_usd: price, sold_at: daysAgo(d) })
const base = { salesLimit: 25, confidence: "HIGH", nowMs: NOW }

describe("median", () => {
  it("odd, even and empty", () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})

describe("pinPriceDrop", () => {
  it("an ask 10%+ under the median of the pin's sales in 30 days is a price drop", () => {
    const r = pinPriceDrop({ ...base, sales: [sale(50, 1), sale(30, 3), sale(34, 5), sale(25, 9)], floorAskUsd: 26 })
    expect(r).toEqual({ median_usd: 32, drop_pct: 18.8, sales_30d: 4 })
  })
  it("⛔ the MEDIAN, not the average: five $1 sales and one $40 sale do not make a $1 ask a drop", () => {
    const sales = [sale(1, 1), sale(1, 2), sale(1, 3), sale(1, 4), sale(1, 5), sale(40, 6)]
    expect(pinPriceDrop({ ...base, sales, floorAskUsd: 1 })).toBeNull()
  })
  it("under 10% is no claim; an ask above the median is no claim", () => {
    const sales = [sale(34, 1), sale(34, 2), sale(34, 3)]
    expect(pinPriceDrop({ ...base, sales, floorAskUsd: 32 })).toBeNull()
    expect(pinPriceDrop({ ...base, sales, floorAskUsd: 40 })).toBeNull()
  })
  it("needs 3 sales in 30 days, the newest within 14", () => {
    expect(pinPriceDrop({ ...base, sales: [sale(34, 1), sale(34, 2), sale(34, 40)], floorAskUsd: 20 })).toBeNull()
    expect(pinPriceDrop({ ...base, sales: [sale(34, 15), sale(34, 16), sale(34, 17)], floorAskUsd: 20 })).toBeNull()
    expect(pinPriceDrop({ ...base, sales: [sale(34, 13), sale(34, 16), sale(34, 17)], floorAskUsd: 20 })).not.toBeNull()
  })
  it("only a pin priced from sales, and only with a live ask", () => {
    const sales = [sale(34, 1), sale(34, 2), sale(34, 3)]
    for (const confidence of ["LOW", "ASK_ONLY", "STALE", null]) expect(pinPriceDrop({ ...base, confidence, sales, floorAskUsd: 20 })).toBeNull()
    expect(pinPriceDrop({ ...base, confidence: "medium", sales, floorAskUsd: 20 })).not.toBeNull()
    expect(pinPriceDrop({ ...base, sales, floorAskUsd: null })).toBeNull()
    expect(pinPriceDrop({ ...base, sales, floorAskUsd: 0 })).toBeNull()
  })
  it("⛔ a full list that sits entirely inside the window may be cut: no claim from a truncated window", () => {
    const full = Array.from({ length: 25 }, (_, i) => sale(34, i * 0.5))
    expect(pinPriceDrop({ ...base, sales: full, floorAskUsd: 20 })).toBeNull()
    // CONTROL: a full list whose tail is older than the window covers the whole window.
    const covered = [...Array.from({ length: 24 }, (_, i) => sale(34, i * 0.5)), sale(34, 45)]
    expect(pinPriceDrop({ ...base, sales: covered, floorAskUsd: 20 })).toMatchObject({ sales_30d: 24 })
  })
  it("rows with no price or no date are ignored, never counted", () => {
    const sales = [sale(34, 1), sale(34, 2), { sale_price_usd: null, sold_at: daysAgo(3) }, { sale_price_usd: 34, sold_at: null }]
    expect(pinPriceDrop({ ...base, sales, floorAskUsd: 20 })).toBeNull()
  })
})
