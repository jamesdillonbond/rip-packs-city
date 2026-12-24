import { describe, it, expect } from "vitest"
import { wholePctOff, fmtDiscount, pctOffForAsk, storedPctOffForAsk } from "@/lib/market-format"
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

// 2026-12-20: at 500 px every page with the global header read "CREATE FREE ACC" — the full row
// (handle, 16 px gaps, Sign in + pill) needs ~580 px. The compact row holds to 640 px and the
// "Sign in" text yields up to 480 px (a 412 px Android needed ~426 px with both controls).
describe("the signed-out header fits a phone", () => {
  it("the compact header row and the Sign-in yield point cover the widths that clipped", async () => {
    const fs = await import("node:fs")
    const header = fs.readFileSync("components/GlobalSiteHeader.tsx", "utf8")
    const cta = fs.readFileSync("components/auth/AccountCta.tsx", "utf8")
    expect(header).toMatch(/@media \(max-width: 640px\) \{\s*\.rpc-gsh-row \{ gap: 8px !important; padding: 0 12px !important; \}/)
    expect(cta).toContain("@media (max-width: 480px){ .rpc-account-cta-signin{ display:none; } }")
  })
})

// 2026-12-23: Panini's deal views round the discount in SQL, so a $1 ask on a $280 FMV
// arrived as 100 and three surfaces printed "100% under FMV" on a listing with a price.
describe("a listing with a price is never shown as 100% off", () => {
  it("an already-rounded 100 with a positive ask reads 99", () => {
    expect(pctOffForAsk(100, 1)).toBe(99)
    expect(pctOffForAsk(99.6, 1)).toBe(99)
    expect(storedPctOffForAsk(100, 1)).toBe(99)
    expect(storedPctOffForAsk(99.6, 0.5)).toBe(99)
  })

  it("anything under that is untouched, and the stored form keeps its decimals", () => {
    expect(pctOffForAsk(42.4, 3)).toBe(42)
    expect(pctOffForAsk(98.6, 3)).toBe(99)
    expect(storedPctOffForAsk(12.5, 3)).toBe(12.5)
    expect(storedPctOffForAsk(99.4, 3)).toBe(99.4)
  })

  it("no ask, or a zero ask, changes nothing: the cap is a claim about a PRICED listing", () => {
    for (const ask of [null, undefined, 0]) {
      expect(pctOffForAsk(100, ask)).toBe(100)
      expect(storedPctOffForAsk(100, ask)).toBe(100)
    }
  })
})
