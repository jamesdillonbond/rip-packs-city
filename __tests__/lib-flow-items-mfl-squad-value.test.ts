import { beforeEach, describe, expect, it, vi } from "vitest"

// An MFL squad's value by day (2026-12-24). Pinned: the price list IS the Binder's pricing function, for every
// kind of Player; a day is never written from an incomplete list; a failed read is not "nothing recorded".

const s = vi.hoisted(() => ({ comps: null as unknown, res: { data: [] as unknown, error: null as null | { message: string } }, calls: [] as Array<[string, unknown[]]> }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { from: (t: string) => { const q: Record<string, unknown> = {}; s.calls.push(["from", [t]]); for (const m of ["select", "eq", "order", "limit"]) q[m] = (...a: unknown[]) => { s.calls.push([m, a]); return q }; q.then = (ok: (r: unknown) => unknown) => Promise.resolve(s.res).then(ok); return q } },
}))
vi.mock("@/lib/flow-items/read", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/read")>()), readPlayerComps: () => Promise.resolve(s.comps) }))

import { ageAtMintBand, compValueForPlayer, type CompRow, type PlayerComps } from "@/lib/flow-items/read"
import { pacificDay, readSquadValueDays, recordSquadValues, squadPriceList } from "@/lib/flow-items/mfl-squad-value"

const row = (overall: number, position_group: string | null, mean_usd: number, sales = 5): CompRow => ({ overall, position_group, sales, median_usd: 1, p25_usd: 1, p75_usd: 1, p10_usd: 1, p90_usd: 1, mean_usd, last_sale_at: "t" })
const COMPS: PlayerComps = {
  all: [row(80, "GK", 10), row(80, "DEF", 20, 9), row(70, "MID", 3), row(60, "FWD", 1, 2)],
  nonFresh: [row(80, "GK", 9), row(70, "MID", 2.5)],
  fresh: [row(80, "GK", 40), row(70, "MID", 12)],
  freshByAge: [{ ...row(80, null, 55), age_band: 2 }, { ...row(75, null, 33), age_band: 1 }],
}

beforeEach(() => { s.comps = { ok: true, value: COMPS }; s.res = { data: [], error: null }; s.calls = [] })

describe("squadPriceList", () => {
  it("equals the Binder's own price for every rating, position, freshness and age", () => {
    const list = squadPriceList(COMPS)
    let compared = 0
    for (let overall = 55; overall <= 85; overall++) for (const g of ["GK", "DEF", "MID", "FWD", null]) for (const fresh of [false, true]) for (const age of [null, 16, 18, 19, 21, 22, 24, 25, 27, 28, 35]) {
      const key = `${overall}|${g ?? "-"}|${fresh ? ageAtMintBand(age) ?? 0 : "n"}`
      expect([key, list[key] ?? null]).toEqual([key, compValueForPlayer(COMPS, overall, g, fresh, age)?.mean_usd ?? null])
      compared++
    }
    expect(compared).toBe(31 * 5 * 2 * 11)
    expect(Object.keys(list).length).toBeGreaterThan(20)
  })
  it("prices nothing with fewer than three sales", () => {
    expect(Object.keys(squadPriceList(COMPS)).some((k) => k.startsWith("60|"))).toBe(false)
  })
})

describe("recordSquadValues", () => {
  const db = (data: unknown, error: null | { message: string } = null) => ({ calls: [] as unknown[], rpc(fn: string, a: unknown) { this.calls.push([fn, a]); return Promise.resolve({ data, error }) } })
  const good = { squads: 4414, players: 313_426, priced: 250_000, value_usd: 1 }
  it("writes the Pacific day with the whole price list", async () => {
    const d = db(good)
    expect(await recordSquadValues(d, "2026-12-25T06:30:00Z")).toEqual({ squads: 4414, players: 313_426, priced: 250_000, day: "2026-12-24" })
    expect(d.calls[0]).toEqual(["mfl_squad_values_apply", { p_prices: squadPriceList(COMPS), p_day: "2026-12-24", p_now: "2026-12-25T06:30:00Z" }])
  })
  it("writes nothing when any part of the price list is missing", async () => {
    for (const comps of [{ ok: false, error: "timeout" }, { ok: true, value: { ...COMPS, freshByAge: [] } }, { ok: true, value: { all: [], fresh: [], nonFresh: [], freshByAge: [{ ...row(75, null, 3, 1), age_band: 1 }] } }]) {
      s.comps = comps
      const d = db(good)
      await expect(recordSquadValues(d, "2026-12-24T14:00:00Z")).rejects.toThrow()
      expect(d.calls).toHaveLength(0)
    }
  })
  it("a failed write, no squad, or no priced Player throws", async () => {
    for (const d of [db(null, { message: "statement timeout" }), db({ ...good, squads: 0 }), db({ ...good, priced: 0 }), db(null)]) await expect(recordSquadValues(d, "2026-12-24T14:00:00Z")).rejects.toThrow()
  })
  it("pacificDay is the wall date in Pacific time", () => {
    expect([pacificDay("2026-12-25T07:59:00Z"), pacificDay("2026-12-25T08:00:00Z")]).toEqual(["2026-12-24", "2026-12-25"])
  })
})

describe("readSquadValueDays", () => {
  it("newest first; none recorded is an empty list; an error is a failed read", async () => {
    s.res = { data: [{ day: "2026-12-24", value_usd: "512.40", players: 107, priced: 90 }], error: null }
    expect(await readSquadValueDays("0xa")).toEqual({ ok: true, value: [{ day: "2026-12-24", value_usd: 512.4, players: 107, priced: 90 }] })
    expect(s.calls).toContainEqual(["eq", ["address", "0xa"]])
    expect(s.calls).toContainEqual(["order", ["day", { ascending: false }]])
    s.res = { data: [], error: null }
    expect(await readSquadValueDays("0xa")).toEqual({ ok: true, value: [] })
    s.res = { data: null, error: { message: "down" } }
    expect(await readSquadValueDays("0xa")).toEqual({ ok: false, error: "down" })
  })
})
