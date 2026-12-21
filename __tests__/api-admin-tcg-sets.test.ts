import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"

// GET /api/admin/tcg-sets (2026-12-20, internal). Fail closed on auth; a failed read is a 500
// naming which read, never an empty list; ?group= adds the rarity table.

const state: { rpc: Record<string, { data: unknown; error: { message: string } | null }>; calls: string[] } = { rpc: {}, calls: [] }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { rpc: async (fn: string) => { state.calls.push(fn); return state.rpc[fn] ?? { data: [], error: null } } },
}))
import { GET } from "@/app/api/admin/tcg-sets/route"

const SECRET = "admin-test"
const req = (q: string, auth = `Bearer ${SECRET}`) => new NextRequest(`https://t/api/admin/tcg-sets${q}`, { headers: { authorization: auth } })
beforeEach(() => { process.env.RPC_ADMIN_TOKEN = SECRET; state.rpc = {}; state.calls = [] })
afterEach(() => { delete process.env.RPC_ADMIN_TOKEN })

describe("GET /api/admin/tcg-sets", () => {
  it("401s fail-closed", async () => {
    expect((await GET(req("", "Bearer nope"))).status).toBe(401)
  })
  it("rejects an unknown game", async () => {
    expect((await GET(req("?game=magic"))).status).toBe(400)
  })
  it("a failed overview read is a 500 naming it", async () => {
    state.rpc.get_tcg_set_overview = { data: null, error: { message: "timeout" } }
    const res = await GET(req("?game=pokemon"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/^sets: /)
  })
  it("adds rarities only with a numeric group", async () => {
    state.rpc.get_tcg_set_overview = { data: [{ group_id: 1 }], error: null }
    state.rpc.get_tcg_set_rarity_values = { data: [{ rarity: "Rare" }], error: null }
    const a = await (await GET(req("?game=pokemon"))).json()
    expect(a.rarities).toBeNull()
    const b = await (await GET(req("?game=pokemon&group=1"))).json()
    expect(b.rarities).toEqual([{ rarity: "Rare" }])
    const c = await (await GET(req("?game=pokemon&group=1;drop"))).json()
    expect(c.group).toBeNull()
  })
})
