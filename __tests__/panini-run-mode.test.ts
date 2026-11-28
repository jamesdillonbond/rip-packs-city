import { describe, it, expect } from "vitest"
import { paniniRunMode, ptHour } from "@/lib/chains/panini/run-mode"

// 2026-11-28: the residential task runs every 2 h; FULL runs (grids + packs + cards) only at 2 AM, 10 AM and
// 6 PM PT, every other even hour is a WALK-only run, and a late catch-up start at an odd hour is FULL.
// (2026-10-03 to 11-28 the 4-hourly slots 2/6/10 AM-PM PT were FULL.)

const at = (iso: string) => paniniRunMode(new Date(iso), undefined)

describe("panini run mode", () => {
  it("reads the PT hour across daylight and standard time", () => {
    expect(ptHour(new Date("2026-10-04T07:00:00Z"))).toBe(0) // PDT, UTC-7
    expect(ptHour(new Date("2026-12-01T08:00:00Z"))).toBe(0) // PST, UTC-8
    expect(ptHour(new Date("2026-10-03T21:01:47Z"))).toBe(14) // the 2:00 PM PT run's GET
  })

  it("FULL at exactly 2 AM, 10 AM and 6 PM PT; every other even hour is WALK", () => {
    // every even PT hour of one PST day (2026-12-01, UTC-8)
    const expected: Record<number, "full" | "walk"> = {
      0: "walk", 2: "full", 4: "walk", 6: "walk", 8: "walk", 10: "full",
      12: "walk", 14: "walk", 16: "walk", 18: "full", 20: "walk", 22: "walk",
    }
    for (const [h, mode] of Object.entries(expected)) {
      const d = new Date(Date.UTC(2026, 11, 1, Number(h) + 8, 0, 10))
      expect(ptHour(d)).toBe(Number(h))
      expect(paniniRunMode(d, undefined), `${h}:00 PT`).toBe(mode)
    }
    const fulls = Object.values(expected).filter((m) => m === "full").length
    expect(fulls).toBe(3)
  })

  it("holds across daylight time too", () => {
    expect(at("2026-10-04T09:00:10Z")).toBe("full") // 2 AM PDT
    expect(at("2026-10-04T17:00:10Z")).toBe("full") // 10 AM PDT
    expect(at("2026-10-05T01:00:10Z")).toBe("full") // 6 PM PDT
    expect(at("2026-10-04T13:00:10Z")).toBe("walk") // 6 AM PDT — FULL before 11-28
    expect(at("2026-10-04T21:00:10Z")).toBe("walk") // 2 PM PDT — FULL before 11-28
    expect(at("2026-10-05T05:00:10Z")).toBe("walk") // 10 PM PDT — FULL before 11-28
  })

  it("a late catch-up start at an odd hour is FULL (discovery is never silently skipped twice)", () => {
    expect(at("2026-10-04T08:30:00Z")).toBe("full") // 1:30 AM PT
    for (let h = 1; h < 24; h += 2) {
      expect(paniniRunMode(new Date(Date.UTC(2026, 11, 1, h + 8, 15)), undefined), `${h}:15 PT`).toBe("full")
    }
  })

  it("PANINI_RUN_MODE pins it; anything else is the clock", () => {
    expect(paniniRunMode(new Date("2026-10-04T09:00:00Z"), "walk")).toBe("walk")
    expect(paniniRunMode(new Date("2026-10-04T07:00:00Z"), "full")).toBe("full")
    expect(paniniRunMode(new Date("2026-10-04T07:00:00Z"), "auto")).toBe("walk")
  })
})
