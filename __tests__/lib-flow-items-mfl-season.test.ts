import { describe, expect, it } from "vitest"
import { MFL_SEASON, MFL_SEASON_TURNS, ageNow, knownTurnTimes, lastSeasonTurn, mflSeasonNow, seasonDateLabel } from "@/lib/flow-items/mfl-season"
import { MFL_WINDOW_OPENED, windowPace } from "@/components/item-collection/MflNav"
import type { MflDailyRow } from "@/lib/flow-items/read"

// 2026-12-24: every MFL Player ages a year at a season turn. RPC's detector could not see the Season 19
// turn (the age log began three days after it), so ages read before it stood a year too young.

const at = (iso: string) => Date.parse(iso)

describe("recorded turns", () => {
  it("each is bounded by a read before and a read after, in order", () => {
    for (const t of MFL_SEASON_TURNS) expect(at(t.after)).toBeLessThan(at(t.before))
    expect([...MFL_SEASON_TURNS].map((t) => at(t.before))).toEqual([...MFL_SEASON_TURNS].map((t) => at(t.before)).sort((a, b) => a - b))
  })
  it("a detected turn counts only when it is a later one: the same turn seen late is not a second year", () => {
    expect(knownTurnTimes(null)).toHaveLength(1)
    expect(knownTurnTimes("2026-12-12T06:18:53Z")).toHaveLength(1)
    expect(knownTurnTimes("garbage")).toHaveLength(1)
    expect(knownTurnTimes("2027-01-20T08:00:00Z")).toHaveLength(2)
    expect(lastSeasonTurn("2027-01-20T08:00:00Z")).toBe("2027-01-20T08:00:00.000Z")
    expect(lastSeasonTurn(null)).toBe("2026-12-08T23:47:59.000Z")
  })
})

describe("ageNow", () => {
  const today = at("2026-12-24T18:00:00Z")
  it("read before the turn → a year older; read after → as read", () => {
    expect(ageNow(27, "2026-12-08T06:08:00Z", null, today)).toMatchObject({ age: 28, readAge: 27, turnsSince: 1 })
    expect(ageNow(27, "2026-12-08T23:48:10Z", null, today)).toMatchObject({ age: 27, turnsSince: 0, turnAt: null })
  })
  it("two turns since the read → two years", () => {
    expect(ageNow(27, "2026-12-01T00:00:00Z", "2027-01-19T20:00:00Z", at("2027-01-25T00:00:00Z"))).toMatchObject({ age: 29, turnsSince: 2 })
  })
  it("MFL's next season has started and RPC has not seen the turn: no age is claimed for an earlier read", () => {
    const later = at("2027-01-22T20:00:00Z")
    expect(ageNow(27, "2027-01-10T00:00:00Z", null, later).age).toBeNull()
    // A read after the new season began is that season's age.
    expect(ageNow(27, "2027-01-21T20:00:00Z", null, later).age).toBe(27)
    // Once the detector has it, the age is stated again.
    expect(ageNow(27, "2027-01-10T00:00:00Z", "2027-01-19T20:00:00Z", later).age).toBe(28)
  })
})

describe("the season calendar", () => {
  it("dates are real days, in order, and the next one is marked", () => {
    const dates = MFL_SEASON.dates.map((d) => d.date)
    expect([...dates].sort()).toEqual(dates)
    const s = mflSeasonNow(at("2026-12-24T18:00:00Z"))!
    expect(s.dates.filter((d) => d.state === "next").map((d) => d.label)).toEqual(["Transfer window reopens"])
    expect(seasonDateLabel("2026-12-30")).toBe("Dec 30")
  })
  it("goes by the Pacific date, and says nothing once the next season has started", () => {
    // 2026-12-30 06:00Z is still Dec 29 in Pacific time.
    expect(mflSeasonNow(at("2026-12-30T06:00:00Z"))!.dates.find((d) => d.state === "next")!.id).toBe("window-opens")
    expect(mflSeasonNow(at("2026-12-30T18:00:00Z"))!.dates.find((d) => d.state === "next")!.id).toBe("playoffs")
    expect(mflSeasonNow(at("2027-01-19T18:00:00Z"))).toBeNull()
  })
})

describe("windowPace", () => {
  const season = mflSeasonNow(at("2026-12-24T18:00:00Z"))!
  const rows = (from: string, n: number, sales: (day: string) => number): MflDailyRow[] =>
    Array.from({ length: n }, (_, i) => {
      const day = new Date(at(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10)
      return { day, player_usd: 0, club_usd: 0, pack_resale_usd: 0, pack_primary_usd: 0, sales: sales(day), buyers: 0, openings: 0, openers: 0 }
    })
  it("averages whole days on each side; the opening day, the closing day and today are part days and are left out", () => {
    const p = windowPace(rows("2026-11-25", 30, (d) => (d === "2026-12-24" || d === "2026-12-08" || d === "2026-12-18" ? 99_999 : d < "2026-12-18" ? 600 : 60)), season, MFL_WINDOW_OPENED)
    expect(p).toEqual({ open: 600, openFrom: "2026-12-09", openTo: "2026-12-17", closed: 60, closedFrom: "2026-12-19", closedTo: "2026-12-23" })
  })
  it("says nothing when the window's start is outside the days read, or too few closed days have passed", () => {
    expect(windowPace(rows("2026-12-10", 15, () => 5), season, MFL_WINDOW_OPENED)).toBeNull()
    expect(windowPace(rows("2026-11-22", 30, () => 5), season, MFL_WINDOW_OPENED)).toBeNull()
    expect(windowPace([], season, MFL_WINDOW_OPENED)).toBeNull()
  })
})
