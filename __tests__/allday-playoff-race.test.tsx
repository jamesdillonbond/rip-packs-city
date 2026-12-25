// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

// Road to the Super Bowl (/insights/allday-playoff-race, 2026-12-24). Pins: 32 teams or an error; the two panels fail
// separately; no market row is "—", never 0; no listing is "None listed", never $0; every "N of M seasons" is counted from
// the rows; the history always carries "not a tip"; the concierge gets the same facts and the same warning.

vi.mock("next/link", () => ({ default: ({ children, href, prefetch: _p, ...r }: Record<string, unknown> & { children: React.ReactNode }) => <a href={String(href)} {...r}>{children}</a> }))
const state: Record<string, { data: unknown; error: unknown }> = {}
function db() {
  return { from: (t: string) => { const q = { select: () => q, order: () => q, limit: () => Promise.resolve(state[t]) }; return q } }
}
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: db(), supabase: {} }))

import PlayoffRaceClient from "@/app/insights/allday-playoff-race/PlayoffRaceClient"
import PlayoffRunsPanel from "@/app/insights/allday-playoff-race/PlayoffRunsPanel"
import { GET } from "@/app/api/public/insights/allday-playoff-race/route"
import { readAllDayPlayoffRaceForConcierge } from "@/lib/concierge/allday-playoff-race"
import {
  changeWords, fetchRaceTeams, marketTotals, normalizeRun, normalizeTeam, priceTally, ratioPct, recordLine, runSeasons, salesChange, sortTeams, statusLine,
  type TeamRow,
} from "@/lib/insights/allday-playoff-race"

const raw = (o: Record<string, unknown> = {}) => ({
  season: 2026, team_abbr: "DEN", team_name: "Denver Broncos", team_slug: "denver-broncos", conference: "AFC", wins: 11, losses: 3, ties: 0, seed: 2, status: "hunt",
  lost_round: null, won_round: null, next_at: null, next_opp: null, next_round: null, editions: 210, listed_editions: 157, floor_ask: "0.1", floor_external_id: "3262",
  sales_14d: 154, sales_prev_14d: 206, volume_14d: "358.66", standings_at: "2026-12-25T04:08:00Z", market_at: "2026-12-25T04:11:00Z", ...o,
})
const league = () => Array.from({ length: 32 }, (_, i) =>
  raw({ team_abbr: `T${i}`, team_name: `Team ${i}`, team_slug: `team-${i}`, conference: i < 16 ? "AFC" : "NFC", seed: (i % 16) + 1, status: i % 16 < 2 ? "in" : i % 16 < 8 ? "hunt" : "out", sales_14d: 100 + i, sales_prev_14d: 200 }))
const run = (season: number, grp: string, price_ratio: number | null, o: Record<string, unknown> = {}) => ({
  season, grp, teams: grp === "champion" ? ["DEN"] : grp === "runner_up" ? ["T1"] : ["T2", "T3"], super_bowl: `${season + 1}-02-08`, editions: 80, sales_before: 398, sales_after: 558, priced_editions: 40, price_ratio, ...o,
})
const RUNS = [
  run(2025, "champion", 1.144), run(2025, "runner_up", 1.07), run(2025, "playoff", 1), run(2025, "missed", 1.033),
  run(2024, "champion", 1), run(2024, "runner_up", 1), run(2024, "playoff", 1), run(2024, "missed", 1),
  run(2023, "champion", 0.96), run(2023, "runner_up", 0.654), run(2023, "playoff", 0.745), run(2023, "missed", 0.792),
]
const team = (o: Record<string, unknown> = {}) => normalizeTeam(raw(o)) as TeamRow

