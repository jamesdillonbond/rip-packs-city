import { describe, it, expect, vi } from "vitest"

// Route integration test for GET /api/sets-db (generic DB-driven sets endpoint).
// Two pre-DB guards: 400 "wallet required" (no ?wallet) and 400 "Unknown
// collection" (slug not in COLLECTION_UUID_MAP). Past those it reads editions /
// sets / wallet_moments_cache via a chained supabaseAdmin builder — mocked here
// to return empty result sets, so the happy path yields zero sets.

const rows: { data: any; error: any } = { data: [], error: null }
const byTable: Record<string, any[]> = {}

vi.mock("@/lib/supabase", () => {
  const b: any = {
    select: () => b,
    eq: () => b,
    not: () => b,
    limit: () => b,
    order: () => b,
    range: () => b,
    then: (resolve: any) => resolve(rows),
  }
  const tb = (t: string): any => {
    const x: any = { then: (resolve: any) => resolve({ data: byTable[t], error: null }) }
    for (const m of ["select", "eq", "not", "limit", "order", "range", "in"]) x[m] = () => x
    return x
  }
  // Re-pinned 2026-11-14: the empty-tables premise is an INDEXED wallet that holds
  // nothing — the wmc_clean_walks existence read finds a row.
  const walks: any = { ...b, then: (resolve: any) => resolve({ data: [{ wallet_address: "0x0000000000000abc" }], error: null }) }
  walks.select = () => walks; walks.eq = () => walks; walks.limit = () => walks
  return { supabaseAdmin: { from: (t: string) => (t === "wmc_clean_walks" ? walks : t in byTable ? { ...b, select: () => tb(t) } : b) } }
})

import { GET } from "@/app/api/sets-db/route"

const req = (url: string) => ({ nextUrl: new URL(url) }) as any

describe("GET /api/sets-db", () => {
  it("400s without a wallet param", async () => {
    const res = await GET(req("https://t/api/sets-db?collection=nba-top-shot"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("wallet required")
  })

  it("400s for an unknown collection slug", async () => {
    const res = await GET(req("https://t/api/sets-db?wallet=0x0000000000000abc&collection=bogus"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Unknown collection")
  })

  it("400s on an Object.prototype key (bare map[key] resolved it to a function)", async () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const res = await GET(req(`https://t/api/sets-db?wallet=0x0000000000000abc&collection=${key}`))
      expect(res.status, key).toBe(400)
    }
  })

  it("returns an empty sets payload when the tables are empty", async () => {
    const res = await GET(req("https://t/api/sets-db?wallet=0x0000000000000ABC&collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.wallet).toBe("0x0000000000000abc") // lower-cased by the handler
    expect(body.totalSets).toBe(0)
    expect(body.sets).toEqual([])
  })

  it("names a missing piece the way it names a held one, so a comic is not listed as a dash", async () => {
    byTable.editions = [
      { id: "e1", set_id: "s1", set_name: "Holiday Comics", name: "Holiday Comic 1", player_name: null, team_name: null, play_type: null, tier: "RARE", thumbnail_url: null, external_id: "1:1" },
      { id: "e2", set_id: "s1", set_name: "Holiday Comics", name: "Holiday Comic 2", player_name: null, team_name: null, play_type: null, tier: "RARE", thumbnail_url: null, external_id: "1:2" },
    ]
    byTable.sets = [{ id: "s1", name: "Holiday Comics" }]
    byTable.wallet_moments_cache = [{ moment_id: "9", edition_key: "1:1", serial_number: 4, is_locked: false }]
    try {
      const body = await (await GET(req("https://t/api/sets-db?wallet=0x0000000000000abc&collection=nba-top-shot"))).json()
      expect(body.sets).toHaveLength(1)
      expect(body.sets[0].owned.map((p: any) => p.playerName)).toEqual(["Holiday Comic 1"])
      expect(body.sets[0].missing.map((p: any) => p.playerName)).toEqual(["Holiday Comic 2"])
    } finally {
      for (const k of Object.keys(byTable)) delete byTable[k]
    }
  })
})
