// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

// /insights/big-nights (2026-12-12). The server night renders first; sorting and search run on the loaded night; a
// night chip refetches the route. Honesty: a player with no Moment says "No Top Shot Moment yet" (never 0 sales); a
// missing ask is "—" (never $0); a zero baseline reads "new demand", never a multiple; an open 24-hour window says
// "so far"; a failed refetch clears the board and says so (never "no players"); a not-held night says so.

import BigNightsClient from "@/app/insights/big-nights/BigNightsClient"
import type { NightDate, NightRow } from "@/lib/insights/nba-nights-board"

const row = (o: Partial<NightRow> = {}): NightRow => ({
  game_date: "2026-12-10", nba_player_id: "p1", player_name: "Karl-Anthony Towns", topshot_name: "Karl-Anthony Towns",
  team_abbr: "NYK", opp_abbr: "CHA", is_home: true, team_score: 114, opp_score: 103, game_final: true,
  tipoff_at: "2026-12-11T00:30:00Z", starter: true, minutes: 36, pts: 33, reb: 10, ast: 6, stl: 1, blk: 0, fg3m: 3,
  fp_dk: 66.5, editions: 84, listed_editions: 80, floor_ask: 0.17, floor_external_id: "51:1738",
  sales_before_7d: 105, sales_after_24h: 22, after_complete: true, computed_at: "2026-12-12T15:43:00Z", ...o,
})
const dates: NightDate[] = [
  { game_date: "2026-12-10", players: 3, games: 13, all_final: true, after_complete: true, computed_at: null },
  { game_date: "2026-12-08", players: 50, games: 2, all_final: true, after_complete: true, computed_at: null },
]

type Answer = { status: number; body: unknown }
let answers: Record<string, Answer>
let urls: string[]
beforeEach(() => {
  answers = {}
  urls = []
  window.history.replaceState(null, "", "/insights/big-nights")
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const a = answers[url]
    if (!a) throw new Error(`unexpected fetch ${url}`)
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body } as Response
  }) as typeof fetch
})
afterEach(cleanup)

const API = "/api/public/insights/big-nights"
const rows = [
  row(),
  row({ nba_player_id: "p2", player_name: "Rookie Nobody", topshot_name: null, editions: 0, listed_editions: 0, floor_ask: null, floor_external_id: null, sales_before_7d: null, sales_after_24h: null, fp_dk: 20, pts: 8 }),
  row({ nba_player_id: "p3", player_name: "Danny Wolf", topshot_name: "Danny Wolf", fp_dk: 51.5, pts: 21, floor_ask: null, floor_external_id: null, sales_before_7d: 0, sales_after_24h: 3, after_complete: false }),
]

describe("BigNightsClient", () => {
  it("renders the night: line, links, no-Moment players, dashes for no ask, new demand, so far", () => {
    render(<BigNightsClient initialDate="2026-12-10" initialDates={dates} initialRows={rows} initialFetchedAt="2026-12-12T15:50:00Z" />)
    expect(screen.getByText("Karl-Anthony Towns").closest("a")?.getAttribute("href")).toBe("/nba-top-shot/player/karl-anthony-towns")
    expect(screen.getByText("$0.17").closest("a")?.getAttribute("href")).toBe("/nba-top-shot/edition/51%3A1738")
    expect(screen.getByText(/33 PTS · 10 REB · 6 AST/)).toBeTruthy()
    expect(screen.getAllByText(/NYK vs CHA · W 114–103/).length).toBe(3)
    // 22 ÷ (105 / 7) = 1.5
    expect(screen.getByText("1.5×")).toBeTruthy()
    expect(screen.getByText("No Top Shot Moment yet")).toBeTruthy()
    expect(screen.getByText("Rookie Nobody").closest("a")).toBeNull()
    expect(screen.getByText("new demand")).toBeTruthy()
    expect(screen.getByText(/so far/, { selector: "span" })).toBeTruthy()
    expect(screen.queryByText("$0.00")).toBeNull()
    expect(screen.getByText(/still open for some games/)).toBeTruthy()
  })

  it("sorting and search run on the loaded night without a fetch", () => {
    render(<BigNightsClient initialDate="2026-12-10" initialDates={dates} initialRows={rows} initialFetchedAt="2026-12-12T15:50:00Z" />)
    fireEvent.click(screen.getByRole("tab", { name: "Most points" }))
    const names = screen.getAllByRole("row").slice(1).map((r) => r.querySelector("td")?.textContent ?? "")
    expect(names[0]).toContain("Karl-Anthony Towns")
    expect(names[1]).toContain("Danny Wolf")
    fireEvent.change(screen.getByLabelText("Find a player"), { target: { value: "wolf" } })
    expect(screen.queryByText("Karl-Anthony Towns")).toBeNull()
    expect(screen.getByText("Danny Wolf")).toBeTruthy()
    expect(urls).toEqual([])
  })

  it("a night chip refetches that night; a failed refetch clears and says so, never 'no players'", async () => {
    answers[`${API}?date=2026-12-08&limit=500`] = { status: 503, body: { error: "unavailable" } }
    render(<BigNightsClient initialDate="2026-12-10" initialDates={dates} initialRows={rows} initialFetchedAt="2026-12-12T15:50:00Z" />)
    fireEvent.click(screen.getByText(/Tue, Dec 8/))
    await waitFor(() => expect(screen.getByText(/Couldn.t load this night just now/)).toBeTruthy())
    expect(screen.queryByText("Karl-Anthony Towns")).toBeNull()
    expect(screen.queryByText(/No player lines are held/)).toBeNull()
  })

  it("?date= in the URL loads that night; a not-held night says so", async () => {
    answers[`${API}?date=2026-12-09&limit=500`] = { status: 200, body: { rows: [], meta: { date: "2026-12-09", not_held: true } } }
    window.history.replaceState(null, "", "/insights/big-nights?date=2026-12-09")
    render(<BigNightsClient initialDate="2026-12-10" initialDates={dates} initialRows={rows} initialFetchedAt="2026-12-12T15:50:00Z" />)
    await waitFor(() => expect(screen.getByText("RPC holds no box scores for that night.")).toBeTruthy())
  })

  it("a failed server read renders the banner and no data time", () => {
    render(<BigNightsClient initialDate={null} initialDates={[]} initialRows={[]} initialFailed initialFetchedAt={null} />)
    expect(screen.getByText(/Couldn.t load this night just now/)).toBeTruthy()
    expect(screen.getByText(/the read did not complete/)).toBeTruthy()
    expect(screen.queryByText(/No game night/)).toBeNull()
  })
})
