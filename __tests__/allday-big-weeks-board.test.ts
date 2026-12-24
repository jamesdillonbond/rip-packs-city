import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-24: /insights/allday-big-weeks — every NFL player's line beside his NFL All Day market. Pins: a player with no
// Moment has NULL sale counts (never a measured 0) and no player link; a missing ask is null (never $0); demand lift is
// null with no baseline; the week read pages past PostgREST's 1,000-row clamp and a failed page fails the week; a week
// ASKED FOR but not held is not_held with no rows; week names follow the Labor Day calendar and are never guessed.

const state: { dates: any; pages: any[]; calls: string[] } = { dates: null, pages: [], calls: [] }
function db() {
  return {
    from: (t: string) => {
      const q: any = {
        select: () => q,
        eq: (c: string, v: string) => { state.calls.push(`eq:${c}:${v}`); return q },
        order: (c: string) => { state.calls.push(`order:${t}:${c}`); return q },
        limit: () => Promise.resolve(state.dates),
        range: (a: number, b: number) => { state.calls.push(`range:${a}-${b}`); return Promise.resolve(state.pages.shift() ?? { data: [], error: null }) },
      }
      return q
    },
  }
}
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: db(), supabase: {} }))

import { GET } from "@/app/api/public/insights/allday-big-weeks/route"
import {
  fetchBigWeeks,
  matchesWeekQuery,
  parseWeekRoster,
  rosterWeek,
  nflWeekName,
  normalizeWeekRow,
  parseWeekSort,
  sortWeek,
  weekDemandLift,
  weekLine,
  weekMarketTotals,
  weekPlayerHref,
  weekSpan,
  weekStartOf,
  type WeekRow,
} from "@/lib/insights/nfl-weeks-board"

const raw = (o: Record<string, unknown> = {}) => ({
  week_start: "2026-12-15", espn_id: "e1", game_date: "2026-12-20", kickoff_at: "2026-12-20T18:00:00Z",
  player_name: "Michael Pittman", allday_name: "Michael Pittman Jr.", position: "WR", team_abbr: "IND", opp_abbr: "TEN", is_home: true,
  receptions: 6, rec_yds: 101, rec_td: 1, fp_half_ppr: "19.1", def_big_plays: 0, tackles: null,
  editions: 14, listed_editions: 12, floor_ask: "0.25", floor_external_id: "812", market_at: "2026-12-24T15:53:00Z",
  sales_before_7d: 14, sales_after_48h: 6, after_complete: true, ...o,
})
const row = (o: Record<string, unknown> = {}) => normalizeWeekRow(raw(o)) as WeekRow
const DATES = [
  { week_start: "2026-12-15", season: 2026, season_type: 2, first_game: "2026-12-17", last_game: "2026-12-21", players: 1046, games: 16, after_complete: true },
  { week_start: "2026-12-08", season: 2026, season_type: 2, first_game: "2026-12-10", last_game: "2026-12-14", players: 980, games: 15, after_complete: true },
]
const base = "https://t/api/public/insights/allday-big-weeks"
const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any

beforeEach(() => {
  state.dates = { data: DATES, error: null }
  state.pages = [{ data: [raw(), raw({ espn_id: "e2", player_name: "Fernando Mendoza", allday_name: null, team_abbr: "LV", opp_abbr: "DEN", editions: 0, floor_ask: null, sales_before_7d: null, sales_after_48h: null, pass_yds: 300, pass_td: 2, receptions: null, rec_yds: null, rec_td: null, fp_half_ppr: "27.96" })], error: null }]
  state.calls = []
})

describe("rows", () => {
  it("a player with no Moment has null sale counts and no link, even if the counts arrive as 0", () => {
    const r = row({ editions: 0, sales_before_7d: 0, sales_after_48h: 0 })
    expect([r.sales_before_7d, r.sales_after_48h, r.allday_name, weekPlayerHref(r)]).toEqual([null, null, null, null])
  })
  it("links the player by the name All Day uses, not the league's spelling", () => {
    expect(weekPlayerHref(row())).toBe("/nfl-all-day/player/michael-pittman-jr-")
  })
  it("a zero or missing ask is null and drops its edition link", () => {
    expect(row({ floor_ask: 0 })).toMatchObject({ floor_ask: null, floor_external_id: null })
    expect(row({ floor_ask: null })).toMatchObject({ floor_ask: null, floor_external_id: null })
  })
  it("a row with no week, id or name is dropped", () => {
    for (const k of ["week_start", "espn_id", "player_name"]) expect(normalizeWeekRow(raw({ [k]: null }))).toBeNull()
  })
  it("the line prints only what he recorded", () => {
    expect(weekLine(row())).toBe("6 rec, 101 yds, 1 TD")
    expect(weekLine(row({ receptions: null, pass_yds: 340, pass_td: 4, pass_int: 0, rush_yds: 21 }))).toBe("340 pass yds, 4 TD · 21 rush yds")
    expect(weekLine(row({ receptions: null, sacks: 2.5, def_int: 1, def_td: 1, tackles: 1, pass_def: 2 }))).toBe("2.5 sacks · 1 INT · 1 defensive TD · 1 tackle")
    expect(weekLine(row({ receptions: null, pass_def: 1 }))).toBe("1 pass defended")
    expect(weekLine(row({ receptions: null, pass_def: 3 }))).toBe("3 passes defended")
    expect(weekLine(row({ receptions: 0, rec_yds: 0, rec_td: 0 }))).toBe("")
  })
})

