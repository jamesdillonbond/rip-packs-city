import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

// /api/alerts/mfl-squad (2026-12-24). Pins: 401 signed out; owner_key is the SESSION id; only a wallet the CALLER
// saved can carry an alert; turning on or resuming starts from now, changing how often keeps the marker; a failed
// read is an error, never an empty list; an unknown channel count is null, never 0; PATCH / DELETE are owner-scoped.

const h = vi.hoisted(() => {
  const s: any = { tables: {}, eq: [], upserted: null, updated: null }
  const make = (table: string) => {
    let write = false
    const b: any = {
      select: () => b, order: () => b, in: (...a: any[]) => { s.eq.push([table, "in", ...a]); return b },
      eq: (...a: any[]) => { s.eq.push([table, ...a]); return b },
      delete: () => { write = true; return b },
      update: (r: any) => { write = true; s.updated = r; return b },
      upsert: (r: any, o: any) => { write = true; s.upserted = { r, o }; return b },
      then: (ok: any) => ok(s.tables[write ? `${table}:write` : table] ?? { data: [], error: null }),
    }
    return b
  }
  return { s, sb: { from: (t: string) => make(t) }, targets: vi.fn() }
})
const auth: { user: any } = { user: null }
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: h.sb }))
vi.mock("@/lib/alerts", () => ({ getOwnerChannelTargets: (...a: any[]) => h.targets(...a) }))
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!auth.user) throw new Response("{}", { status: 401 })
    return auth.user
  },
}))
import { DELETE, GET, PATCH, POST } from "@/app/api/alerts/mfl-squad/route"

const ID = "11111111-2222-4333-8444-555555555555"
const W = "0x100eaccd89365a06"
const req = (method: string, body?: any, qs = "") => new NextRequest(`https://t/api/alerts/mfl-squad${qs}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
const saved = (wallet_addr: string, o: object = {}) => ({ wallet_addr, username: "trev", display_name: null, nickname: null, cached_moment_count: 1, ...o })

beforeEach(() => {
  auth.user = { id: "user-1" }
  Object.assign(h.s, { tables: { saved_wallets: { data: [saved(W.toUpperCase().replace("0X", "0x")), saved(W, { nickname: "Main" }), saved("7Np41oeYqPefeNQEHSv1UDhYrehxin3NStELsSKCT4K2")], error: null } }, eq: [], upserted: null, updated: null })
  h.targets.mockReset()
  h.targets.mockResolvedValue([{ channel: "email" }])
})

describe("/api/alerts/mfl-squad", () => {
  it("401s signed out on every verb", async () => {
    auth.user = null
    for (const r of [GET(), POST(req("POST", { wallet_addr: W })), PATCH(req("PATCH", { id: ID, active: true })), DELETE(req("DELETE", undefined, `?id=${ID}`))]) expect((await r).status).toBe(401)
  })
  it("GET: one row per Flow wallet with its squad; a wallet with no squad row is null, not 0", async () => {
    h.s.tables.saved_wallets.data.push(saved("0xbbbbbbbbbbbbbbbb"))
    h.s.tables.mfl_wallet_holdings = { data: [{ address: W, players: 107, clubs: 3 }], error: null }
    const j = await (await GET()).json()
    expect(j.wallets).toEqual([{ wallet_addr: W, label: "Main", players: 107, clubs: 3 }, { wallet_addr: "0xbbbbbbbbbbbbbbbb", label: "trev", players: null, clubs: null }])
    expect(j.channels).toBe(1)
    expect(h.s.eq).toContainEqual(["mfl_squad_alerts", "owner_key", "user-1"])
  })
  it("GET: a failed channel lookup is null; a failed table read is an error", async () => {
    h.targets.mockRejectedValue(new Error("x"))
    expect((await (await GET()).json()).channels).toBeNull()
    for (const t of ["saved_wallets", "mfl_squad_alerts", "mfl_wallet_holdings"]) {
      const keep = h.s.tables[t]
      h.s.tables[t] = { data: null, error: { message: "down" } }
      expect((await GET()).status, t).toBeGreaterThanOrEqual(500)
      if (keep) h.s.tables[t] = keep
      else delete h.s.tables[t]
    }
  })
  it("POST: the wallet must be the caller's own saved one, and a body owner is ignored", async () => {
    expect((await POST(req("POST", { wallet_addr: "0xcccccccccccccccc" }))).status).toBe(404)
    expect((await POST(req("POST", { wallet_addr: "nope" }))).status).toBe(400)
    expect((await POST(req("POST", { wallet_addr: W, cadence: "hourly" }))).status).toBe(400)
    expect(h.s.upserted).toBeNull()
    h.s.tables["mfl_squad_alerts:write"] = { data: [{ id: ID }], error: null }
    expect((await POST(req("POST", { wallet_addr: W, owner_key: "someone-else" }))).status).toBe(200)
    expect(h.s.upserted.r).toMatchObject({ owner_key: "user-1", wallet_addr: W, label: "Main", cadence: "daily", active: true })
    expect(h.s.upserted.o).toEqual({ onConflict: "owner_key,wallet_addr" })
    expect(h.s.upserted.r.told_through).toBeTruthy()
  })
  it("POST: changing how often keeps the marker; turning a paused one back on restarts it", async () => {
    h.s.tables["mfl_squad_alerts:write"] = { data: [{ id: ID }], error: null }
    h.s.tables.mfl_squad_alerts = { data: [{ id: ID, wallet_addr: W, active: true }], error: null }
    await POST(req("POST", { wallet_addr: W, cadence: "weekly" }))
    expect(h.s.upserted.r).not.toHaveProperty("told_through")
    h.s.tables.mfl_squad_alerts.data[0].active = false
    await POST(req("POST", { wallet_addr: W, cadence: "weekly" }))
    expect(h.s.upserted.r).toHaveProperty("told_through")
  })
  it("POST: a write that landed nowhere is a failure", async () => {
    h.s.tables["mfl_squad_alerts:write"] = { data: [], error: null }
    expect((await POST(req("POST", { wallet_addr: W }))).status).toBe(500)
  })
  it("PATCH and DELETE are scoped to the owner and 404 on somebody else's", async () => {
    h.s.tables["mfl_squad_alerts:write"] = { data: [], error: null }
    expect((await PATCH(req("PATCH", { id: ID, active: true }))).status).toBe(404)
    expect(h.s.updated).toHaveProperty("told_through")
    expect((await DELETE(req("DELETE", undefined, `?id=${ID}`))).status).toBe(404)
    expect(h.s.eq.filter((e: any[]) => e[1] === "owner_key" && e[2] === "user-1")).toHaveLength(2)
    h.s.tables["mfl_squad_alerts:write"] = { data: [{ id: ID }], error: null }
    expect((await PATCH(req("PATCH", { id: ID, active: false }))).status).toBe(200)
    expect(h.s.updated).not.toHaveProperty("told_through")
  })
})
