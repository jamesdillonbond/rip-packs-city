// 2026-12-29: 7 of the 12 rows in the Lakers' squeeze list were 1-of-1s, which are 0 % or 100 % squeezed by arithmetic.
import { beforeEach, describe, expect, it, vi } from "vitest"

const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => rpc(...a) } }))

import { GET } from "@/app/api/entity/team-squeeze/route"
import { TEAM_SQUEEZE_READ_ROWS, rankedTeamSqueeze } from "@/lib/entity/team-squeeze-rank"

const ed = (slug: string, circulation: number | null) => ({ route_slug: slug, circulation })
const get = (q: string) => GET(new Request(`https://t/api/entity/team-squeeze?collection=nba-top-shot&slug=los-angeles-lakers${q}`))

describe("team squeeze", () => {
  beforeEach(() => { rpc.mockReset() })

  it("drops 1-of-1s, keeps the order and an unknown mint, then takes the limit", () => {
    const rows = [ed("a", 1), ed("b", 5), ed("c", 1), ed("d", null), ed("e", 99)]
    expect(rankedTeamSqueeze(rows, 2).map((r) => r.route_slug)).toEqual(["b", "d"])
    expect(rankedTeamSqueeze([ed("a", 1)], 12)).toEqual([])
  })

  it("the route reads past the 1-of-1s, so the list still fills", async () => {
    rpc.mockResolvedValue({ data: [ed("a", 1), ed("b", 1), ed("c", 10), ed("d", 25), ed("e", 99)], error: null })
    const res = await get("&limit=2")
    expect(await res.json()).toEqual([ed("c", 10), ed("d", 25)])
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_limit: TEAM_SQUEEZE_READ_ROWS })
  })

  it("a failed read is an error, never an empty list", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } })
    expect((await get("")).status).toBeGreaterThanOrEqual(500)
  })
})
