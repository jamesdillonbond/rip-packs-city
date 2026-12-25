import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/rtr/picks/today. Public, unauthenticated.
// The route delegates entirely to pickTonightsBest(supabaseAdmin, ...); we mock
// that lib seam to pin both branches: no fresh odds → picks:[] +
// message:"no_fresh_odds", and a top pick → a single-element picks array.

const state: { top: any; fail: any } = { top: null, fail: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/rtr-picks", () => ({
  pickTonightsBest: async () => {
    if (state.fail) throw state.fail
    return state.top
  },
}))

import { GET } from "@/app/api/rtr/picks/today/route"

beforeEach(() => {
  state.top = null
  state.fail = null
})

describe("GET /api/rtr/picks/today", () => {
  it("returns the no_fresh_odds fallback when there is no pick", async () => {
    state.top = null
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.picks).toEqual([])
    expect(body.message).toBe("no_fresh_odds")
  })

  it("returns a single recommended pick when one exists", async () => {
    state.top = {
      gameId: "g1",
      homeTeam: "POR",
      awayTeam: "LAL",
      recommendedSide: "home_ml",
      impliedProbability: 0.62,
      rationale: "Home favorite POR over LAL at 62% implied probability",
      homeML: -150,
      awayML: 130,
      tipoffAt: "2026-07-12T02:00:00Z",
      bookmaker: "draftkings",
      oddsLastSyncedAt: "2026-07-12T00:00:00Z",
    }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.picks).toHaveLength(1)
    expect(body.picks[0]).toMatchObject({ gameId: "g1", recommendedSide: "home_ml", impliedProbability: 0.62 })
  })

  // 2026-12-24: the page's "couldn't be loaded" branch keys on a non-200. A failed read
  // used to be the same 200 as a quiet slate, so that branch could not be reached.
  it("a failed read is not answered as a quiet slate", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {})
    state.fail = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" })
    const res = await GET()
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).not.toContain("no_fresh_odds")
    expect(text).not.toContain("No game odds")
    const body = JSON.parse(text)
    expect(body.picks).toBeUndefined()
    expect(body.retryable).toBe(true)
    // The driver's words stay in the log, not in the answer.
    expect(text).not.toContain("canceling statement")
    quiet.mockRestore()
  })

  it("a failure that is not a timeout is still not a quiet slate", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {})
    state.fail = new Error("relation nba_games does not exist")
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.text()).not.toContain("no_fresh_odds")
    quiet.mockRestore()
  })

  it("exports a GET function", () => {
    expect(typeof GET).toBe("function")
  })
})
