import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"

// Physical cards on a public profile (2026-12-24). Off until the collector says so; a failed read is an error status,
// never "off" and never "shown: false"; a save that returned no row is never "saved"; nothing private in the answer.

const reply: Record<string, { data: unknown; error: unknown }> = {}
const calls: Array<{ table: string; op: string; args: unknown[] }> = []
const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const op of ["select", "eq", "ilike", "limit", "upsert"]) q[op] = (...args: unknown[]) => { calls.push({ table, op, args }); return q }
      q.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(reply[table]).then(ok, no)
      return q
    },
  },
}))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
const me = { id: ME as string | null }
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!me.id) throw new Response("{}", { status: 401 })
    return { id: me.id }
  },
}))
const boom = { data: null, error: { message: "boom", code: "XX000" } }
const section = { show_value: false, copies: 3, cards: 2, sets: 1, slabs: 0, value_usd: null, unpriced_copies: null, top_cards: [], top_slabs: [] }

beforeEach(() => {
  process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME; me.id = ME; calls.length = 0; rpc.mockReset()
  reply.physical_profile_settings = { data: [], error: null }
  reply.profile_bio = { data: [{ username: "trev", user_id: ME }], error: null }
})
afterEach(() => { delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS })

const own = () => import("@/app/api/physical/profile-section/route")
const put = async (b: unknown) => (await own()).PUT(new NextRequest("https://x.test/a", { method: "PUT", body: typeof b === "string" ? b : JSON.stringify(b) }))
const pub = async (username: string) => (await import("@/app/api/public/profile/[username]/physical/route")).GET(new Request("https://x.test/a"), { params: Promise.resolve({ username }) })

describe("the collector's own setting", () => {
  it("signed out → 401, outside the preview → 404, and nothing is read", async () => {
    me.id = null
    expect((await (await own()).GET()).status).toBe(401)
    me.id = "33a80b32-393f-4c14-87eb-b89017e65c5e"
    expect((await (await own()).GET()).status).toBe(404)
    expect((await put({ visibility: "cards" })).status).toBe(404)
    expect(calls).toEqual([])
  })
  it("no row is off; a failed read of either half is an error, never off", async () => {
    expect(await (await (await own()).GET()).json()).toEqual({ visibility: "off", username: "trev" })
    for (const t of ["physical_profile_settings", "profile_bio"]) {
      const was = reply[t]
      reply[t] = boom
      const r = await (await own()).GET()
      expect(r.status).toBeGreaterThanOrEqual(500)
      expect(await r.json()).not.toHaveProperty("visibility")
      reply[t] = was
    }
  })
  it("saves only the three choices, for the caller, and only a returned row counts as saved", async () => {
    for (const bad of [{ visibility: "public" }, {}, null, "not json"]) expect((await put(bad)).status).toBe(400)
    expect(calls).toEqual([])
    reply.physical_profile_settings = { data: [{ visibility: "value" }], error: null }
    expect(await (await put({ visibility: "value", user_id: "someone-else" })).json()).toEqual({ visibility: "value" })
    expect(calls.find((c) => c.op === "upsert")!.args[0]).toMatchObject({ user_id: ME, visibility: "value" })
    for (const lost of [{ data: [], error: null }, { data: [{ visibility: "off" }], error: null }, boom]) {
      reply.physical_profile_settings = lost
      expect((await put({ visibility: "value" })).status).toBeGreaterThanOrEqual(500)
    }
  })
})

describe("the public read", () => {
  const body = async (u: string) => { const r = await pub(u); return { status: r.status, cache: r.headers.get("cache-control"), json: await r.json() } }
  it("switch off, unknown name, owner outside the preview and not opted in all give the same answer", async () => {
    const same = { status: 200, cache: "public, max-age=0, s-maxage=60", json: { shown: false } }
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await body("trev")).toEqual(same)
    reply.profile_bio = { data: [], error: null }
    expect(await body("nobody")).toEqual(same)
    rpc.mockClear()
    reply.profile_bio = { data: [{ user_id: "33a80b32-393f-4c14-87eb-b89017e65c5e" }], error: null }
    expect(await body("other")).toEqual(same)
    delete process.env.PHYSICAL_SCAN
    expect(await body("trev")).toEqual(same)
    expect(rpc).not.toHaveBeenCalled()
  })
  it("returns the section, held no longer than a minute, with no id in it", async () => {
    rpc.mockResolvedValue({ data: section, error: null })
    const r = await body(" Trev ")
    expect(r.json).toEqual({ shown: true, ...section })
    expect(r.cache).toBe("public, max-age=0, s-maxage=60")
    expect(JSON.stringify(r.json)).not.toContain(ME)
    expect(rpc).toHaveBeenCalledWith("get_public_physical_cards", { p_user_id: ME })
  })
  it("a failed or misshapen read is an error status, never shown: false", async () => {
    for (const bad of [boom, { data: { show_value: true }, error: null }]) {
      rpc.mockResolvedValue(bad)
      const r = await body("trev")
      expect(r.status).toBeGreaterThanOrEqual(500)
      expect(r.json).not.toHaveProperty("shown")
    }
    reply.profile_bio = boom
    expect((await body("trev")).status).toBeGreaterThanOrEqual(500)
  })
})
