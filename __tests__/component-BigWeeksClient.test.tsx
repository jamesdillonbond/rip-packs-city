// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

// /insights/allday-big-weeks (2026-12-24). The server week renders first; sorting and search run on it; a week chip
// refetches. Honesty: no Moment says "No NFL All Day Moment" (never 0 sales); no ask is "—" (never $0); a baseline too thin for a
// multiple is "few sales"; an open window says "so far"; a failed refetch clears the board and says so; a not-held week says so.

import BigWeeksClient from "@/app/insights/allday-big-weeks/BigWeeksClient"
vi.mock("@/lib/hooks/useOwnFlowWallet", () => ({ useOwnFlowWallet: () => ({ wallet: null, loading: false }) }))
import { normalizeWeekRow, type WeekDate, type WeekRow } from "@/lib/insights/nfl-weeks-board"

const row = (o: Record<string, unknown> = {}): WeekRow =>
  normalizeWeekRow({
    week_start: "2026-12-15", espn_id: "e1", player_name: "Josh Allen", allday_name: "Josh Allen", position: "QB", team_abbr: "BUF", opp_abbr: "CHI", is_home: false,
    pass_yds: 290, pass_td: 3, fp_half_ppr: 30.5, def_big_plays: 0, editions: 39, listed_editions: 30, floor_ask: 0.4, floor_external_id: "77",
    sales_before_7d: 14, sales_after_48h: 6, after_complete: true, ...o,
  }) as WeekRow
const weeks: WeekDate[] = Array.from({ length: 10 }, (_, i) => {
  const t = Date.UTC(2026, 11, 15) - i * 7 * 86_400_000
  const d = (n: number) => new Date(t + n * 86_400_000).toISOString().slice(0, 10)
  return { week_start: d(0), season: 2026, season_type: 2, first_game: d(2), last_game: d(6), players: 1000, games: 16, after_complete: true }
})
const rows = [
  row(),
  row({ espn_id: "e2", player_name: "Fernando Mendoza", allday_name: null, position: "QB", team_abbr: "LV", opp_abbr: "DEN", pass_yds: 301, pass_td: 2, fp_half_ppr: 27.96, editions: 0, floor_ask: null }),
  row({ espn_id: "e3", player_name: "Maxx Crosby", allday_name: "Maxx Crosby", position: "DE", team_abbr: "LV", opp_abbr: "DEN", pass_yds: null, pass_td: null, fp_half_ppr: 0, sacks: 2, tackles: 5, def_big_plays: 2, floor_ask: null, floor_external_id: null, sales_before_7d: 0, sales_after_48h: 3, after_complete: false }),
]

type Answer = { status: number; body: unknown }
let answers: Record<string, Answer>
let urls: string[]
beforeEach(() => {
  answers = {}
  urls = []
  window.history.replaceState(null, "", "/insights/allday-big-weeks")
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const a = answers[url]
    if (!a) throw new Error(`unexpected fetch ${url}`)
    return { ok: a.status < 300, status: a.status, json: async () => a.body } as Response
  }) as typeof fetch
})
afterEach(cleanup)
const API = "/api/public/insights/allday-big-weeks"
const mount = (o: Partial<Parameters<typeof BigWeeksClient>[0]> = {}) =>
  render(<BigWeeksClient initialWeek="2026-12-15" initialWeeks={weeks} initialRows={rows} initialFetchedAt="2026-12-24T16:00:00Z" {...o} />)