describe("reaction and order", () => {
  it("lift is 48 h after ÷ two average days before; null on a thin baseline or no Moment", () => {
    expect(weekDemandLift({ sales_before_7d: 14, sales_after_48h: 6 })).toBe(1.5)
    expect(weekDemandLift({ sales_before_7d: 0, sales_after_48h: 9 })).toBeNull()
    // one sale to two is not "7×" (live, 12-24): under 5 sales before there is no multiple
    expect(weekDemandLift({ sales_before_7d: 1, sales_after_48h: 2 })).toBeNull()
    expect(weekDemandLift({ sales_before_7d: 4, sales_after_48h: 9 })).toBeNull()
    expect(weekDemandLift({ sales_before_7d: 5, sales_after_48h: 5 })).toBe(3.5)
    expect(weekDemandLift({ sales_before_7d: null, sales_after_48h: null })).toBeNull()
  })
  it("the week's totals ignore players without Moments and say when a window is open", () => {
    expect(weekMarketTotals([row(), row({ espn_id: "e2", editions: 0 })])).toEqual({ before7d: 14, after48h: 6, lift: 1.5, open: false })
    expect(weekMarketTotals([row({ after_complete: false })]).open).toBe(true)
    expect(weekMarketTotals([]).lift).toBeNull()
  })
  it("defense ranks big plays then tackles; a quarterback with no tackle goes last, not first", () => {
    const d = [
      row({ espn_id: "qb", fp_half_ppr: 30, tackles: null, def_big_plays: 0 }),
      row({ espn_id: "a", def_big_plays: 2, tackles: 3 }),
      row({ espn_id: "b", def_big_plays: 2, tackles: 8 }),
      row({ espn_id: "c", def_big_plays: 0, tackles: 12 }),
    ]
    expect(sortWeek(d, "defense").map((r) => r.espn_id)).toEqual(["b", "a", "c", "qb"])
  })
  it("lift ties break on copies sold; no baseline goes last; floor is cheapest first", () => {
    const l = [
      row({ espn_id: "small", sales_before_7d: 7, sales_after_48h: 4 }),
      row({ espn_id: "new", sales_before_7d: 0, sales_after_48h: 9 }),
      row({ espn_id: "big", sales_before_7d: 70, sales_after_48h: 40 }),
    ]
    expect(sortWeek(l, "lift").map((r) => r.espn_id)).toEqual(["big", "small", "new"])
    const f = [row({ espn_id: "x", floor_ask: null }), row({ espn_id: "y", floor_ask: 5 }), row({ espn_id: "z", floor_ask: 0.2 })]
    expect(sortWeek(f, "floor").map((r) => r.espn_id)).toEqual(["z", "y", "x"])
  })
  it("search matches either spelling or an exact team abbreviation, never a team inside a name", () => {
    expect(matchesWeekQuery(row(), "pittman jr")).toBe(true)
    expect(matchesWeekQuery(row(), "ind")).toBe(true)
    expect(matchesWeekQuery(row({ player_name: "Nick Chubb", allday_name: "Nick Chubb", team_abbr: "HOU" }), "kc")).toBe(false)
  })
})

describe("a wallet's players", () => {
  const body = { wallet: "0xabc", moments: 12, player_moments: 10, players: [{ espn_id: "e1", moments: 7, editions: 3, fmv_usd: 4.5 }, { espn_id: "gone", moments: 3, editions: 1, fmv_usd: null }] }
  it("counts who played and what they scored; a held player with no line is held, not played", () => {
    const r = parseWeekRoster(body)!
    expect(rosterWeek(r, [row(), row({ espn_id: "other", fp_half_ppr: 40 })])).toEqual({ players: 2, played: 1, fantasy: 19.1, bigPlays: 0 })
  })
  it("a malformed answer is null (a failed read), never an empty roster", () => {
    expect(parseWeekRoster(null)).toBeNull()
    expect(parseWeekRoster({ wallet: "0xabc", moments: 3 })).toBeNull()
    expect(parseWeekRoster({ ...body, players: [{ espn_id: "e1" }] })).toBeNull()
    expect(parseWeekRoster({ wallet: "0xabc", moments: 0, player_moments: 0, players: [] })).toMatchObject({ moments: 0, players: [] })
  })
})

