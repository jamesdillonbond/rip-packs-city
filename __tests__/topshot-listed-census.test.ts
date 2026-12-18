import { describe, it, expect } from "vitest"
import {
  classifyTopshotCensus,
  parseTopshotCensus,
  topshotCensusCoverage,
  topshotCensusWindow,
  TOPSHOT_CENSUS_MIN_COVERAGE,
  type TopshotListedCensus,
} from "@/lib/analytics/topshot-listed-census"

// lib/analytics/topshot-listed-census.ts — when Top Shot's summed listed counts may be called a
// market total. The defect this exists to prevent is #149's: a partial read published as a census.

const block = (over: Partial<TopshotListedCensus> = {}): TopshotListedCensus => ({
  editions_known: 15_554,
  editions_read: 15_554,
  editions_listed: 14_900,
  copies_listed: 1_050_000,
  oldest_seen_at: "2026-12-18T20:00:00Z",
  newest_seen_at: "2026-12-18T21:59:00Z",
  age_hours: 1.98,
  ...over,
})

describe("parseTopshotCensus", () => {
  it("passes the full numeric shape through", () => {
    expect(parseTopshotCensus(block())).toEqual(block())
  })

  it("null, undefined, an array, a string and a number are all unknown", () => {
    for (const raw of [null, undefined, [], [block()], "x", 5, true]) expect(parseTopshotCensus(raw)).toBeNull()
  })

  it("a block missing a count, or carrying a non-numeric / negative / NaN count, is unknown — never defaulted to 0", () => {
    for (const key of ["editions_known", "editions_read", "editions_listed", "copies_listed"] as const) {
      const missing: Record<string, unknown> = { ...block() }
      delete missing[key]
      expect(parseTopshotCensus(missing)).toBeNull()
      expect(parseTopshotCensus({ ...block(), [key]: "12" })).toBeNull()
      expect(parseTopshotCensus({ ...block(), [key]: -1 })).toBeNull()
      expect(parseTopshotCensus({ ...block(), [key]: Number.NaN })).toBeNull()
      expect(parseTopshotCensus({ ...block(), [key]: null })).toBeNull()
    }
  })

  it("an { error } body is unknown", () => {
    expect(parseTopshotCensus({ error: "listings_summary_failed" })).toBeNull()
  })

  it("keeps a null age and null stamps as null (nothing read yet)", () => {
    const p = parseTopshotCensus({ editions_known: 10, editions_read: 0, editions_listed: 0, copies_listed: 0, oldest_seen_at: null, newest_seen_at: null, age_hours: null })
    expect(p).not.toBeNull()
    expect(p?.age_hours).toBeNull()
    expect(p?.oldest_seen_at).toBeNull()
  })
})

describe("classifyTopshotCensus", () => {
  it("unknown for a missing block — a failed read is not a market with nothing listed", () => {
    expect(classifyTopshotCensus(null)).toBe("unknown")
    expect(classifyTopshotCensus(undefined)).toBe("unknown")
  })

  it("unknown when no editions are known at all (0 of 0 is not full coverage)", () => {
    expect(classifyTopshotCensus(block({ editions_known: 0, editions_read: 0, editions_listed: 0, copies_listed: 0 }))).toBe("unknown")
  })

  it("whole when every known edition carries a fresh count", () => {
    expect(classifyTopshotCensus(block())).toBe("whole")
  })

  it("PARTIAL partway through a walk — the 1:59 PM production reading (5,108 of 15,554) is not a total", () => {
    expect(classifyTopshotCensus(block({ editions_read: 5_108, editions_listed: 4_984, copies_listed: 359_719, age_hours: 0.68 }))).toBe("partial")
  })

  it("partial when nothing has been read yet, not unknown and not whole", () => {
    expect(classifyTopshotCensus(block({ editions_read: 0, editions_listed: 0, copies_listed: 0, age_hours: null }))).toBe("partial")
  })

  it("the boundary is the stated coverage share, inclusive", () => {
    const known = 10_000
    const at = known * TOPSHOT_CENSUS_MIN_COVERAGE
    expect(classifyTopshotCensus(block({ editions_known: known, editions_read: at }))).toBe("whole")
    expect(classifyTopshotCensus(block({ editions_known: known, editions_read: at - 1 }))).toBe("partial")
    expect(TOPSHOT_CENSUS_MIN_COVERAGE).toBeGreaterThanOrEqual(0.95)
    expect(TOPSHOT_CENSUS_MIN_COVERAGE).toBeLessThanOrEqual(1)
  })

  it("a zero total over a whole read is WHOLE — a genuinely empty market is a fact, a half-read one is not", () => {
    expect(classifyTopshotCensus(block({ editions_listed: 0, copies_listed: 0 }))).toBe("whole")
  })
})

describe("copy helpers", () => {
  it("coverage reads 'read of known'", () => {
    expect(topshotCensusCoverage(block({ editions_read: 5_108 }))).toBe("5,108 of 15,554")
  })

  it("the window comes from the block's own age, rounded UP, never below an hour", () => {
    expect(topshotCensusWindow(block({ age_hours: 0.2 }))).toBe("in the last hour")
    expect(topshotCensusWindow(block({ age_hours: 1 }))).toBe("in the last hour")
    expect(topshotCensusWindow(block({ age_hours: 1.01 }))).toBe("in the last 2 hours")
    expect(topshotCensusWindow(block({ age_hours: 5.9 }))).toBe("in the last 6 hours")
  })

  it("with no age it claims no window", () => {
    expect(topshotCensusWindow(block({ age_hours: null }))).toBe("recently")
  })
})
