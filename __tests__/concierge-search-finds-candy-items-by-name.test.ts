import { describe, it, expect } from "vitest"
import { searchEditionFloorsByName } from "@/lib/concierge/search-edition-floors"

// 2026-12-29: Candy's comics, tickets and collectibles have no player. A search on player_name alone
// answered "Batman" with no editions while 1,005 Batman asks were live.
function fake(rows: Array<Record<string, unknown>>) {
  const filters: string[] = []
  const table = (name: string) => {
    const q: any = {}
    for (const m of ["select", "eq", "in", "order", "limit"]) q[m] = () => q
    q.ilike = (c: string, v: string) => { filters.push(`ilike ${c} ${v}`); return q }
    q.or = (f: string) => { filters.push(`or ${f}`); return q }
    q.then = (ok: (v: unknown) => unknown) => ok({ data: name === "editions" ? rows : [{ edition_id: "e1", fmv_usd: 10, confidence: "LOW" }], error: null })
    return q
  }
  return { client: { from: table, rpc: async () => ({ data: null, error: null }) }, filters }
}
const floors = async () => ({ ok: true as const, floors: new Map([["e1", { ask: 9, buyUrl: null, listedAt: null }]]) })

describe("searchEditionFloorsByName", () => {
  it("finds a Candy comic by its own name and returns that name", async () => {
    const db = fake([{ id: "e1", external_id: "dc:batman", player_name: null, name: "Batman 1", set_name: "Batman (2016-) #1", tier: "RARE" }])
    const g = await searchEditionFloorsByName(db.client, { id: "candy-mlb", label: "Candy MLB" } as any, "u", floors as any, "Batman", 3, "https://t")
    expect(db.filters).toEqual(['or player_name.ilike."*Batman*",name.ilike."*Batman*"'])
    expect(g.results).toHaveLength(1)
    expect(g.results[0]).toMatchObject({ player: null, item: "Batman 1", price: 9 })
  })

  it("leaves a collection whose editions all have players on the player search", async () => {
    const db = fake([{ id: "e1", external_id: "1", player_name: "Patrick Mahomes", name: "x", set_name: "S", tier: "RARE" }])
    const g = await searchEditionFloorsByName(db.client, { id: "nfl-all-day", label: "NFL All Day" } as any, "u", floors as any, "Patrick Mahomes", 3, "https://t")
    expect(db.filters).toEqual(["ilike player_name %Patrick Mahomes%"])
    expect(g.results[0]).not.toHaveProperty("item")
  })
})
