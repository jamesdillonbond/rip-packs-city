// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react"

const track = vi.fn()
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => track(...a) }))
import TonightCard, { emptyLine } from "@/components/dashboard/TonightCard"
import type { TonightResponse } from "@/lib/fan-teams/tonight-games"

const player = (n: number) => ({ name: `Player ${n}`, slug: `player-${n}`, moments: n })
const game = (id: string, moments: number, players = [player(1)], state = "upcoming") =>
  ({ gameId: id, away: `A${id}`, home: `H${id}`, tipoffAt: "2026-12-28T03:00:00Z", state, moments, players: moments ? players : [] })

let answers: Array<{ ok: boolean; body?: unknown }> = []
const fetchMock = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  track.mockClear()
  fetchMock.mockReset().mockImplementation(async () => {
    const a = answers.length > 1 ? answers.shift()! : answers[0]
    return { ok: a.ok, json: async () => a.body }
  })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe("TonightCard", () => {
  it("lists the games with the member's Moments, and names the others in one line", async () => {
    answers = [{ ok: true, body: { state: "ok", moments: 10, games: [game("1", 10, [4, 3, 2, 1].map(player)), game("2", 0)] } }]
    render(<TonightCard />)
    await settle()
    expect(screen.getAllByTestId("tonight-game")).toHaveLength(1)
    expect(screen.getByText("10 Moments")).toBeTruthy()
    expect(screen.getByText(/Also today: A2 @ H2/)).toBeTruthy()
    expect(screen.getByText("Player 4").getAttribute("href")).toBe("/nba-top-shot/player/player-4")
    // three names, then the rest on request
    expect(screen.queryByText("Player 1")).toBeNull()
    fireEvent.click(screen.getByText("+1 more"))
    expect(screen.getByText("Player 1")).toBeTruthy()
    expect(track).toHaveBeenCalledWith("tonight-card-shown", { games: 2 })
  })
  it("a long slate shows four games and a button for the rest", async () => {
    answers = [{ ok: true, body: { state: "ok", moments: 6, games: ["1", "2", "3", "4", "5", "6"].map((i) => game(i, 1)) } }]
    render(<TonightCard />)
    await settle()
    expect(screen.getAllByTestId("tonight-game")).toHaveLength(4)
    fireEvent.click(screen.getByText(/Show all 6 games/))
    expect(screen.getAllByTestId("tonight-game")).toHaveLength(6)
  })
  it("the dashboard draws nothing without Moments in play, or on a failed read", async () => {
    for (const a of [{ ok: true, body: { state: "no_games" } }, { ok: true, body: { state: "ok", moments: 0, games: [game("1", 0)] } }, { ok: false }]) {
      answers = [a]
      const { container } = render(<TonightCard />)
      await settle(5_000)
      expect(container.innerHTML).toBe("")
      cleanup()
    }
  })
  it("retries once, then says it could not match them; it never says they own none", async () => {
    answers = [{ ok: false }]
    render(<TonightCard explain />)
    await settle()
    expect(screen.getByRole("status").textContent).toBe("Loading…")
    await settle(5_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByRole("status").textContent).toMatch(/couldn't be matched/)
    expect(screen.getByRole("status").textContent).not.toMatch(/None of your|No NBA games/)
  })
  it("a first read that fails and a second that answers shows the games", async () => {
    answers = [{ ok: false }, { ok: true, body: { state: "ok", moments: 1, games: [game("1", 1, [player(1)], "started")] } }]
    render(<TonightCard />)
    await settle(5_000)
    expect(screen.getByText("Started")).toBeTruthy()
    expect(screen.getByText("1 Moment")).toBeTruthy()
  })
  it("each empty state says its own thing", () => {
    const lines = ([{ state: "unavailable" }, { state: "no_games" }, { state: "no_wallet", games: 1 }, { state: "no_moments", games: 1 }, { state: "ok", games: [], moments: 0 }] as TonightResponse[]).map(emptyLine)
    expect(new Set(lines).size).toBe(5)
    expect(lines[0]).not.toMatch(/No NBA games/)
    expect(lines[3]).not.toMatch(/None of your/)
  })
})
