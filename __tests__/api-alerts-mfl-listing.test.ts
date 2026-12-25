import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

// /api/alerts/mfl-listing (2026-12-24). Pins: 401 signed out; owner_key is the SESSION id; the marker comes from the
// listings the page can already show, never from the clock; a failed read is an error; writes are owner-scoped.
const h = vi.hoisted(() => {
  const s: any = { tables: {}, rpc: {}, eq: [], inserted: null, updated: null, rpcArgs: [] }
  const make = (table: string) => {
    let write = false
    const b: any = {
      select: () => b, eq: (...a: any[]) => { s.eq.push([table, ...a]); return b },
      delete: () => { write = true; return b },
      update: (r: any) => { write = true; s.updated = r; return b },
      insert: (r: any) => { write = true; s.inserted = r; return b },
      then: (ok: any) => ok(s.tables[write ? `${table}:write` : table] ?? { data: [], error: null }),
    }
    return b
  }
  return { s, sb: { from: (t: string) => make(t), rpc: (fn: string, a: any) => { s.rpcArgs.push([fn, a]); return Promise.resolve(s.rpc[fn]) } }, targets: vi.fn() }
})
const auth: { user: any } = { user: null }
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: h.sb }))
vi.mock("@/lib/alerts", () => ({ getOwnerChannelTargets: (...a: any[]) => h.targets(...a) }))
vi.mock("@/lib/auth/supabase-server", () => ({ requireUser: async () => { if (!auth.user) throw new Response("{}", { status: 401 }); return auth.user } }))
import { DELETE, GET, PATCH, POST } from "@/app/api/alerts/mfl-listing/route"

const ID = "11111111-2222-4333-8444-555555555555"
const THROUGH = "2026-12-25T00:20:07.399068+00:00"
const req = (method: string, body?: any, qs = "") => new NextRequest(`https://t/api/alerts/mfl-listing${qs}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })

beforeEach(() => {
  auth.user = { id: "user-1" }
  Object.assign(h.s, {
    tables: { mfl_listing_alerts: { data: [], error: null }, "mfl_listing_alerts:write": { data: [{ id: ID }], error: null } },
    rpc: { get_mfl_listing_matches: { data: { count: 3, seen_through: THROUGH, listings: [] }, error: null }, get_mfl_listing_alerts: { data: [], error: null } },
    eq: [], inserted: null, updated: null, rpcArgs: [],
  })
  h.targets.mockReset()
  h.targets.mockResolvedValue([{ channel: "email" }])
})

describe("/api/alerts/mfl-listing", () => {
  it("401s signed out on every verb", async () => {
    auth.user = null
    for (const r of [GET(), POST(req("POST", { max_price: 5 })), PATCH(req("PATCH", { id: ID, active: true })), DELETE(req("DELETE", undefined, `?id=${ID}`))]) expect((await r).status).toBe(401)
  })
  it("GET reads the session's own; a failed read is an error and an unknown channel count is null", async () => {
    h.targets.mockRejectedValue(new Error("x"))
    expect(await (await GET()).json()).toEqual({ alerts: [], channels: null })
    expect(h.s.rpcArgs[0]).toEqual(["get_mfl_listing_alerts", { p_owner: "user-1" }])
    h.s.rpc.get_mfl_listing_alerts = { data: null, error: { message: "down" } }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
  })
  it("POST starts from the newest listing already shown, for the session's user", async () => {
    const r = await POST(req("POST", { position: "ST", min_overall: "70", max_price: "5", owner_key: "someone-else" }))
    expect(await r.json()).toEqual({ ok: true, id: ID, open_now: 3 })
    expect(h.s.inserted).toEqual({ owner_key: "user-1", position: "ST", min_overall: 70, max_overall: null, max_age: null, max_price: 5, told_through: THROUGH })
  })
  it("POST refuses a bad ask, a duplicate and a twenty-first; a failed marker writes nothing", async () => {
    expect((await POST(req("POST", {}))).status).toBe(400)
    const same = { position: null, min_overall: null, max_overall: null, max_age: null, max_price: "5.00" }
    h.s.tables.mfl_listing_alerts.data = [same]
    expect((await POST(req("POST", { max_price: 5 }))).status).toBe(409)
    h.s.tables.mfl_listing_alerts.data = Array.from({ length: 20 }, (_, i) => ({ ...same, max_price: i + 10 }))
    expect((await POST(req("POST", { max_price: 5 }))).status).toBe(409)
    h.s.tables.mfl_listing_alerts.data = []
    h.s.rpc.get_mfl_listing_matches = { data: { count: 0, seen_through: null }, error: null }
    expect((await POST(req("POST", { max_price: 5 }))).status).toBeGreaterThanOrEqual(500)
    expect(h.s.inserted).toBeNull()
  })
  it("PATCH resumes from now-shown, pausing keeps the marker, and both verbs are owner-scoped", async () => {
    await PATCH(req("PATCH", { id: ID, active: true }))
    expect(h.s.updated).toMatchObject({ active: true, told_through: THROUGH })
    await PATCH(req("PATCH", { id: ID, active: false }))
    expect(h.s.updated).not.toHaveProperty("told_through")
    h.s.tables["mfl_listing_alerts:write"] = { data: [], error: null }
    expect((await PATCH(req("PATCH", { id: ID, active: false }))).status).toBe(404)
    expect((await DELETE(req("DELETE", undefined, `?id=${ID}`))).status).toBe(404)
    expect(h.s.eq.filter((e: any[]) => e[1] === "owner_key" && e[2] === "user-1")).toHaveLength(4)
  })
})