describe("the NFL calendar", () => {
  const w = (week_start: string, season = 2026, season_type = 2) => ({ week_start, season, season_type })
  it("week 1 is the Tuesday after Labor Day", () => {
    expect(nflWeekName(w("2026-09-08"))).toBe("Week 1")
    expect(nflWeekName(w("2026-11-24"))).toBe("Week 12") // Thanksgiving
    expect(nflWeekName(w("2026-12-15"))).toBe("Week 15")
    expect(nflWeekName(w("2027-01-05"))).toBe("Week 18")
    expect(nflWeekName(w("2025-09-02", 2025))).toBe("Week 1") // Labor Day Sep 1
  })
  it("playoff rounds by name; anything off the calendar is null, never a guess", () => {
    expect(nflWeekName(w("2027-01-12", 2026, 3))).toBe("Wild Card")
    expect(nflWeekName(w("2027-02-09", 2026, 3))).toBe("Super Bowl")
    expect(nflWeekName(w("2027-02-02", 2026, 3))).toBeNull()
    expect(nflWeekName(w("2027-01-12", 2026, 2))).toBeNull()
    expect(nflWeekName({ week_start: "2026-12-15", season: null, season_type: 2 })).toBeNull()
    expect(nflWeekName(w("2026-12-16"))).toBeNull()
  })
  it("any day names its week: Monday belongs to the week before it, Tuesday opens one", () => {
    expect(["2026-12-15", "2026-12-17", "2026-12-20", "2026-12-21"].map(weekStartOf)).toEqual(Array(4).fill("2026-12-15"))
    expect(weekStartOf("2026-12-22")).toBe("2026-12-22")
  })
  it("the span reads as game days", () => {
    expect(weekSpan({ week_start: "2026-12-15", first_game: "2026-12-17", last_game: "2026-12-21" })).toBe("Dec 17–21")
    expect(weekSpan({ week_start: "2026-10-27", first_game: "2026-10-29", last_game: "2026-11-02" })).toBe("Oct 29–Nov 2")
  })
})

describe("fetchBigWeeks", () => {
  it("pages past 1,000 rows on the unique player id", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => raw({ espn_id: `p${i}` }))
    state.pages = [{ data: full, error: null }, { data: [raw({ espn_id: "last" })], error: null }]
    const r = await fetchBigWeeks(db() as never, null)
    expect(r.data?.rows).toHaveLength(1001)
    expect(state.calls.filter((c) => c.startsWith("range"))).toEqual(["range:0-999", "range:1000-1999"])
    expect(state.calls).toContain("order:v_insights_allday_nfl_weeks:espn_id")
  })
  it("a failed second page fails the week, never a partial one", async () => {
    state.pages = [{ data: Array.from({ length: 1000 }, (_, i) => raw({ espn_id: `p${i}` })), error: null }, { data: null, error: { message: "timeout" } }]
    const r = await fetchBigWeeks(db() as never, null)
    expect(r).toEqual({ data: null, error: { message: "timeout" } })
  })
  it("a week not held is notHeld with no rows and no week read", async () => {
    const r = await fetchBigWeeks(db() as never, "2026-08-20")
    expect(r.data).toMatchObject({ week: "2026-08-18", notHeld: true, rows: [] })
    expect(state.calls.some((c) => c.startsWith("range"))).toBe(false)
  })
  it("an empty table is a null week, not a failure; a failed list is a failure", async () => {
    state.dates = { data: [], error: null }
    expect((await fetchBigWeeks(db() as never, null)).data).toEqual({ week: null, weeks: [], rows: [], notHeld: false })
    state.dates = { data: null, error: { message: "down" } }
    expect((await fetchBigWeeks(db() as never, null)).data).toBeNull()
  })
})

describe("GET /api/public/insights/allday-big-weeks", () => {
  it("answers the latest week by default with the lines, the week names and the whole week's market", async () => {
    const body = await (await GET(req(base))).json()
    expect(body.meta).toMatchObject({ week: "2026-12-15", not_held: false, total_rows: 2, truncated: false, market: { before7d: 14, after48h: 6, lift: 1.5 } })
    expect(body.meta.weeks.map((w: any) => w.name)).toEqual(["Week 15", "Week 14"])
    expect(body.rows.map((r: any) => r.player_name)).toEqual(["Fernando Mendoza", "Michael Pittman"])
    expect(body.rows[1]).toMatchObject({ line: "6 rec, 101 yds, 1 TD", demand_lift: 1.5 })
    expect(body.rows[0]).toMatchObject({ editions: 0, sales_after_48h: null, demand_lift: null })
  })
  it("a Sunday names its week; with_moments drops players without one; a bad week is a 400", async () => {
    const body = await (await GET(req(`${base}?week=2026-12-20&with_moments=1`))).json()
    expect(state.calls).toContain("eq:week_start:2026-12-15")
    expect(body.rows.map((r: any) => r.player_name)).toEqual(["Michael Pittman"])
    expect((await GET(req(`${base}?week=last`))).status).toBe(400)
  })
  it("a failed read is a 5xx with no rows, never an empty week", async () => {
    state.pages = [{ data: null, error: { message: "canceling statement due to statement timeout" } }]
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).rows).toBeUndefined()
  })
  it("an unknown sort falls back to offense", () => expect(parseWeekSort("bogus")).toBe("offense"))
})
