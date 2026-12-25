import { describe, it, expect } from "vitest"
import { parseWindow, isKnownWindow, windowRange, parseCollections, shortKeyForDbSlug, priorPeriodPredatesSalesFloor, SALES_SUMMARY_FLOOR_ISO } from "@/lib/analytics/window"
import { COLLECTIONS, toDbSlug } from "@/lib/collections"
import { shortSlug } from "@/lib/analytics/format"

// Shared time-window parser for the analytics loan + sales RPCs. Untrusted
// query params → validated windows; windowRange takes an injectable `now` so
// it's deterministic. Pin the aliases + the range math.

describe("isKnownWindow", () => {
  it("is true for no value and for every window and alias, false for anything else", () => {
    for (const ok of [null, undefined, "", "l7", "L30", "l90", "ytd", "y2026", "y2025", "all", "2026", "2025"]) {
      expect(isKnownWindow(ok), String(ok)).toBe(true)
    }
    for (const bad of ["l31", "30d", "garbage", "constructor", "__proto__", "toString", " l30"]) {
      expect(isKnownWindow(bad), bad).toBe(false)
    }
  })
})

describe("parseWindow", () => {
  it("accepts canonical + legacy aliases, defaults unknown to 'all'", () => {
    expect(parseWindow("l7")).toBe("l7")
    expect(parseWindow("L30")).toBe("l30") // case-insensitive
    expect(parseWindow("y2026")).toBe("y2026")
    expect(parseWindow("2026")).toBe("y2026") // legacy bare-year
    expect(parseWindow("2025")).toBe("y2025")
    expect(parseWindow(null)).toBe("all")
    expect(parseWindow("garbage")).toBe("all")
  })
  it("defaults a prototype-key query param to 'all', never a prototype member", () => {
    // A bare ALIASES[lower] read would return an Object.prototype function for
    // ?window=constructor / toString / etc. — surfacing a function as a LoanWindow.
    for (const key of ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__"]) {
      expect(parseWindow(key)).toBe("all")
    }
  })
})

describe("windowRange", () => {
  const now = new Date("2026-06-15T12:00:00.000Z")

  it("'all' → open-ended range", () => {
    expect(windowRange("all", now)).toEqual({ startISO: null, endISO: null })
  })

  it("fixed-year windows return calendar bounds", () => {
    expect(windowRange("y2025", now)).toEqual({
      startISO: "2025-01-01T00:00:00.000Z",
      endISO: "2026-01-01T00:00:00.000Z",
    })
    expect(windowRange("y2026", now)).toEqual({
      startISO: "2026-01-01T00:00:00.000Z",
      endISO: "2027-01-01T00:00:00.000Z",
    })
  })

  it("ytd runs from Jan 1 of now's UTC year to now", () => {
    expect(windowRange("ytd", now)).toEqual({
      startISO: "2026-01-01T00:00:00.000Z",
      endISO: "2026-06-15T12:00:00.000Z",
    })
  })

  it("lN windows go back N days from now", () => {
    expect(windowRange("l7", now)).toEqual({
      startISO: "2026-06-08T12:00:00.000Z",
      endISO: "2026-06-15T12:00:00.000Z",
    })
  })
})

describe("parseCollections", () => {
  it("splits, trims, lower-cases, and drops empties", () => {
    expect(parseCollections("Topshot, AllDay ,, golazos")).toEqual(["topshot", "allday", "golazos"])
  })
  it("returns null for empty / nullish", () => {
    expect(parseCollections(null)).toBeNull()
    expect(parseCollections("   ")).toBeNull()
    expect(parseCollections(", ,")).toBeNull()
  })
  // 2026-12-24: the analytics_* RPCs agree only on the short spelling (sales summary
  // maps the long one to NULL; the pack, FMV, sets and pulse functions compare a
  // short-key column), so a long key answered "no data" on most routes.
  it("hands every RPC the short key: a registry database slug is folded to it", () => {
    let folded = 0
    for (const c of COLLECTIONS) {
      const db = toDbSlug(c.id)
      if (!db) continue
      expect(parseCollections(db), c.id).toEqual([shortSlug(c.id)])
      expect(parseCollections(db.toUpperCase()), c.id).toEqual([shortSlug(c.id)])
      if (db !== shortSlug(c.id)) folded += 1
    }
    // The property is only exercised by a collection whose two spellings differ.
    expect(folded).toBeGreaterThanOrEqual(5)
    expect(parseCollections("nba_top_shot")).toEqual(["topshot"])
    expect(shortKeyForDbSlug("ufc_strike")).toBe("ufc")
  })
  it("asks for a collection once when both of its spellings are sent", () => {
    expect(parseCollections("topshot,nba_top_shot,allday")).toEqual(["topshot", "allday"])
    expect(parseCollections("allday,allday")).toEqual(["allday"])
  })
  it("leaves a key no collection has exactly as typed, for the route to refuse", () => {
    expect(parseCollections("topshoot,nba_top_shots")).toEqual(["topshoot", "nba_top_shots"])
    expect(shortKeyForDbSlug("topshot")).toBeNull()
    expect(shortKeyForDbSlug("constructor")).toBeNull()
  })
})

// 2026-12-24: analytics_sales_summary never reads `sales` before its floor, and
// it derives the comparison period itself (the equal-length window ending at the
// start). A comparison period that begins before the floor is one the function
// did not read.
describe("priorPeriodPredatesSalesFloor", () => {
  const now = new Date("2026-12-24T12:00:00.000Z")
  const of = (w: Parameters<typeof windowRange>[0]) => {
    const r = windowRange(w, now)
    return priorPeriodPredatesSalesFloor(r.startISO, r.endISO ?? now.toISOString())
  }

  it("is true for 2025: the earlier period is 2024, before the floor", () => {
    expect(of("y2025")).toBe(true)
  })

  it("is false for 2026: the earlier period is 2025, which starts exactly AT the floor", () => {
    const r = windowRange("y2026", now)
    // the boundary itself: 2026 is 365 days, so the earlier period starts 2025-01-01
    expect(new Date(Date.parse(r.startISO!) - (Date.parse(r.endISO!) - Date.parse(r.startISO!))).toISOString()).toBe(SALES_SUMMARY_FLOOR_ISO)
    expect(of("y2026")).toBe(false)
  })

  it("is false for the rolling windows and year-to-date at today's date", () => {
    for (const w of ["l7", "l30", "l90", "ytd"] as const) expect(of(w), w).toBe(false)
  })

  it("is false when there is no comparison period at all (an open or empty range)", () => {
    expect(priorPeriodPredatesSalesFloor(null, now.toISOString())).toBe(false)
    expect(priorPeriodPredatesSalesFloor("2026-01-01T00:00:00.000Z", null)).toBe(false)
    expect(priorPeriodPredatesSalesFloor("2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(false)
    expect(priorPeriodPredatesSalesFloor("not a date", "2026-01-01T00:00:00.000Z")).toBe(false)
  })

  it("is true one millisecond past the boundary", () => {
    expect(priorPeriodPredatesSalesFloor("2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.001Z")).toBe(true)
  })
})
