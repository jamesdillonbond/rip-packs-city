// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render } from "@testing-library/react"
import MarketIndexClient, { type Row } from "@/app/insights/market/MarketIndexClient"
import { MIN_WINDOW_SALES, tierTrend, windowLevel, type TrendDay } from "@/lib/insights/market-index-trend"

// 2026-12-28: the RPC Index compared one day's median with one other day's. Top Shot Ultimate read "+809% 30d" off
// two single sales; Disney Pinnacle Open read "+100%" off one $2 day after six $1 days.

const day = (d: string, median: number, sales: number): TrendDay => ({ d, median, sales })
const week = (end: number, month: string, medians: number[], sales: number) =>
  medians.map((m, i) => day(`2026-${month}-${String(end - medians.length + 1 + i).padStart(2, "0")}`, m, sales))

afterEach(() => cleanup())

describe("windowLevel", () => {
  it("weights each day by its sales, and one odd day does not move it", () => {
    expect(windowLevel(week(27, "12", [1, 1, 1, 1, 1, 1, 2], 900), "2026-12-27")).toEqual({ level: 1, sales: 6300 })
    expect(windowLevel([day("2026-12-26", 1, 1), day("2026-12-27", 9, 50)], "2026-12-27").level).toBe(9)
  })
  it("reads only the 7 days ending on the date: the 8th day back and later days are out", () => {
    const d = [day("2026-12-20", 500, 99), day("2026-12-21", 5, 3), day("2026-12-28", 700, 99)]
    expect(windowLevel(d, "2026-12-27")).toEqual({ level: 5, sales: 3 })
  })
  it("averages the two middle days when the sales split exactly in half", () => {
    expect(windowLevel([day("2026-12-26", 2, 5), day("2026-12-27", 4, 5)], "2026-12-27").level).toBe(3)
  })
  it("is null, not zero, when nothing sold", () => {
    expect(windowLevel([day("2026-11-01", 5, 5)], "2026-12-27")).toEqual({ level: null, sales: 0 })
  })
})

describe("tierTrend", () => {
  it("Pinnacle Open on 12-27: six $1 days and one $2 day is flat, not +100%", () => {
    const days = [...week(27, "11", [1, 2, 3, 1, 1, 1, 1], 150), ...week(27, "12", [1, 1, 1, 1, 1, 1, 2], 900)]
    expect(tierTrend(days, "2026-12-27")).toEqual({ level: 1, change30d: 0 })
  })
  it("prints no change when either week holds too few sales", () => {
    expect(tierTrend([day("2026-11-27", 275, 1), day("2026-12-27", 2499, 1)], "2026-12-27")).toEqual({ level: 2499, change30d: null })
    const thinPrior = [day("2026-11-27", 10, MIN_WINDOW_SALES - 1), day("2026-12-27", 20, 500)]
    expect(tierTrend(thinPrior, "2026-12-27").change30d).toBeNull()
    const enough = [day("2026-11-27", 10, MIN_WINDOW_SALES), day("2026-12-27", 20, MIN_WINDOW_SALES)]
    expect(tierTrend(enough, "2026-12-27").change30d).toBe(100)
  })
  it("no date, no claim", () => {
    expect(tierTrend([], null)).toEqual({ level: null, change30d: null })
  })
})

describe("the board", () => {
  const row = (d: string, tier: string, median: number, sales: number): Row => ({ d, tier, sales, volume_usd: median * sales, median_px: median, avg_px: median, max_px: median })
  const rows: Row[] = []
  for (const [month, last] of [["11", 1], ["12", 2]] as const)
    for (let i = 21; i <= 27; i++) {
      rows.push(row(`2026-${month}-${i}`, "ALL", 1, 1000), row(`2026-${month}-${i}`, "COMMON", i === 27 ? last : 1, 900))
    }
  rows.push(row("2026-11-27", "ULTIMATE", 275, 1), row("2026-12-27", "ULTIMATE", 2499, 1))

  it("prints the 7-day price and change, and leaves Ultimate off with its count", () => {
    const { container } = render(<MarketIndexClient initialRows={rows} initialFetchedAt="2026-12-28T00:00:00Z" />)
    const cards = [...container.querySelectorAll(".rpc-mk-card")].map((c) => (c.textContent ?? "").replace(/\s+/g, " "))
    expect(cards).toHaveLength(1)
    expect(cards[0]).toContain("COMMON")
    expect(cards[0]).toContain("7-day price $1.00")
    expect(container.querySelector(".rpc-mk-card-chg")?.textContent).toBe("0% 30d")
    expect(container.textContent).not.toContain("809%")
    expect(container.textContent).toContain("it traded 2 times in this window")
  })
  it("on a failed read claims no Ultimate count", () => {
    const { container } = render(<MarketIndexClient initialRows={[]} initialFetchedAt={null} loadError="boom" />)
    expect(container.textContent).toContain("it trades too rarely for an index")
    expect(container.textContent).not.toMatch(/traded 0 times/)
  })
})
