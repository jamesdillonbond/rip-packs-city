import { describe, it, expect, vi, afterEach } from "vitest"
import { nameOrDash, fmtPrice, fmtAge, minutesSince, freshnessFromAge } from "@/lib/collection-overview-format"

describe("collection-overview-format — nameOrDash / fmtPrice", () => {
  it("nameOrDash returns the first non-blank candidate, else em-dash", () => {
    expect(nameOrDash(null, "  ", "Curry", "LeBron")).toBe("Curry")
    expect(nameOrDash(null, undefined, "   ")).toBe("—")
  })
  it("fmtPrice rounds and groups", () => {
    expect(fmtPrice(1234.6)).toBe("$1,235")
  })
  // 2026-09-28: a real $0.36 Candy sale rendered as "$0" on the overview.
  it("fmtPrice never prints a paid sale as $0 — cents under $100", () => {
    expect(fmtPrice(0.36)).toBe("$0.36")
    expect(fmtPrice(2.46)).toBe("$2.46")
    expect(fmtPrice(24.68)).toBe("$24.68")
    expect(fmtPrice(99.994)).toBe("$99.99")
    expect(fmtPrice(100)).toBe("$100")
    expect(fmtPrice(0.36)).not.toBe("$0")
    expect(fmtPrice(-0.36)).toBe("-$0.36")
  })
})

describe("collection-overview-format — fmtAge / minutesSince", () => {
  afterEach(() => vi.useRealTimers())
  it("fmtAge buckets by minutes, em-dash for null", () => {
    expect(fmtAge(null)).toBe("—")
    expect(fmtAge(0.5)).toBe("just now")
    expect(fmtAge(45)).toBe("45 min ago")
    expect(fmtAge(90)).toBe("1h ago")
    expect(fmtAge(60 * 26)).toBe("1d ago")
  })
  it("minutesSince returns non-negative minutes, null for empty/unparseable", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-01T01:00:00Z"))
    expect(minutesSince(null)).toBeNull()
    expect(minutesSince("nope")).toBeNull()
    expect(minutesSince("2026-06-01T00:30:00Z")).toBeCloseTo(30, 5)
    // Future timestamp clamps to 0, never negative.
    expect(minutesSince("2026-06-01T02:00:00Z")).toBe(0)
  })
})

describe("collection-overview-format — freshnessFromAge", () => {
  it("labels a sale-driven cadence by its cadence, never as a market claim", () => {
    expect(freshnessFromAge(600, false, false, "sale-driven").label).toBe("PER SALE")
    expect(freshnessFromAge(600, false, false, "sale-driven").label).not.toMatch(/ON SALE|LIVE/)
    expect(freshnessFromAge(null, false, false, "sale-driven").label).toBe("UNKNOWN")
  })
  it("loading short-circuits before everything", () => {
    expect(freshnessFromAge(5, true).label).toBe("Loading…")
    expect(freshnessFromAge(5, true).loading).toBe(true)
  })
  it("frozen market renders the neutral ARCHIVED pill, not OUTDATED", () => {
    // 10,000 minutes stale would be OUTDATED, but a frozen market is archival.
    expect(freshnessFromAge(10_000, false, true).label).toBe("ARCHIVED")
  })
  it("unknown age → UNKNOWN", () => {
    expect(freshnessFromAge(null, false).label).toBe("UNKNOWN")
  })
  it("buckets LIVE (<30m) / DELAYED (<60m) / OUTDATED (>=60m)", () => {
    expect(freshnessFromAge(10, false).label).toBe("LIVE")
    expect(freshnessFromAge(45, false).label).toBe("DELAYED")
    expect(freshnessFromAge(120, false).label).toBe("OUTDATED")
  })

  it("⛔ a THREE-HOURLY lane (Pinnacle) is on schedule within 4 h — never OUTDATED between runs", () => {
    expect(freshnessFromAge(10, false, false, "three-hourly").label).toBe("3-HOURLY")
    expect(freshnessFromAge(179, false, false, "three-hourly").label).toBe("3-HOURLY")
    expect(freshnessFromAge(3.9 * 60, false, false, "three-hourly").label).toBe("3-HOURLY")
    // One missed run (past 3 h + margin) is red — the old 12-hourly reading allowed 14 h, which hid
    // four missed runs in a row.
    expect(freshnessFromAge(4.1 * 60, false, false, "three-hourly").label).toBe("OUTDATED")
    expect(freshnessFromAge(13 * 60, false, false, "three-hourly").label).toBe("OUTDATED")
    expect(freshnessFromAge(null, false, false, "three-hourly").label).toBe("UNKNOWN")
  })

  it("on-change prices are not a fault for a quiet day, and are one past it", () => {
    expect(freshnessFromAge(12 * 60, false, false, "on-change").label).toBe("ON CHANGE")
    expect(freshnessFromAge(12 * 60, false, false, "on-change").color).not.toContain("red")
    expect(freshnessFromAge(24 * 60, false, false, "on-change").label).toBe("OUTDATED")
    expect(freshnessFromAge(24 * 60, false, false, "on-change").color).toContain("red")
    expect(freshnessFromAge(null, false, false, "on-change").label).toBe("UNKNOWN")
  })
})
