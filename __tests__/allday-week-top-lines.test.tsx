// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { readFileSync } from "node:fs"

// 2026-12-24: the NFL All Day overview's "last game week" strip, and the two sentences beside it that had gone false.
// Pins: only players who have Moments are ranked; a stale week (the offseason) shows nothing and reads no players; a
// failed read is an error, never an empty week; a missing ask is "None listed", never $0; the overview no longer says
// All Day packs are dropping.

const state: { dates: any; off: any; def: any; calls: string[] } = { dates: null, off: null, def: null, calls: [] }
function db() {
  return {
    from: (t: string) => {
      let first = ""
      const q: any = {
        select: () => q,
        eq: (c: string, v: string) => { state.calls.push(`eq:${c}:${v}`); return q },
        gt: (c: string, v: number) => { state.calls.push(`gt:${c}:${v}`); return q },
        order: (c: string) => { first ||= c; return q },
        limit: (n: number) => {
          state.calls.push(`limit:${first}:${n}`)
          return Promise.resolve(t.endsWith("_dates") ? state.dates : first === "fp_half_ppr" ? state.off : state.def)
        },
      }
      return q
    },
  }
}
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: db(), supabase: {} }))

import WeekTopLinesStrip, { WeekTopLinesView } from "@/components/allday/WeekTopLinesStrip"
import { fetchWeekTopLines, matchesWeekQuery, nflWeekName, weekGamesSoFar } from "@/lib/insights/nfl-weeks-board"
import { bigWeeksTeamHref } from "@/lib/allday/big-weeks-href"

const WEEK = { week_start: "2026-12-15", season: 2026, season_type: 2, first_game: "2026-12-17", last_game: "2026-12-21", players: 1046, games: 16, after_complete: true }
const raw = (o: Record<string, unknown> = {}) => ({
  week_start: "2026-12-15", espn_id: "e1", player_name: "Caleb Williams", allday_name: "Caleb Williams", team_abbr: "CHI", opp_abbr: "BUF",
  pass_yds: 310, pass_td: 3, fp_half_ppr: "32.04", def_big_plays: 0, editions: 19, floor_ask: "0.75", floor_external_id: "9", after_complete: true, ...o,
})
const WATT = raw({ espn_id: "d1", player_name: "T.J. Watt", allday_name: "T.J. Watt", team_abbr: "PIT", pass_yds: null, pass_td: null, fp_half_ppr: null, def_big_plays: 3, sacks: 3, tackles: 5, editions: 1, floor_ask: null })
const DEC24 = Date.UTC(2026, 11, 24)

