import { describe, it, expect } from "vitest"
import { parseCandySetRank, readCandySetRanks } from "@/lib/candy/set-ranks"

const row = (over: Record<string, unknown> = {}) => ({ set_id: "s1", set_name: "2026 MLB Base Series ICONs", players: 100, owned_players: 98, rank: 4, holders: 542, counted_at: "2026-12-11T11:23:00Z", ...over })
const db = (data: unknown, error: { message?: string } | null = null) => ({ rpc: async () => ({ data, error }) })

describe("parseCandySetRank", () => {
  it("parses a row", () => {
    expect(parseCandySetRank(row())).toEqual({ setId: "s1", setName: "2026 MLB Base Series ICONs", players: 100, ownedPlayers: 98, rank: 4, holders: 542, countedAt: "2026-12-11T11:23:00Z" })
    expect(parseCandySetRank(row({ players: "100", rank: "4" }))?.rank).toBe(4)
  })
  it.each([
    ["rank 0", { rank: 0 }],
    ["rank above holders", { rank: 543 }],
    ["more players held than the set has", { owned_players: 101 }],
    ["no players held", { owned_players: 0 }],
    ["missing set id", { set_id: null }],
    ["bad date", { counted_at: "yesterday" }],
    ["fractional rank", { rank: 1.5 }],
  ])("rejects %s", (_l, over) => {
    expect(parseCandySetRank(row(over))).toBeNull()
  })
  it("rejects non-objects", () => {
    expect(parseCandySetRank(null)).toBeNull()
    expect(parseCandySetRank("x")).toBeNull()
  })
})

describe("readCandySetRanks", () => {
  it("maps ranks by set id", async () => {
    const r = await readCandySetRanks(db([row(), row({ set_id: "s2" })]), "Abc")
    expect(r.ok).toBe(true)
    if (r.ok) expect([...r.ranks.keys()]).toEqual(["s1", "s2"])
  })
  it("passes the wallet verbatim", async () => {
    let seen: unknown = null
    await readCandySetRanks({ rpc: async (_f, a) => { seen = a; return { data: [], error: null } } }, "1BWutmTvYPwDtmw9")
    expect(seen).toEqual({ p_wallet: "1BWutmTvYPwDtmw9" })
  })
  it("an error, a non-array, a clamped page, a bad row or a throw is a failed read — never an empty one", async () => {
    expect((await readCandySetRanks(db(null, { message: "x" }), "w")).ok).toBe(false)
    expect((await readCandySetRanks(db({}), "w")).ok).toBe(false)
    expect((await readCandySetRanks(db(Array.from({ length: 1000 }, () => row())), "w")).ok).toBe(false)
    expect((await readCandySetRanks(db([row({ rank: -1 })]), "w")).ok).toBe(false)
    expect((await readCandySetRanks({ rpc: () => { throw new Error("t") } }, "w")).ok).toBe(false)
  })
  it("no rows is an ok, empty read", async () => {
    const r = await readCandySetRanks(db([]), "w")
    expect(r.ok && r.ranks.size === 0).toBe(true)
  })
})