beforeEach(() => {
  state.v_insights_allday_playoff_race = { data: league(), error: null }
  state.allday_playoff_runs = { data: RUNS, error: null }
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe("the reader", () => {
  it("is all 32 teams or an error, and drops a status it does not know rather than guess", async () => {
    expect((await fetchRaceTeams(db() as never)).data).toHaveLength(32)
    state.v_insights_allday_playoff_race = { data: league().slice(0, 31), error: null }
    expect((await fetchRaceTeams(db() as never)).data).toBeNull()
    state.v_insights_allday_playoff_race = { data: [...league().slice(0, 31), raw({ status: "maybe" })], error: null }
    expect((await fetchRaceTeams(db() as never)).error?.message).toContain("31 teams")
    expect(normalizeTeam(raw({ sales_14d: null }))?.sales_14d).toBeNull()
    expect(normalizeRun(run(2025, "someone", 1))).toBeNull()
  })
  it("says where a team stands", () => {
    expect([recordLine(team()), recordLine(team({ wins: 8, losses: 5, ties: 1 }))]).toEqual(["11-3", "8-5-1"])
    expect(statusLine(team())).toBe("In the hunt")
    expect(statusLine(team({ status: "in" }))).toBe("Playoff place clinched")
    expect(statusLine(team({ status: "in", next_opp: "KC", next_round: 1, next_at: "2027-01-17T01:00:00Z" }))).toBe("Wild Card round against KC, Jan 16")
    expect(statusLine(team({ status: "in", won_round: 1 }))).toBe("Through to the Divisional round")
    expect(statusLine(team({ status: "out" }))).toBe("Out of the race")
    expect(statusLine(team({ status: "out", lost_round: 4 }))).toBe("Lost in the Super Bowl")
    expect(statusLine(team({ status: "champion", won_round: 4 }))).toBe("Won the Super Bowl")
  })
  it("a thin or missing base has no percentage, and the market is all teams together", () => {
    expect(salesChange(team({ sales_prev_14d: 19 }))).toBeNull()
    expect(salesChange(team({ sales_14d: null }))).toBeNull()
    expect(changeWords(salesChange(team()) as number)).toBe("25% fewer")
    expect([changeWords(0.12), changeWords(0.001)]).toEqual(["12% more", "level"])
    expect(marketTotals([team(), team({ sales_14d: null })])).toEqual({ sold: 154, prev: 206, change: 154 / 206 - 1 })
    expect(marketTotals([team({ sales_14d: null })])).toBeNull()
  })
  it("sorts by conference and seed, or by change with unknowns last", () => {
    const a = team({ team_abbr: "A", seed: 3 }), b = team({ team_abbr: "B", conference: "NFC", seed: 1, sales_14d: 400 }), c = team({ team_abbr: "C", seed: 1, sales_14d: null })
    expect(sortTeams([a, b, c], "standings").map((t) => t.team_abbr)).toEqual(["C", "A", "B"])
    expect(sortTeams([c, a, b], "momentum").map((t) => t.team_abbr)).toEqual(["B", "A", "C"])
    expect(sortTeams([c, a, b], "sold").map((t) => t.team_abbr)).toEqual(["B", "A", "C"])
  })
  it("counts seasons from the rows, and a season without a price is in no tally", () => {
    const s = runSeasons(RUNS.map((r) => normalizeRun(r)!))
    expect(s.map((x) => x.season)).toEqual([2025, 2024, 2023])
    expect(priceTally(s, "champion", "missed")).toEqual({ seasons: 3, better: 2, level: 1, worse: 0 })
    expect(priceTally(s, "playoff", "missed")).toEqual({ seasons: 3, better: 0, level: 1, worse: 2 })
    expect(priceTally(runSeasons([normalizeRun(run(2026, "champion", null))!, normalizeRun(run(2026, "missed", 1))!]), "champion", "missed").seasons).toBe(0)
    expect([ratioPct(1.144), ratioPct(0.654), ratioPct(1), ratioPct(null)]).toEqual(["+14%", "−35%", "0%", null])
  })
})

describe("the board", () => {
  const teams = () => league().map((r) => normalizeTeam(r)!)
  it("shows the teams still alive first, and all 32 on request", () => {
    const { container } = render(<PlayoffRaceClient teams={teams()} failed={false} />)
    expect(screen.getByText("Team 3").getAttribute("href")).toBe("/nfl-all-day/team/team-3")
    expect(screen.getByTestId("race-count").textContent).toBe("16 teams still alive, 4 with a playoff place clinched.")
    expect(container.querySelectorAll("tr[data-team]")).toHaveLength(16)
    fireEvent.click(screen.getByText("Show all 32"))
    expect(container.querySelectorAll("tr[data-team]")).toHaveLength(32)
    // Every team can be down at once (12-24: all 18 alive were), so the tab ranks a trend and never says "gaining".
    fireEvent.click(screen.getByRole("tab", { name: "Sales trend" }))
    expect(container.querySelector("tr[data-team]")?.getAttribute("data-team")).toBe("T31")
    expect(container.textContent).not.toMatch(/gaining/i)
    fireEvent.click(screen.getByRole("tab", { name: "Most sold" }))
    expect(container.querySelector("tr[data-team]")?.getAttribute("data-team")).toBe("T31")
    expect(screen.getByTestId("race-market").textContent).toContain("42% fewer than the 14 before")
  })
  it("a missing market is a dash and a missing ask is None listed: never 0 or $0", () => {
    const { container } = render(<PlayoffRaceClient failed={false} teams={[
      team({ team_abbr: "X", editions: null, listed_editions: null, sales_14d: null, sales_prev_14d: null, volume_14d: null, floor_ask: null, floor_external_id: null }),
      team({ team_abbr: "Y", floor_ask: null, floor_external_id: null, listed_editions: 0 }),
    ]} />)
    const x = container.querySelector('tr[data-team="X"]')?.textContent ?? ""
    expect(x).not.toMatch(/\$0|None listed|\b0\//)
    expect(container.querySelector('tr[data-team="Y"]')?.textContent).toContain("None listed0/210 listed")
  })
  it("a failed team read makes no claim about the standings and leaves the history standing", () => {
    const { container } = render(<PlayoffRaceClient teams={[]} failed><p>history</p></PlayoffRaceClient>)
    expect(container.textContent).toContain("This says nothing about the standings")
    expect(container.textContent).toContain("history")
    expect(screen.queryByTestId("race-count")).toBeNull()
    expect(container.querySelector("table")).toBeNull()
  })
  it("the history counts its own seasons, names the champion, and is never a tip", () => {
    const { container } = render(<PlayoffRunsPanel runs={RUNS.map((r) => normalizeRun(r)!)} failed={false} names={{ DEN: "Denver Broncos" }} />)
    const text = container.textContent ?? ""
    expect(text).toContain("in 2 of 3 seasons (level in 1)")
    expect(text).toContain("beat the teams that missed in none of 3 seasons (level in 1 and worse in 2)")
    expect(text).toContain("This is not a tip.")
    expect(text).toContain("Broncos")
    expect(text).toContain("Feb 2026")
    expect(text).toContain("+14%")
  })
  it("a failed history read is not an empty history", () => {
    const failed = render(<PlayoffRunsPanel runs={[]} failed names={{}} />).container.textContent ?? ""
    expect(failed).toContain("Couldn't load the past seasons")
    expect(failed).not.toContain("No finished postseason")
    cleanup()
    expect(render(<PlayoffRunsPanel runs={[]} failed={false} names={{}} />).container.textContent).toContain("No finished postseason is recorded yet")
  })
})

describe("the public API", () => {
  const get = (q = "") => GET(new Request(`https://x.test/api/public/insights/allday-playoff-race${q}`) as never)
  it("answers the teams, filtered, with the history beside them", async () => {
    const j = await (await get("?alive=1&sort=sold")).json()
    expect(j.rows).toHaveLength(16)
    expect(j.rows[0].team_abbr).toBe("T23")
    expect(j.meta).toMatchObject({ season: 2026, alive: 16, runs_error: false })
    expect(j.runs).toHaveLength(12)
  })
  it("no teams is a 503; no history is runs null with the flag, cached briefly", async () => {
    state.allday_playoff_runs = { data: null, error: { message: "timeout" } }
    const res = await get()
    const j = await res.json()
    expect([res.status, j.runs, j.meta.runs_error]).toEqual([200, null, true])
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=30")
    state.v_insights_allday_playoff_race = { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
    expect((await get()).status).toBe(503)
  })
})

describe("the concierge", () => {
  const read = async (i: Record<string, unknown> = {}) => JSON.parse(await readAllDayPlayoffRaceForConcierge(db() as never, { limit: 5, ...i }))
  it("gives the teams still alive, one team by name or code, and the warning", async () => {
    const all = await read()
    expect([all.status, all.teams_alive, all.rows.length]).toEqual(["ok", 16, 14])
    expect([all.teams_out, all.rows_scope]).toEqual([16, "only teams still alive; the teams that are out are not listed"])
    expect(all.past_runs.measures).toBe("price, not sales")
    expect(all.past_runs.champion_price_vs_teams_that_missed).toEqual({ seasons: 3, better: 2, level: 1, worse: 0 })
    expect(all.how_to_read).toContain("NEVER present them as a reason to buy a team")
    expect((await read({ team: "t9" })).rows.map((r: { team: string }) => r.team)).toEqual(["Team 9"])
    expect((await read({ team: "Lakers" })).team_note).toContain("No NFL team")
  })
  it("a failed history is null with a note; a failed race is an error", async () => {
    state.allday_playoff_runs = { data: null, error: { message: "x" } }
    const r = await read()
    expect([r.status, r.past_runs, typeof r.past_runs_note]).toEqual(["ok", null, "string"])
    state.v_insights_allday_playoff_race = { data: null, error: { message: "x" } }
    expect((await read()).status).toBe("error")
  })
})
