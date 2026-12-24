import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"

// /api/physical/{import,sets} (2026-12-24): the scanner's switch; a failed read is an error status, never an
// empty answer; a short match list is not trusted; a save that returned no counts is never "saved".

const rpc = vi.fn()
const bump = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => rpc(...a) } }))
vi.mock("@/lib/abuse/anon-rate", () => ({ bumpAnonRates: (...a: unknown[]) => bump(...a) }))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
const me = { id: ME as string | null }
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!me.id) throw new Response(JSON.stringify({ error: "Authentication required" }), { status: 401 })
    return { id: me.id }
  },
}))
beforeEach(() => { process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME; bump.mockResolvedValue({ allowed: true }) })
afterEach(() => { delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS; me.id = ME; rpc.mockReset(); bump.mockReset() })

const U = "https://www.rippackscity.com/api/physical"
const imp = async (b: unknown) => (await import("@/app/api/physical/import/route")).POST(new NextRequest(`${U}/import`, { method: "POST", body: JSON.stringify(b) }))
const sets = async () => (await import("@/app/api/physical/sets/route")).GET()
const set = async (groupId: string) => (await import("@/app/api/physical/sets/[groupId]/route")).GET(new Request(U), { params: Promise.resolve({ groupId }) })
const boom = { data: null, error: { message: "boom", code: "XX000" } }
const S1 = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b"
const ROW = { product_id: 5, game: null, set: "", number: "", name: "", printing: "", quantity: 1 }

describe("the switch", () => {
  it("every route: off → 404, unlisted → 404, signed out → 401, and nothing is read", async () => {
    const all = [() => imp({ action: "match", rows: [ROW] }), sets, () => set("24073")]
    for (const [id, off, want] of [[ME, true, 404], ["33a80b32-393f-4c14-87eb-b89017e65c5e", false, 404], [null, false, 401]] as const) {
      me.id = id
      if (off) delete process.env.PHYSICAL_SCAN
      else process.env.PHYSICAL_SCAN = "users"
      for (const f of all) expect((await f()).status).toBe(want)
    }
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe("import", () => {
  it("match: numbers the lines, cleans the fields, and refuses a short answer", async () => {
    rpc.mockResolvedValueOnce({ data: [{ i: 0 }, { i: 1 }], error: null })
    expect((await imp({ action: "match", rows: [ROW, { ...ROW, product_id: "5; drop", game: "magic", name: "x".repeat(500) }] })).status).toBe(200)
    const sent = rpc.mock.calls[0][1].p_rows
    expect(sent[1]).toMatchObject({ i: 1, product_id: null, game: null })
    expect(sent[1].name).toHaveLength(160)
    rpc.mockResolvedValueOnce({ data: [{ i: 0 }], error: null })
    expect((await imp({ action: "match", rows: [ROW, ROW] })).status).toBeGreaterThanOrEqual(500)
  })
  it("refuses an oversized or empty batch, and one unreadable card saves none", async () => {
    expect((await imp({ action: "match", rows: [] })).status).toBe(400)
    expect((await imp({ action: "match", rows: Array(251).fill(ROW) })).status).toBe(400)
    expect((await imp({ action: "save", cards: [{ single_id: S1, quantity: 1 }, { single_id: S1, quantity: 0 }] })).status).toBe(400)
    expect((await imp({ action: "nope" })).status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
  it("save: returns the database's counts for the caller; no counts, a failure or the cap is never 'saved'", async () => {
    const cards = [{ single_id: S1, printing: "Normal", quantity: 3 }]
    rpc.mockResolvedValueOnce({ data: [{ added: 1, updated: 0, unchanged: 0, skipped: 0 }], error: null })
    expect(await (await imp({ action: "save", cards })).json()).toEqual({ ok: true, added: 1, updated: 0, unchanged: 0, skipped: 0 })
    expect(rpc.mock.calls[0]).toEqual(["import_raw_card_claims", { p_user_id: ME, p_rows: cards }])
    for (const [res, want] of [[{ data: [], error: null }, 500], [boom, 500], [{ data: null, error: { message: "physical_card_claims row cap reached", code: "P0001" } }, 409]] as const) {
      rpc.mockResolvedValueOnce(res)
      const r = await imp({ action: "save", cards })
      expect(r.status).toBeGreaterThanOrEqual(want)
      expect((await r.json()).ok).toBeUndefined()
    }
  })
  it("capped → 429, counter down → 503", async () => {
    bump.mockResolvedValueOnce({ allowed: false, failed: false })
    expect((await imp({ action: "match", rows: [ROW] })).status).toBe(429)
    bump.mockResolvedValueOnce({ allowed: false, failed: true })
    expect((await imp({ action: "match", rows: [ROW] })).status).toBe(503)
  })
})

describe("sets", () => {
  it("lists the caller's sets; a failed read is an error, not 'no sets'", async () => {
    rpc.mockResolvedValueOnce({ data: [{ group_id: 1 }], error: null })
    expect(await (await sets()).json()).toEqual({ sets: [{ group_id: 1 }] })
    expect(rpc.mock.calls[0]).toEqual(["get_physical_collection_sets", { p_user_id: ME }])
    rpc.mockResolvedValueOnce(boom)
    const r = await sets()
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect((await r.json()).sets).toBeUndefined()
  })
  it("one set: a set we lack and a bad id are 404, a failed read is not", async () => {
    expect((await set("abc")).status).toBe(404)
    rpc.mockResolvedValueOnce({ data: null, error: null })
    expect((await set("24073")).status).toBe(404)
    rpc.mockResolvedValueOnce(boom)
    expect((await set("24073")).status).toBeGreaterThanOrEqual(500)
    rpc.mockResolvedValueOnce({ data: { cards: [] }, error: null })
    expect(await (await set("24073")).json()).toEqual({ set: { cards: [] } })
  })
})
