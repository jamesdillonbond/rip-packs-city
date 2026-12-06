// __tests__/lib-analytics-market-period.test.ts
//
// The Analytics tab's time window (2026-12-06). UFC Strike clears about one sale a month, so a fixed 30-day window
// rendered "No data" in every sales panel while a year of sales sat one parameter away. The default now widens
// itself — but only on a real, successful thin answer, and never over the collector's own pick.

import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { MARKET_PERIODS, THIN_30D_SALES, effectiveMarketPeriod, isMarketPeriod, isThinThirtyDayAnswer, marketPeriodPhrases } from "@/lib/analytics/market-period"

describe("effectiveMarketPeriod", () => {
  it("defaults to 30 days", () => {
    expect(effectiveMarketPeriod(null, false)).toBe("30d")
  })
  it("widens to the year to date once the 30-day answer was thin", () => {
    expect(effectiveMarketPeriod(null, true)).toBe("ytd")
  })
  it("the collector's pick always wins, including picking 30 days on a thin market", () => {
    expect(effectiveMarketPeriod("30d", true)).toBe("30d")
    expect(effectiveMarketPeriod("90d", false)).toBe("90d")
  })
})

describe("isThinThirtyDayAnswer — a failed or foreign answer is never thin", () => {
  it("a 30-day answer under the threshold is thin, zero included", () => {
    expect(isThinThirtyDayAnswer("30d", 0)).toBe(true)
    expect(isThinThirtyDayAnswer("30d", THIN_30D_SALES - 1)).toBe(true)
  })
  it("at or above the threshold is not", () => {
    expect(isThinThirtyDayAnswer("30d", THIN_30D_SALES)).toBe(false)
  })
  it("a missing or non-numeric total (a degraded read) is not thin", () => {
    expect(isThinThirtyDayAnswer("30d", undefined)).toBe(false)
    expect(isThinThirtyDayAnswer("30d", null)).toBe(false)
    expect(isThinThirtyDayAnswer("30d", "0")).toBe(false)
    expect(isThinThirtyDayAnswer("30d", Number.NaN)).toBe(false)
  })
  it("a thin answer for a wider window does not re-trigger the widening", () => {
    expect(isThinThirtyDayAnswer("ytd", 3)).toBe(false)
    expect(isThinThirtyDayAnswer("90d", 3)).toBe(false)
  })
})

describe("phrases", () => {
  it("every offered period has a chip and reads as a sentence", () => {
    for (const p of MARKET_PERIODS) {
      const ph = marketPeriodPhrases(p)
      expect(ph.chip.length).toBeGreaterThan(0)
      expect(`No marketplace activity ${ph.emptyTail}.`).not.toMatch(/undefined|last ytd/)
    }
    expect(marketPeriodPhrases("ytd").heading).toBe("year to date")
    expect(marketPeriodPhrases("30d").versus).toBe("prev 30d")
  })
  it("isMarketPeriod refuses anything not offered", () => {
    expect(isMarketPeriod("ytd")).toBe(true)
    expect(isMarketPeriod("all")).toBe(false)
    expect(isMarketPeriod(null)).toBe(false)
  })
})

describe("wiring in the Analytics tab", () => {
  const src = readFileSync(join(process.cwd(), "app/(collections)/[collection]/analytics/CollectionAnalyticsClient.tsx"), "utf8")
  it("the market read uses the effective period and re-runs when it changes", () => {
    expect(src).toContain("&period=${marketPeriod}&detail=full&comparison=true")
    expect(src).toContain("}, [collection, marketPeriod])")
    expect(src).not.toContain("&period=30d&")
  })
  it("the widening is set only inside the successful-answer branch", () => {
    expect(src).toMatch(/if \(j && !j\.error\) \{[\s\S]{0,400}isThinThirtyDayAnswer\(j\.period, j\.totals\?\.totalSales\)\) setThin30For\(collection\)/)
  })
})
