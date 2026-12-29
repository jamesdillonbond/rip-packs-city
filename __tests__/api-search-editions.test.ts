import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/search-editions. Cookie-auth gated via
// getCurrentUser (null → 401 "Authentication required"). Then a query guard:
// q missing or <2 chars → {ok:true, editions:[]} without a DB hit. Happy path:
// authed + q>=2 → supabaseAdmin editions search mapped to the response shape.

const state: { user: any; result: any; or: string[]; rpc: (name: string, args: any) => any } = { user: null, result: { data: [], error: null }, or: [], rpc: () => ({ data: [], error: null }) }

vi.mock("@/lib/supabase", () => {
  const b: any = {
    select: () => b,
    or: (f: string) => { state.or.push(f); return b },
    not: () => b,
    order: () => b,
    limit: () => b,
    then: (resolve: any) => resolve(typeof state.result === "function" ? state.result(state.or.at(-1)) : state.result),
  }
  const admin: any = { from: () => b, rpc: async (n: string, a: any) => state.rpc(n, a) }
  return { supabaseAdmin: admin }
})

vi.mock("@/lib/auth/supabase-server", () => ({
  getCurrentUser: async () => state.user,
}))

import { GET } from "@/app/api/search-editions/route"

const req = (url: string) => ({ nextUrl: new URL(url) }) as any

beforeEach(() => {
  state.user = null
  state.result = { data: [], error: null }
  state.or = []
  state.rpc = () => ({ data: [], error: null })
})

describe("GET /api/search-editions", () => {
  it("401s when unauthenticated", async () => {
    state.user = null
    const res = await GET(req("https://t/api/search-editions?q=lebron"))
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe("Authentication required")
  })

  it("returns empty editions when q is missing or too short", async () => {
    state.user = { id: "u1" }
    const res = await GET(req("https://t/api/search-editions?q=a"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.editions).toEqual([])
  })

  it("500s on a query error", async () => {
    state.user = { id: "u1" }
    state.result = { data: null, error: { message: "db down" } }
    const res = await GET(req("https://t/api/search-editions?q=lebron"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("db down")
  })

  it("maps rows to the edition search shape for an authed user", async () => {
    state.user = { id: "u1" }
    state.result = {
      data: [{ id: "e1", external_id: "73:2785", player_name: "LeBron", set_name: "Base", collection_id: "c1" }],
      error: null,
    }
    const res = await GET(req("https://t/api/search-editions?q=lebron&limit=5"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.editions[0]).toEqual({
      edition_id: "e1",
      edition_key: "73:2785",
      player_name: "LeBron",
      set_name: "Base",
      collection_id: "c1",
      tier: null,
      printing: null,
      mint: null,
    })
  })

  it("finds and names an item that has no player, and says which printing it is", async () => {
    state.user = { id: "u1" }
    state.result = { data: [{ id: "e2", external_id: "c:catwoman:rare", player_name: null, name: "Catwoman The Legacy Cowl 1", set_name: "Catwoman: The Legacy Cowl #1", tier: "RARE", subedition_name: null, circulation_count: 250, collection_id: "c2" }], error: null }
    const body = await (await GET(req("https://t/api/search-editions?q=catwoman"))).json()
    expect(state.or[0]).toContain(",name.ilike.%catwoman%")
    expect(body.editions[0]).toMatchObject({ player_name: "Catwoman The Legacy Cowl 1", tier: "RARE", mint: 250 })
  })

  it("retries a name typed without its accent", async () => {
    state.user = { id: "u1" }
    state.result = (f: string) => ({ data: f.includes("Dončić") ? [{ id: "e3", external_id: "1:2", player_name: "Luka Dončić", set_name: "Base", collection_id: "c1" }] : [], error: null })
    state.rpc = (n) => (n === "resolve_player_name" ? { data: { status: "one", query: "q", query_slug: "q", namesakes: [], player: { id: "p", name: "Luka Dončić", slug: "s", labels: ["Luka Dončić"] }, relations: [] }, error: null } : { data: [], error: null })
    const body = await (await GET(req("https://t/api/search-editions?q=luka%20doncic"))).json()
    expect(state.or).toHaveLength(2)
    expect(body.editions[0].player_name).toBe("Luka Dončić")
  })
})
