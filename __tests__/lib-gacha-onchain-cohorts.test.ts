import { describe, it, expect } from "vitest"
import {
  clampDaysBack,
  DAILY_DAYS_BACK,
  daysBackToCloseGap,
  GACHA_COHORTS_SQL,
  gachaCohortsQueryId,
  MAX_DAYS_BACK,
  normalizeCohortRow,
} from "@/lib/dune/gacha-onchain-cohorts"

// lib/dune/gacha-onchain-cohorts.ts — the Dune half of the on-chain gacha returns board (2026-12-14).

const ret = (over: Record<string, unknown> = {}) => ({
  pull_date: "2026-12-05",
  path: "pack_contract",
  price_usd: 25,
  cards_pulled: 100,
  usdc_paid: 2500,
  cards_sold_back_7d: 96,
  usdc_back_7d: 1875,
  ...over,
})

describe("normalizeCohortRow", () => {
  it("keeps a USDC-paid pack-contract row", () => {
    expect(normalizeCohortRow(ret())).toEqual({
      platform: "courtyard", chain: "polygon", path: "pack_contract", pull_date: "2026-12-05", price_usd: 25,
      cards_pulled: 100, usdc_paid: 2500, cards_sold_back_7d: 96, usdc_back_7d: 1875,
    })
  })
  it("rounds the price to cents and accepts numeric strings", () => {
    expect(normalizeCohortRow(ret({ price_usd: "33.333333", cards_pulled: "3" , cards_sold_back_7d: "1"}))?.price_usd).toBe(33.33)
  })
  it("stores count-only paths with NULL money columns — never a fabricated 0", () => {
    for (const path of ["relayer", "pack_contract_unpaid"]) {
      const r = normalizeCohortRow({ pull_date: "2026-12-05", path, price_usd: 0, cards_pulled: 10, usdc_paid: 99, cards_sold_back_7d: 3, usdc_back_7d: 5 })
      expect(r).toMatchObject({ path, price_usd: 0, cards_pulled: 10, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null })
    }
  })
  it("refuses a return row whose money columns are missing (a fabricated 0 would publish as a fact)", () => {
    expect(normalizeCohortRow(ret({ usdc_back_7d: null }))).toBeNull()
    expect(normalizeCohortRow(ret({ usdc_paid: undefined }))).toBeNull()
  })
  it("refuses impossible rows", () => {
    expect(normalizeCohortRow(ret({ cards_sold_back_7d: 101 }))).toBeNull()
    expect(normalizeCohortRow(ret({ price_usd: 0 }))).toBeNull()
    expect(normalizeCohortRow(ret({ cards_pulled: 1.5 }))).toBeNull()
    expect(normalizeCohortRow(ret({ path: "other" }))).toBeNull()
    expect(normalizeCohortRow(ret({ pull_date: "Dec 5" }))).toBeNull()
  })
})

describe("daysBackToCloseGap", () => {
  const now = new Date("2027-01-14T10:53:00Z") // the newest closed pull date is 01-06
  it("covers a pause, keeps the daily default, and never exceeds the cap", () => {
    expect(daysBackToCloseGap(3, "2026-12-07", now)).toBe(30)
    expect(daysBackToCloseGap(3, "2027-01-05", now)).toBe(3)
    expect(daysBackToCloseGap(45, "2026-12-07", now)).toBe(45)
    expect(daysBackToCloseGap(3, "2026-01-01", now)).toBe(MAX_DAYS_BACK)
    expect(daysBackToCloseGap(3, null, now)).toBe(3)
  })
})

describe("clampDaysBack / gachaCohortsQueryId", () => {
  it("defaults, floors and caps days_back", () => {
    expect(clampDaysBack(null)).toBe(DAILY_DAYS_BACK)
    expect(clampDaysBack("abc")).toBe(DAILY_DAYS_BACK)
    expect(clampDaysBack("0")).toBe(DAILY_DAYS_BACK)
    expect(clampDaysBack("7.9")).toBe(7)
    expect(clampDaysBack("500")).toBe(MAX_DAYS_BACK)
  })
  it("reads only a numeric query id", () => {
    expect(gachaCohortsQueryId({ GACHA_COHORTS_QUERY_ID: " 9400001 " })).toBe("9400001")
    expect(gachaCohortsQueryId({ GACHA_COHORTS_QUERY_ID: "x1" })).toBeNull()
    expect(gachaCohortsQueryId({})).toBeNull()
  })
})

describe("GACHA_COHORTS_SQL", () => {
  it("reads public chain tables only — no platform API", () => {
    expect(GACHA_COHORTS_SQL).not.toMatch(/courtyard\.io|collectorcrypt|http/i)
    expect(GACHA_COHORTS_SQL).toMatch(/nft\.transfers/)
    expect(GACHA_COHORTS_SQL).toMatch(/polygon\.transactions/)
  })
  it("returns only CLOSED pull dates (≥ 8 days old) and a 7-day sell-back window", () => {
    expect(GACHA_COHORTS_SQL).toMatch(/date_add\('day', -8, current_date\) AS last_pull_date/)
    expect(GACHA_COHORTS_SQL).toMatch(/bk\.back_date BETWEEN p\.pull_date AND date_add\('day', 7, p\.pull_date\)/)
    expect(GACHA_COHORTS_SQL).toMatch(/\{\{days_back\}\}/)
  })
  it("returns aggregates, never a wallet or transaction column", () => {
    const i = GACHA_COHORTS_SQL.lastIndexOf("\n)\nSELECT ")
    expect(i).toBeGreaterThan(0)
    const outer = GACHA_COHORTS_SQL.slice(i)
    for (const c of ["pull_date", "path", "price_usd", "cards_pulled", "usdc_paid", "cards_sold_back_7d", "usdc_back_7d"]) expect(outer).toContain(c)
    expect(outer).not.toMatch(/\b(seller|tx_hash|buyer|hash)\b/)
    // planted-defect control: the same check does see an address column when one is there
    expect(`${outer}, p.tx_hash`).toMatch(/\b(seller|tx_hash|buyer|hash)\b/)
  })
})
