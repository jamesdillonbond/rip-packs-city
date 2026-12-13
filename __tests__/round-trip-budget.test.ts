import { describe, it, expect } from "vitest"
import { roundTripBudgetMs } from "@/lib/pipeline/round-trip-budget"

// The budget a sync round trip may ask for given what is left of the caller's own invocation
// (wallet-backfill-multicollection, 2026-12-13). A round trip may overrun its budget by `slackMs`, so
// the budget plus slack must always fit in what is left.
const OPTS = { maxBudgetMs: 270_000, slackMs: 30_000, minBudgetMs: 60_000 }

describe("roundTripBudgetMs", () => {
  it("plenty of time left: the normal budget, never more", () => {
    expect(roundTripBudgetMs(740_000, OPTS)).toBe(270_000)
    expect(roundTripBudgetMs(300_000, OPTS)).toBe(270_000)
  })

  it("little time left: shrinks so budget + slack still fits", () => {
    expect(roundTripBudgetMs(200_000, OPTS)).toBe(170_000)
    expect(roundTripBudgetMs(90_000, OPTS)).toBe(60_000)
  })

  it("too little for a useful round trip: none (null), not a tiny or negative budget", () => {
    expect(roundTripBudgetMs(89_999, OPTS)).toBeNull()
    expect(roundTripBudgetMs(0, OPTS)).toBeNull()
    expect(roundTripBudgetMs(-5_000, OPTS)).toBeNull()
    expect(roundTripBudgetMs(Number.NaN, OPTS)).toBeNull()
  })

  it("whatever is left, a granted budget plus slack never exceeds it", () => {
    for (let left = 0; left <= 800_000; left += 7_919) {
      const b = roundTripBudgetMs(left, OPTS)
      if (b !== null) expect(b + OPTS.slackMs).toBeLessThanOrEqual(left)
    }
  })
})