describe("BigWeeksClient", () => {
  it("offense: lines, links, the no-Moment player; a defender with no offensive points is not listed", () => {
    mount()
    expect(screen.getByText("Josh Allen").closest("a")?.getAttribute("href")).toBe("/nfl-all-day/player/josh-allen")
    expect(screen.getByText("$0.40").closest("a")?.getAttribute("href")).toBe("/nfl-all-day/edition/77")
    expect(screen.getByText("290 pass yds, 3 TD")).toBeTruthy()
    expect(screen.getByText("QB · BUF @ CHI")).toBeTruthy()
    expect(screen.getByText("1.5×", { selector: "td" })).toBeTruthy()
    expect(screen.getByText("No NFL All Day Moment")).toBeTruthy()
    expect(screen.getByText("Fernando Mendoza").closest("a")).toBeNull()
    expect(screen.queryByText("Maxx Crosby")).toBeNull()
    expect(screen.getByText(/^Week 15/)).toBeTruthy()
    expect(screen.queryByText("$0.00")).toBeNull()
  })
  it("defense and reaction tabs rank the loaded week without a fetch; no ask is a dash; few sales; so far", () => {
    mount()
    fireEvent.click(screen.getByRole("tab", { name: "Best defense" }))
    const body = screen.getAllByRole("row").slice(1)
    expect(body).toHaveLength(1)
    expect(body[0].textContent).toContain("2 sacks · 5 tackles")
    expect(body[0].textContent).toContain("—")
    expect(body[0].textContent).toContain("so far")
    expect(body[0].textContent).toContain("few sales")
    fireEvent.click(screen.getByRole("tab", { name: "Market reaction" }))
    expect(screen.queryByText("Fernando Mendoza")).toBeNull()
    expect(urls).toEqual([])
  })
  it("states the whole week's market beside the players, and that the window is open", () => {
    mount()
    const t = screen.getByTestId("week-market").textContent ?? ""
    expect(t).toContain("9 Moments sold")
    expect(t).toContain("so far")
    expect(t).toContain("2.3×")
  })
  it("search finds a player off the current ranking, and a team", () => {
    mount()
    fireEvent.change(screen.getByLabelText("Find a player or team"), { target: { value: "crosby" } })
    expect(screen.getByText("Maxx Crosby")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Find a player or team"), { target: { value: "LV" } })
    expect(screen.getAllByRole("row")).toHaveLength(3)
    fireEvent.change(screen.getByLabelText("Find a player or team"), { target: { value: "zzz" } })
    expect(screen.getByText(/No player or team matching/)).toBeTruthy()
  })
  it("a week chip refetches; a failure clears the board, offers a retry, and the retry loads it", async () => {
    const url = `${API}?week=2026-12-08&limit=1500`
    answers[url] = { status: 503, body: { error: "x" } }
    mount()
    fireEvent.click(screen.getByText(/^Week 14/))
    await waitFor(() => expect(screen.getByText(/Couldn.t load this week/)).toBeTruthy())
    expect(screen.queryByText("Josh Allen")).toBeNull()
    expect(screen.queryByText(/No players to rank/)).toBeNull()
    answers[url] = { status: 200, body: { meta: { fetched_at: "2026-12-24T16:05:00Z", not_held: false }, rows: [row({ player_name: "Bijan Robinson", allday_name: "Bijan Robinson" })] } }
    fireEvent.click(screen.getByText("Try again"))
    await waitFor(() => expect(screen.getByText("Bijan Robinson")).toBeTruthy())
  })
  it("older weeks are in a picker; ?week= loads that week and a not-held one says so", async () => {
    answers[`${API}?week=2026-08-20&limit=1500`] = { status: 200, body: { meta: { not_held: true }, rows: [] } }
    window.history.replaceState(null, "", "/insights/allday-big-weeks?week=2026-08-20&sort=defense")
    mount()
    expect((screen.getByLabelText("Earlier weeks") as HTMLSelectElement).options).toHaveLength(7)
    await waitFor(() => expect(screen.getByText("RPC holds no box scores for that week.")).toBeTruthy())
    expect(screen.getByRole("tab", { name: "Best defense" }).getAttribute("aria-selected")).toBe("true")
  })
  const ROSTER = `${API}/roster?wallet=`
  const roster = { wallet: "0x00000000000000ab", moments: 12, player_moments: 10, players: [{ espn_id: "e1", moments: 7, editions: 3, fmv_usd: 4 }, { espn_id: "e9", moments: 3, editions: 1, fmv_usd: 1 }] }
  const lookup = (name: string) => {
    fireEvent.change(screen.getByLabelText("Your Dapper username or Flow wallet address"), { target: { value: name } })
    fireEvent.click(screen.getByText("Show my players"))
  }
  it("your players: filters to them, says how many you hold, what they scored and what could not be placed", async () => {
    answers[`${ROSTER}trev`] = { status: 200, body: { index_state: "indexed", meta: { username: "trev" }, roster } }
    mount()
    lookup("trev")
    await waitFor(() => expect(screen.getByText("you hold 7")).toBeTruthy())
    const line = screen.getByTestId("roster-line").textContent ?? ""
    expect(line).toContain("trev holds Moments of 2 NFL players; 1 played this week, for 30.5 fantasy points")
    expect(line).toContain("2 of 12 Moments are team Moments or players the league feed doesn't list")
    expect(screen.queryByText("Fernando Mendoza")).toBeNull()
    fireEvent.click(screen.getByText("Show everyone"))
    expect(screen.getByText("Fernando Mendoza")).toBeTruthy()
    fireEvent.click(screen.getByText("Clear"))
    expect(screen.queryByText("you hold 7")).toBeNull()
  })
  it("a failed lookup says nothing about the wallet and hides no player; an unknown username says so", async () => {
    answers[`${ROSTER}trev`] = { status: 503, body: { error: "x" } }
    answers[`${ROSTER}nobody`] = { status: 404, body: { code: "username_not_found" } }
    mount()
    lookup("trev")
    await waitFor(() => expect(screen.getByTestId("roster-line").textContent).toContain("says nothing about what it holds"))
    expect(screen.getByText("Josh Allen")).toBeTruthy()
    lookup("nobody")
    await waitFor(() => expect(screen.getByTestId("roster-line").textContent).toContain("No Dapper user is named"))
  })
  it("a never-scanned wallet is queued, never told it holds nothing; a scanned-empty one is told what the scan found", async () => {
    const none = { ...roster, moments: 0, player_moments: 0, players: [] }
    answers[`${ROSTER}0x1`] = { status: 200, body: { index_state: "not_indexed", meta: {}, roster: none } }
    answers["/api/public/queue-wallet"] = { status: 200, body: { queued: true } }
    answers[`${ROSTER}0x2`] = { status: 200, body: { index_state: "empty", meta: {}, roster: none } }
    mount()
    lookup("0x1")
    await waitFor(() => expect(screen.getByTestId("first-wallet-read").textContent).toContain("We’re reading this wallet now. Your players appear here by themselves"))
    expect(document.body.textContent).not.toMatch(/holds no NFL|found no NFL|Check again/)
    lookup("0x2")
    await waitFor(() => expect(screen.getByTestId("roster-line").textContent).toContain("last scan of that wallet found no"))
    expect(urls.filter((u) => u.includes("queue-wallet"))).toHaveLength(1)
  })
  it("a never-scanned wallet's players come in by themselves, under the name that was typed; one that holds none says so", async () => {
    const none = { ...roster, moments: 0, player_moments: 0, players: [] }
    const first = { status: 200, body: { index_state: "not_indexed", meta: { username: "trev" }, roster: none } }
    answers["/api/public/queue-wallet"] = { status: 200, body: { queued: true } }
    answers[`${ROSTER}trev`] = first
    mount()
    lookup("trev")
    await waitFor(() => expect(screen.getByTestId("first-wallet-read")).toBeTruthy())
    answers[`${ROSTER}trev`] = { status: 200, body: { index_state: "indexed", meta: { username: "trev" }, roster } }
    await waitFor(() => expect(screen.getByText("you hold 7")).toBeTruthy(), { timeout: 9000 }) // no tap
    expect(screen.queryByTestId("first-wallet-read")).toBeNull()
    expect(screen.getByTestId("roster-line").textContent).toContain("trev holds Moments")
    cleanup()
    answers[`${ROSTER}trev`] = first
    mount()
    lookup("trev")
    await waitFor(() => expect(screen.getByTestId("first-wallet-read")).toBeTruthy())
    answers[`${ROSTER}trev`] = { status: 200, body: { index_state: "empty", meta: {}, roster: none } }
    await waitFor(() => expect(screen.getByTestId("roster-line").textContent).toContain("last scan of that wallet found no"), { timeout: 9000 })
    expect(screen.queryByTestId("first-wallet-read")).toBeNull()
  }, 25_000)
  it("when more of the wallet lands it asks again under the name, not the address", async () => {
    // Asked by address, the line turned from "McCorks" into "0x1da4…28aa holds" (live, 2027-01-02).
    const wallet = "0x00000000000000cd"
    const at = new Date().toISOString()
    answers[`${ROSTER}trev`] = { status: 200, body: { index_state: "indexed", meta: { username: "trev" }, roster: { ...roster, wallet } } }
    answers[`/api/public/queue-wallet?wallet=${wallet}`] = { status: 200, body: { wallet, unfinished: [], reads: { nfl_all_day: { at } }, now: at } } // ended this second: the numbers may be older
    mount()
    lookup("trev")
    await waitFor(() => expect(urls.filter((u) => u.startsWith(ROSTER)).length).toBeGreaterThan(1))
    expect(new Set(urls.filter((u) => u.startsWith(ROSTER)))).toEqual(new Set([`${ROSTER}trev`]))
    expect(screen.getByTestId("roster-line").textContent).toContain("trev holds Moments")
  })
  it("a failed server read is a banner and no clock; an empty table says no week is held", () => {
    mount({ initialWeek: null, initialWeeks: [], initialRows: [], initialFailed: true, initialFetchedAt: null })
    expect(screen.getByText(/Couldn.t load this week/)).toBeTruthy()
    expect(screen.getByText(/the read did not complete/)).toBeTruthy()
    cleanup()
    mount({ initialWeek: null, initialWeeks: [], initialRows: [] })
    expect(screen.getByText("No game week with box scores is held yet.")).toBeTruthy()
  })
})
