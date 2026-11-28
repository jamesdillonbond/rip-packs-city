import { describe, it, expect, beforeEach, vi } from "vitest"

// GET /api/fast-break/historic — three states: a failed pool read is a named 500 (never an
// empty pool); nothing synced tonight is `not_synced` (never "no legends"); otherwise the lineup.

let result: { data: any; error: any } = { data: [], error: null }
const filters: Array<[string, any]> = []
vi.mock("@/lib/supabase", () => {
  const q: any = {
    select: () => q,
    eq: (c: string, v: any) => { filters.push([c, v]); return q },
    abortSignal: () => q,
    then: (res: any, rej: any) => Promise.resolve(result).then(res, rej),
  }
  const admin = { from: () => q }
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

beforeEach(() => { signedIn = true; filters.length = 0; result = { data: [], error: null } })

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
})