beforeEach(() => {
  state.dates = { data: [WEEK], error: null }
  state.off = { data: [raw()], error: null }
  state.def = { data: [WATT], error: null }
  state.calls = []
  vi.useFakeTimers({ now: DEC24, toFake: ["Date"] })
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("fetchWeekTopLines", () => {
  it("ranks only players with Moments in the latest week, three a side", async () => {
    const r = await fetchWeekTopLines(db() as never, DEC24)
    expect(r.data?.offense.map((x) => x.player_name)).toEqual(["Caleb Williams"])
    expect(r.data?.defense.map((x) => x.player_name)).toEqual(["T.J. Watt"])
    expect(state.calls.filter((c) => c === "gt:editions:0")).toHaveLength(2)
    expect(state.calls).toEqual(expect.arrayContaining(["eq:week_start:2026-12-15", "limit:fp_half_ppr:3", "limit:def_big_plays:3"]))
  })
  it("the bye before the Super Bowl still shows the last round; the offseason shows nothing and reads no players", async () => {
    expect((await fetchWeekTopLines(db() as never, Date.UTC(2027, 0, 6))).data).not.toBeNull()
    state.calls = []
    expect(await fetchWeekTopLines(db() as never, Date.UTC(2027, 0, 8))).toEqual({ data: null, error: null })
    expect(state.calls).toEqual(["limit:week_start:60"])
  })
  it("any failed read is an error, never a week with nobody in it", async () => {
    state.def = { data: null, error: { message: "timeout" } }
    expect(await fetchWeekTopLines(db() as never, DEC24)).toEqual({ data: null, error: { message: "timeout" } })
    state.dates = { data: null, error: { message: "down" } }
    expect((await fetchWeekTopLines(db() as never, DEC24)).error).toEqual({ message: "down" })
  })
})

describe("a week still being played", () => {
  const W16 = { ...WEEK, week_start: "2026-12-22", first_game: "2026-12-24", last_game: "2026-12-24", games: 1, after_complete: false }
  it("says so far and how many games, from Thursday night until Tuesday morning", async () => {
    state.dates = { data: [W16, WEEK], error: null }
    vi.setSystemTime(Date.UTC(2026, 11, 25, 5))
    render(await WeekTopLinesStrip())
    const text = screen.getByTestId("allday-week-top-lines").textContent ?? ""
    expect(text).toContain("NFL Week 16: top lines so far")
    expect(text).toContain("Dec 24 · 1 game")
    expect(weekGamesSoFar(W16, Date.UTC(2026, 11, 29, 5))).toBe(1) // Monday 9 PM PT: the last game may still be on
    expect(weekGamesSoFar(W16, Date.UTC(2026, 11, 29, 13))).toBeNull()
  })
  it("a finished week, and the one-game Super Bowl, never say so far", async () => {
    render(await WeekTopLinesStrip())
    expect(screen.getByTestId("allday-week-top-lines").textContent).not.toContain("so far")
    const sb = { ...W16, week_start: "2027-02-09", season_type: 3, first_game: "2027-02-14", last_game: "2027-02-14" }
    expect(nflWeekName(sb)).toBe("Super Bowl")
    expect(weekGamesSoFar(sb, Date.UTC(2027, 1, 15, 5))).toBeNull()
  })
})

describe("the strip", () => {
  it("names the week, links each player and the board, and never prints a missing ask as $0", async () => {
    render(await WeekTopLinesStrip())
    const text = screen.getByTestId("allday-week-top-lines").textContent ?? ""
    expect(text).toContain("NFL Week 15: top lines")
    expect(text).toContain("310 pass yds, 3 TD")
    expect(text).toContain("From $0.75")
    expect(text).toContain("None listed")
    expect(text).toContain("1 Moment")
    expect(text).not.toContain("$0.00")
    expect(screen.getByText("Caleb Williams").getAttribute("href")).toBe("/nfl-all-day/player/caleb-williams")
    expect(screen.getByText(/Every player, and yours/).getAttribute("href")).toBe("/insights/allday-big-weeks")
  })
  it("renders nothing on a failed read or with no recent week", async () => {
    state.off = { data: null, error: { message: "x" } }
    const { container } = render(await WeekTopLinesStrip())
    expect(container.innerHTML).toBe("")
    expect(render(<WeekTopLinesView data={null} />).container.innerHTML).toBe("")
  })
})

describe("the team link", () => {
  it("opens the board on the team; WAS and WSH both find Washington", () => {
    expect(bigWeeksTeamHref("KC")).toBe("/insights/allday-big-weeks?player=KC")
    const w = { player_name: "Jayden Daniels", allday_name: "Jayden Daniels", team_abbr: "WSH" }
    expect([matchesWeekQuery(w, "WAS"), matchesWeekQuery(w, "wsh"), matchesWeekQuery(w, "KC")]).toEqual([true, true, false])
  })
  it("the team page offers it on All Day only, and only with an abbreviation", () => {
    const src = readFileSync("app/(collections)/[collection]/team/[slug]/page.tsx", "utf8")
    expect(src).toContain('collection === "nfl-all-day" && detail.abbreviation && !isExhibitionTeamSlug(slug)')
  })
})

describe("the All Day About copy", () => {
  it("says the catalogue is complete and no longer says packs are dropping", () => {
    const src = readFileSync("app/(collections)/[collection]/overview/CollectionOverviewClient.tsx", "utf8")
    const block = src.slice(src.indexOf('"nfl-all-day": ['), src.indexOf('"disney-pinnacle": ['))
    expect(block.length).toBeGreaterThan(400)
    expect(block).not.toMatch(/packs dropping|every drop|drop price/i)
    expect(block).toContain("stopped issuing NFL All Day Moments on ${ALLDAY_ISSUANCE_ENDED_LABEL}")
  })
})
