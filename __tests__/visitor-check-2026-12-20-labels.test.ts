import { describe, it, expect } from "vitest"
import { wholePctOff, fmtDiscount } from "@/lib/market-format"
import { scarcityVsVariant } from "@/lib/pinnacle/catalog-format"

// 2026-12-20 visitor check of the public pages.
describe("a discount short of 100% never reads as free", () => {
  it("a $1 ask on a $200 FMV (99.5% off) reads 99, not 100", () => {
    expect(wholePctOff(99.5)).toBe(99)
    expect(wholePctOff(99.9)).toBe(99)
    expect(fmtDiscount(99.5).text).toBe("-99%")
  })
  it("ordinary discounts round as before, and a true 100% stays 100", () => {
    expect(wholePctOff(42.4)).toBe(42)
    expect(wholePctOff(98.6)).toBe(99)
    expect(wholePctOff(100)).toBe(100)
    expect(fmtDiscount(30).text).toBe("-30%")
  })
})

describe("pin scarcity vs its variant", () => {
  it("a pin minted at the variant average reads Even, never '0% rarer'", () => {
    expect(scarcityVsVariant(0, 10, 10)).toEqual({ value: "Even", sub: "same as variant avg" })
    expect(scarcityVsVariant(-0.3, 10, 10).value).toBe("Even")
  })
  it("rarer is a percent; more common is a multiple of the average", () => {
    expect(scarcityVsVariant(40, 6, 10)).toEqual({ value: "40%", sub: "rarer than variant avg" })
    expect(scarcityVsVariant(-559.2, 66, 10)).toEqual({ value: "6.6×", sub: "more common than variant avg" })
    expect(scarcityVsVariant(-100, null, null).value).toBe("2.0×")
  })
  it("no read is a dash, not a number", () => {
    expect(scarcityVsVariant(null, 10, 10)).toEqual({ value: "—", sub: null })
    expect(scarcityVsVariant(NaN, 10, 10).value).toBe("—")
  })
})
