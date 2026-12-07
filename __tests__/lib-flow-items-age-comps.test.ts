import { describe, expect, it, vi } from "vitest"

// 2026-12-06 — age in MFL comparables. Pinned (each backed by the walk-forward numbers in
// supabase/migrations/20261206234516…): a fresh pull uses its rating × age-at-mint bucket only
// when that bucket has COMP_MIN_SALES sales; an age multiplier is applied ONLY when it is below
// 1 and rests on AGE_MULTIPLIER_MIN_SALES sales — a multiplier above 1 put 51 % of sales under
// the "adjusted" p25 in the backtest, i.e. it invents bargains; the squad mean is never adjusted.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { AGE_MULTIPLIER_MIN_SALES, COMP_MIN_SALES, ageAdjusted, ageAtMintBand, compValueForPlayer, currentAgeBand, type CompRow, type CompValue, type PlayerComps } from "@/lib/flow-items/read"

const row = (o: Partial<CompRow> = {}): CompRow => ({ overall: 81, position_group: "DEF", sales: 12, median_usd: 30, p25_usd: 25, p75_usd: 35, p10_usd: 20, p90_usd: 40, mean_usd: 31, last_sale_at: "x", ...o })
const comps = (byAge: PlayerComps["freshByAge"]): PlayerComps => ({
  all: [row()], nonFresh: [row({ mean_usd: 28 })], fresh: [row({ sales: 6, p25_usd: 70, p75_usd: 95, p10_usd: 55, p90_usd: 130, mean_usd: 88, median_usd: 80 })], freshByAge: byAge,
})
const ageRow = (sales: number) => ({ overall: 81, age_band: 2, sales, median_usd: 200, p25_usd: 180, p75_usd: 240, p10_usd: 150, p90_usd: 300, mean_usd: 210, last_sale_at: "x" })

describe("the bands mirror the SQL helpers", () => {
  it("age at mint: ≤18 · 19–21 · 22–24 · 25–27 · 28+", () => {
    expect([16, 18, 19, 21, 22, 24, 25, 27, 28, 40].map(ageAtMintBand)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    for (const bad of [null, undefined, 19.5, NaN]) expect(ageAtMintBand(bad as number)).toBeNull()
  })
  it("current age: ≤22 · 23–25 · 26–28 · 29–31 · 32+", () => {
    expect([18, 22, 23, 25, 26, 28, 29, 31, 32, 39].map(currentAgeBand)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    expect(currentAgeBand(null)).toBeNull()
  })
})

describe("compValueForPlayer with an age at mint", () => {
  it("a fresh pull takes its rating × age bucket — range AND mean — when the bucket is deep enough", () => {
    expect(compValueForPlayer(comps([ageRow(COMP_MIN_SALES)]), 81, "DEF", true, 19)).toMatchObject({ basis: "rating_and_age", fresh: true, p25_usd: 180, p75_usd: 240, mean_usd: 210, sales: COMP_MIN_SALES })
  })
  it("a thin bucket, another band, no age, or no age ladder → rating × position, as before", () => {
    const old = { basis: "rating_and_position", fresh: true, p25_usd: 70, mean_usd: 88 }
    expect(compValueForPlayer(comps([ageRow(COMP_MIN_SALES - 1)]), 81, "DEF", true, 19)).toMatchObject(old)
    expect(compValueForPlayer(comps([ageRow(50)]), 81, "DEF", true, 30)).toMatchObject(old)
    expect(compValueForPlayer(comps([ageRow(50)]), 81, "DEF", true, null)).toMatchObject(old)
    expect(compValueForPlayer(comps(undefined), 81, "DEF", true, 19)).toMatchObject(old)
    expect(compValueForPlayer(comps([ageRow(50)]), 81, "DEF", true)).toMatchObject(old)
  })
  it("a Player that is NOT a fresh pull never reads the fresh age ladder", () => {
    expect(compValueForPlayer(comps([ageRow(50)]), 81, "DEF", false, 19)).toMatchObject({ basis: "rating_and_position", fresh: false, p25_usd: 25, mean_usd: 28 })
  })
})

describe("ageAdjusted — downward only", () => {
  const v: CompValue = { median_usd: 30, p25_usd: 25, p75_usd: 35, p10_usd: 20, p90_usd: 40, mean_usd: 28, sales: 12, basis: "rating_and_position", fresh: false }
  const mult = [{ age_band: 1, sales: 22, multiplier: 2.955 }, { age_band: 4, sales: 149, multiplier: 0.72 }, { age_band: 5, sales: 263, multiplier: 0.333 }]

  it("lowers the range for an older Player and records the multiplier; the squad mean is untouched", () => {
    expect(ageAdjusted(v, 34, mult)).toEqual({ ...v, median_usd: 9.99, p25_usd: 8.33, p75_usd: 11.66, p10_usd: 6.66, p90_usd: 13.32, ageMultiplier: 0.333 })
    expect(ageAdjusted(v, 30, mult)).toMatchObject({ p25_usd: 18, mean_usd: 28, ageMultiplier: 0.72 })
  })
  it("never raises a range: a multiplier above 1 is not applied", () => {
    expect(ageAdjusted(v, 20, mult)).toBe(v)
    expect(ageAdjusted(v, 20, [{ age_band: 1, sales: 500, multiplier: 1 }])).toBe(v)
  })
  it("no adjustment on too few sales, a null multiplier, an unknown age, no band row, no multipliers, or a fresh pull", () => {
    expect(ageAdjusted(v, 34, [{ age_band: 5, sales: AGE_MULTIPLIER_MIN_SALES - 1, multiplier: 0.3 }])).toBe(v)
    expect(ageAdjusted(v, 34, [{ age_band: 5, sales: 99, multiplier: null }])).toBe(v)
    expect(ageAdjusted(v, 34, [{ age_band: 5, sales: 99, multiplier: 0 }])).toBe(v)
    expect(ageAdjusted(v, null, mult)).toBe(v)
    expect(ageAdjusted(v, 27, mult)).toBe(v)
    expect(ageAdjusted(v, 34, null)).toBe(v)
    const fresh = { ...v, fresh: true }
    expect(ageAdjusted(fresh, 34, mult)).toBe(fresh)
    expect(ageAdjusted(null, 34, mult)).toBeNull()
  })
})
