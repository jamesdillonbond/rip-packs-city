import { describe, it, expect, beforeEach, vi } from "vitest"
import { HISTORIC_UNSHOWN_PER_LEGEND } from "@/lib/fast-break/historic"

// GET /api/fast-break/historic — three states: a failed pool read is a named 500 (never an
// empty pool); nothing synced tonight is `not_synced` (never "no legends"); otherwise the lineup.

let result: { data: any; error: any } = { data: [], error: null }
let hist: { data: any; error: any } = { data: [], error: null }
let results: { data: any; error: any } = { data: [], error: null }
let sched: { data: any; error: any } = { data: [], error: null }
const filters: Array<[string, any]> = []
vi.mock("@/lib/supabase", () => {
  const q: any = {
    select: () => q,
    eq: (c: string, v: any) => { filters.push([c, v]); return q },
    in: () => { q._hist = true; return q },
    not: () => q,
    gte: () => q,
    lte: () => q,
    order: () => q,
    limit: () => q,
    abortSignal: () => q,
    then: (res: any, rej: any) => {
      const r = q._table === "fast_break_historic_results" ? results : q._table === "fast_break_historic_schedule" ? sched : q._hist ? hist : result
      q._hist = false
      return Promise.resolve(r).then(res, rej)
    },
  }
  const admin = { from: (t: string) => { q._table = t; return q } }
  return { supabaseAdmin: admin, supabase: admin }
})
let signedIn = true
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!signedIn) throw new Response("{}", { status: 401 })
    return { id: "u1" }
  },
}))

import { GET } from "@/app/api/fast-break/historic/route"

const row = (name: string, rp: number, pts: number, inLineup = false, extra: Record<string, unknown> = {}) => ({
  player_name: name, rp, pts, reb: 5, ast: 3, stl: inLineup ? null : 1, blk: inLineup ? null : 1,
  in_lineup: inLineup, base_rp: null, discount_pct: null, started: null,
  contest_id: "run-fb-historic-x", captured_at: "2026-11-28T20:00:00Z", ...extra,
})

beforeEach(() => { signedIn = true; filters.length = 0; result = { data: [], error: null }; hist = { data: [], error: null }; results = { data: [], error: null }; sched = { data: [], error: null }; vi.useRealTimers() })

