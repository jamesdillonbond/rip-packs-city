import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"

// /api/alerts/wallet — session-authed whole-wallet alerts (2026-12-20). Pins: 401
// signed out; owner_key is the SESSION id (a body owner is ignored); the wallet must
// be one the CALLER saved (any other address is refused, so nobody can point an
// alert at a wallet through the body alone); move_pct is one of the offered steps;
// a failed read is an error, never an empty list; PATCH/DELETE are owner-scoped.

const h = vi.hoisted(() => {
  const s: { tables: Record<string, any>; calls: Array<[string, string, ...any[]]>; upserted: any; updated: any } = { tables: {}, calls: [], upserted: null, updated: null }
  const make = (table: string) => {
    const b: any = {
      select: (..._a: any[]) => b,
      eq: (...a: any[]) => { s.calls.push([table, "eq", ...a]); return b },
      order: () => b,
      delete: () => { s.calls.push([table, "delete"]); return b },
      update: (row: any) => { s.updated = row; return b },
      upsert: (row: any, opts: any) => { s.upserted = { row, opts }; s.calls.push([table, "upsert"]); return b },
      then: (resolve: any) => resolve(s.tables[`${table}:${s.calls.filter((c) => c[0] === table && (c[1] === "upsert" || c[1] === "delete")).length ? "write" : "read"}`] ?? s.tables[table] ?? { data: [], error: null }),
    }
    return b
  }
  return { s, sb: { from: (t: string) => make(t) } }
})
const auth: { user: any } = { user: null }
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: h.sb }))
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!auth.user) throw new Response(JSON.stringify({ error: "Authentication required" }), { status: 401 })
    return auth.user
  },
}))

import { GET, POST, PATCH, DELETE } from "@/app/api/alerts/wallet/route"

const ID = "11111111-2222-4333-8444-555555555555"
const req = (method: string, body?: any, qs = "") =>
  new NextRequest(`https://t/api/alerts/wallet${qs}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })

const SAVED = [
  { wallet_addr: "0xaaa", username: "trev", display_name: null, nickname: null, cached_moment_count: 120 },
  // the same wallet saved under a second collection: one row out, nickname wins
  { wallet_addr: "0xaaa", username: "trev", display_name: null, nickname: "Main", cached_moment_count: 400 },
  { wallet_addr: "0xbbb", username: null, display_name: null, nickname: null, cached_moment_count: null },
]

beforeEach(() => {
  auth.user = { id: "user-1" }
  h.s.tables = {}
  h.s.calls = []
  h.s.upserted = null
  h.s.updated = null
})

describe("/api/alerts/wallet", () => {
  it("401s signed out on every verb", async () => {
    auth.user = null
    expect((await GET()).status).toBe(401)
    expect((await POST(req("POST", { wallet_addr: "0xaaa" }))).status).toBe(401)
    expect((await PATCH(req("PATCH", { id: ID, active: false }))).status).toBe(401)
    expect((await DELETE(req("DELETE", undefined, `?id=${ID}`))).status).toBe(401)
  })

  it("GET lists the caller's saved wallets once each, with their alerts, scoped to the session user", async () => {
    h.s.tables.saved_wallets = { data: SAVED, error: null }
    h.s.tables.wallet_move_alerts = { data: [{ id: ID, wallet_addr: "0xaaa", move_pct: 20, active: true }], error: null }
    const res = await GET()
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.wallets).toEqual([
      { wallet_addr: "0xaaa", label: "Main", moments: 400 },
      { wallet_addr: "0xbbb", label: null, moments: null },
    ])
    expect(j.alerts).toHaveLength(1)
    expect(h.s.calls).toContainEqual(["saved_wallets", "eq", "user_id", "user-1"])
    expect(h.s.calls).toContainEqual(["wallet_move_alerts", "eq", "owner_key", "user-1"])
  })

  it("GET: a failed read is an error, not an empty list", async () => {
    h.s.tables.saved_wallets = { data: null, error: { message: "timeout" } }
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
  })

  it("POST validates the step and requires a wallet", async () => {
    h.s.tables.saved_wallets = { data: SAVED, error: null }
    expect((await POST(req("POST", { move_pct: 20 }))).status).toBe(400)
    expect((await POST(req("POST", { wallet_addr: "0xaaa", move_pct: 15 }))).status).toBe(400)
    expect((await POST(req("POST", { wallet_addr: "0xaaa", move_pct: 95 }))).status).toBe(400)
  })

  it("POST refuses a wallet the caller has not saved", async () => {
    h.s.tables.saved_wallets = { data: SAVED, error: null }
    const res = await POST(req("POST", { wallet_addr: "0xsomeone-else", move_pct: 20 }))
    expect(res.status).toBe(404)
    expect(h.s.upserted).toBeNull()
  })

  it("POST upserts with the SESSION owner and the saved wallet's label, ignoring a body owner", async () => {
    h.s.tables.saved_wallets = { data: SAVED, error: null }
    h.s.tables["wallet_move_alerts:read"] = { data: [], error: null }
    h.s.tables["wallet_move_alerts:write"] = { data: [{ id: ID, wallet_addr: "0xaaa", move_pct: 30 }], error: null }
    const res = await POST(req("POST", { wallet_addr: "0xaaa", move_pct: 30, owner_key: "attacker" }))
    expect(res.status).toBe(200)
    expect(h.s.upserted.row).toMatchObject({ owner_key: "user-1", wallet_addr: "0xaaa", label: "Main", move_pct: 30, active: true })
    expect(h.s.upserted.opts).toEqual({ onConflict: "owner_key,wallet_addr" })
  })

  it("POST caps new wallet alerts at 25 but still lets one at the cap be edited", async () => {
    h.s.tables.saved_wallets = { data: SAVED, error: null }
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `x${i}`, wallet_addr: `0x${i}` }))
    h.s.tables["wallet_move_alerts:read"] = { data: many, error: null }
    expect((await POST(req("POST", { wallet_addr: "0xaaa", move_pct: 20 }))).status).toBe(409)
    h.s.tables["wallet_move_alerts:read"] = { data: [...many.slice(1), { id: ID, wallet_addr: "0xaaa" }], error: null }
    h.s.tables["wallet_move_alerts:write"] = { data: [{ id: ID }], error: null }
    expect((await POST(req("POST", { wallet_addr: "0xaaa", move_pct: 20 }))).status).toBe(200)
  })

  it("PATCH and DELETE are scoped to the session owner and 404 when nothing matched", async () => {
    h.s.tables.wallet_move_alerts = { data: [], error: null }
    expect((await PATCH(req("PATCH", { id: ID, active: false }))).status).toBe(404)
    expect(h.s.calls).toContainEqual(["wallet_move_alerts", "eq", "owner_key", "user-1"])
    expect((await PATCH(req("PATCH", { id: ID, active: "no" }))).status).toBe(400)
    expect((await PATCH(req("PATCH", { id: "nope", active: true }))).status).toBe(400)
    expect((await DELETE(req("DELETE", undefined, "?id=nope"))).status).toBe(400)
    h.s.tables["wallet_move_alerts:write"] = { data: [{ id: ID }], error: null }
    const del = await DELETE(req("DELETE", undefined, `?id=${ID}`))
    expect(del.status).toBe(200)
    expect(h.s.calls).toContainEqual(["wallet_move_alerts", "eq", "id", ID])
  })
})