describe("GET /api/fast-break/historic", () => {
  it("401s signed out", async () => {
    signedIn = false
    expect((await GET()).status).toBe(401)
  })

  it("names a failed read instead of rendering an empty pool", async () => {
    result = { data: null, error: { message: "timeout" } }
    const res = await GET()
    expect(res.status).toBe(500)
    expect((await res.json()).dataStatus).toBeUndefined()
  })

  it("says not_synced, not 'no legends', when nothing is synced tonight", async () => {
    const body = await (await GET()).json()
    expect(body.dataStatus).toBe("not_synced")
    expect(body.lineup).toBeUndefined()
    expect(filters).toContainEqual(["user_id", "u1"])
  })

  it("returns the best lineup under 350 and the saved lineup as a lower bound", async () => {
    result = { data: [row("A A", 80, 30, true), row("B B", 70, 25), row("C C", 70, 24), row("D D", 60, 20), row("E E", 60, 19), row("F F", 60, 10)], error: null }
    const body = await (await GET()).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.lineup.players).toHaveLength(5)
    expect(body.lineup.rpUsed).toBeLessThanOrEqual(350)
    expect(body.poolSize).toBe(6)
    expect(body.saved.players.map((p: any) => p.name)).toEqual(["A A"])
    expect(body.saved.isLowerBound).toBe(true)
  })

  it("leaves out a legend whose game started, and says the started state is unknown for an old sync", async () => {
    result = { data: [row("Gone Early", 60, 60, false, { started: true }), row("B B", 70, 25, false, { started: false }), row("C C", 70, 24, false, { started: false }), row("D D", 60, 20, false, { started: false }), row("E E", 60, 19, false, { started: false }), row("F F", 60, 10, false, { started: false })], error: null }
    const body = await (await GET()).json()
    expect(body.lineup.players.map((p: any) => p.name)).not.toContain("Gone Early")
    expect(body.startedKnown).toBe(true)
    expect(body.startedCount).toBe(1)
    result = { data: [row("A A", 80, 30), row("B B", 70, 25), row("C C", 70, 24), row("D D", 60, 20), row("E E", 60, 19)], error: null }
    expect((await (await GET()).json()).startedKnown).toBe(false)
  })

  it("fills a lineup legend's missing steals/blocks from an earlier sync that read him as a card", async () => {
    result = { data: [row("A A", 80, 30, true), row("B B", 70, 25), row("C C", 70, 24), row("D D", 60, 20), row("E E", 60, 19)], error: null }
    hist = { data: [{ player_name: "A A", stl: 2.2, blk: 0.2, captured_at: "2026-11-20T00:00:00Z" }], error: null }
    const body = await (await GET()).json()
    const a = body.lineup.players.find((p: any) => p.name === "A A")
    expect(a.stl).toBe(2.2)
    expect(a.fbpIsLowerBound).toBe(false)
    expect(body.saved.isLowerBound).toBe(false)
  })

  it("keeps the lower bound when the fill read fails — never a fabricated zero", async () => {
    result = { data: [row("A A", 80, 30, true), row("B B", 70, 25), row("C C", 70, 24), row("D D", 60, 20), row("E E", 60, 19)], error: null }
    hist = { data: null, error: { message: "timeout" } }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.lineup.players.find((p: any) => p.name === "A A").fbpIsLowerBound).toBe(true)
  })

  it("scores finished nights against the projection from THAT night's synced cards, even when tonight is not synced", async () => {
    results = { data: [{ game_date: "2026-11-27", rank: 207, points: 208.5, winner_points: 250, best_possible: 260, legends: [{ name: "A A", points: 40 }, { name: "Ghost", points: 30 }] }], error: null }
    hist = { data: [row("A A", 80, 30, false, { game_date: "2026-11-27" })], error: null }
    const body = await (await GET()).json()
    expect(body.dataStatus).toBe("not_synced")
    expect(body.trackRecordFailed).toBe(false)
    const n = body.trackRecord[0]
    expect(n).toMatchObject({ date: "2026-11-27", rank: 207, points: 208.5, winnerPoints: 250, bestPossible: 260 })
    // A A: 30 + 5 + 2·3 + 3 + 3 = 47 card avg, plus his expected bonus, plus the measured unshown term
    // (-4.3, 2027-01-01; re-pinned from ">= 47"); "Ghost" had no synced card → projection is a floor.
    expect(n.legends[0].projected).toBeGreaterThanOrEqual(47 + HISTORIC_UNSHOWN_PER_LEGEND)
    expect(n.legends[0].projected).toBeLessThan(47)
    expect(n.legends[1].projected).toBeNull()
    expect(n.projectedIsLowerBound).toBe(true)
  })

  it("names a failed results read instead of showing no finished nights, and keeps tonight's lineup", async () => {
    result = { data: [row("A A", 80, 30), row("B B", 70, 25), row("C C", 70, 24), row("D D", 60, 20), row("E E", 60, 19)], error: null }
    results = { data: null, error: { message: "timeout" } }
    const body = await (await GET()).json()
    expect(body.dataStatus).toBe("ok")
    expect(body.trackRecordFailed).toBe(true)
    expect(body.trackRecord).toEqual([])
  })

  describe("no Historic slate tonight (2026-12-05: the strip jumped Thu Dec 3 → Sun Dec 6)", () => {
    const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] })

    it("says there is no slate tonight, and names the next one, when the strip skips tonight", async () => {
      at("2026-12-05T23:55:00Z")
      sched = { data: [{ game_date: "2026-12-03" }, { game_date: "2026-12-06" }, { game_date: "2026-12-07" }], error: null }
      const body = await (await GET()).json()
      expect(body.dataStatus).toBe("not_synced")
      expect(body.slateTonight).toBe(false)
      expect(body.nextSlate).toBe("2026-12-06")
    })

    it("says a slate exists when the strip lists tonight", async () => {
      at("2026-12-06T23:55:00Z")
      sched = { data: [{ game_date: "2026-12-03" }, { game_date: "2026-12-06" }], error: null }
      expect((await (await GET()).json()).slateTonight).toBe(true)
    })

    it("never claims 'no slate' on a failed schedule read, or with no strip on both sides of tonight", async () => {
      at("2026-12-05T23:55:00Z")
      sched = { data: null, error: { message: "timeout" } }
      let body = await (await GET()).json()
      expect(body.dataStatus).toBe("not_synced")
      expect(body.slateTonight).toBeNull()
      sched = { data: [{ game_date: "2026-12-06" }], error: null }
      body = await (await GET()).json()
      expect(body.slateTonight).toBeNull()
      sched = { data: [], error: null }
      expect((await (await GET()).json()).slateTonight).toBeNull()
    })
  })
})
