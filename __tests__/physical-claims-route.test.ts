import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"

// /api/physical/claims (2026-12-22). Same switch as the scanner. Raw = self-reported, one row per card (a repeat adds
// to the count); graded = checked with PSA first, one profile per cert site-wide; a write that did not land is never
// "added"; a failed price read is "prices unavailable", never $0.

type Result = { data: unknown; error: unknown; count?: number | null }
const results: Record<string, Result[]> = {}
const calls: { table: string; op: string; args: unknown[] }[] = []
const take = (key: string): Result => (results[key]?.shift() ?? { data: [], error: null, count: 0 })
function builder(table: string) {
  let op = "select"
  const b: Record<string, unknown> = {}
  for (const m of ["select", "eq", "order", "limit", "range", "in", "single"]) {
    b[m] = (...args: unknown[]) => {
      calls.push({ table, op: m, args })
      return b
    }
  }
  b.insert = (...args: unknown[]) => { op = "insert"; calls.push({ table, op: "insert", args }); return b }
  b.delete = (...args: unknown[]) => { op = "delete"; calls.push({ table, op: "delete", args }); return b }
  b.update = (...args: unknown[]) => { op = "update"; calls.push({ table, op: "update", args }); return b }
  b.then = (res: (r: Result) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(take(`${table}:${op}`)).then(res, rej)
  return b
}
const rpc = vi.fn()
const bump = vi.fn()
const psa = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { from: (t: string) => builder(t), rpc: (...a: unknown[]) => rpc(...a) } }))
vi.mock("@/lib/api/bounded-read", async (orig) => ({ ...(await orig<typeof import("@/lib/api/bounded-read")>()), boundedRead: async (p: PromiseLike<unknown>) => await p }))
vi.mock("@/lib/abuse/anon-rate", () => ({ bumpAnonRates: (...a: unknown[]) => bump(...a) }))
vi.mock("@/lib/physical/psa", async (orig) => ({ ...(await orig<typeof import("@/lib/physical/psa")>()), lookupPsaCert: (...a: unknown[]) => psa(...a) }))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
const me = { id: ME as string | null }
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!me.id) throw new Response(JSON.stringify({ error: "Authentication required" }), { status: 401 })
    return { id: me.id }
  },
}))

beforeEach(() => { process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME })
afterEach(() => {
  delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS
  me.id = ME; rpc.mockReset(); bump.mockReset(); psa.mockReset(); calls.length = 0
  for (const k of Object.keys(results)) delete results[k]
})
const route = () => import("@/app/api/physical/claims/route")
const ask = (offset?: string) => new NextRequest(`https://www.rippackscity.com/api/physical/claims${offset == null ? "" : `?offset=${offset}`}`)
const post = async (body: unknown) => (await route()).POST(new NextRequest("https://www.rippackscity.com/api/physical/claims", { method: "POST", body: JSON.stringify(body) }))
const SINGLE = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b"

describe("claims route — switch and account", () => {
  it("off → 404; not on the preview list → 404; signed out → 401", async () => {
    delete process.env.PHYSICAL_SCAN
    expect((await (await route()).GET(ask())).status).toBe(404)
    process.env.PHYSICAL_SCAN = "users"
    me.id = "33a80b32-393f-4c14-87eb-b89017e65c5e"
    expect((await post({ kind: "raw", singleId: SINGLE })).status).toBe(404)
    me.id = null
    expect((await (await route()).GET(ask())).status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe("claims route — raw", () => {
  it("a bad id is 400 before any write", async () => {
    expect((await post({ kind: "raw", singleId: "nope" })).status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
  it("adds through add_raw_card_claim and returns the count after the add", async () => {
    rpc.mockResolvedValue({ data: [{ id: "c1", quantity: 3 }], error: null })
    const r = await post({ kind: "raw", singleId: SINGLE, via: "scan" })
    expect(r.status).toBe(201)
    expect(await r.json()).toEqual({ id: "c1", quantity: 3 })
    expect(rpc).toHaveBeenCalledWith("add_raw_card_claim", { p_user_id: ME, p_tcg_single_id: SINGLE, p_added_via: "scan", p_printing: null })
  })
  it("sends the printing the collector chose; one the card does not come in is the caller's 400", async () => {
    rpc.mockResolvedValueOnce({ data: [{ id: "c1", quantity: 1 }], error: null })
    await post({ kind: "raw", singleId: SINGLE, via: "checklist", printing: "Reverse Holofoil" })
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_added_via: "checklist", p_printing: "Reverse Holofoil" })
    rpc.mockResolvedValueOnce({ data: null, error: { message: "unknown printing for this card", code: "22023" } })
    const r = await post({ kind: "raw", singleId: SINGLE, printing: "Foil" })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toContain("printing")
  })
  it("a failed write or one that returns no row is an error, never 'added'", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom", code: "XX000" } })
    expect((await post({ kind: "raw", singleId: SINGLE })).status).toBeGreaterThanOrEqual(500)
    rpc.mockResolvedValueOnce({ data: [], error: null })
    const r = await post({ kind: "raw", singleId: SINGLE })
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect((await r.json()).quantity).toBeUndefined()
  })
  it("a card not in the catalogue (FK) is the caller's 400", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fk", code: "23503" } })
    expect((await post({ kind: "raw", singleId: SINGLE })).status).toBe(400)
  })
})

describe("claims route — PSA slab", () => {
  it("a cert already on another profile is 409 and spends no PSA call", async () => {
    results["physical_card_claims:select"] = [{ data: [{ id: "x", user_id: "someone-else" }], error: null }]
    const r = await post({ kind: "graded", grader: "psa", certNumber: "84704893" })
    expect(r.status).toBe(409)
    expect((await r.json()).error).toMatch(/another collector/)
    expect(psa).not.toHaveBeenCalled()
    expect(bump).not.toHaveBeenCalled()
  })
  it("PSA not set up → 503 with copy, nothing inserted", async () => {
    bump.mockResolvedValue({ allowed: true })
    psa.mockResolvedValue({ ok: false, reason: "not_configured" })
    const r = await post({ kind: "graded", grader: "psa", certNumber: "84704893" })
    expect(r.status).toBe(503)
    expect(calls.some((c) => c.op === "insert")).toBe(false)
  })
  it("an unreadable PSA answer saves nothing", async () => {
    bump.mockResolvedValue({ allowed: true })
    psa.mockResolvedValue({ ok: false, reason: "unreadable" })
    expect((await post({ kind: "graded", grader: "psa", certNumber: "84704893" })).status).toBe(502)
    expect(calls.some((c) => c.op === "insert")).toBe(false)
  })
  it("a verified cert is saved with PSA's own record", async () => {
    bump.mockResolvedValue({ allowed: true })
    psa.mockResolvedValue({ ok: true, cert: { certNumber: "84704893", grade: "GEM MT 10", year: "1992", brand: "ACES", subject: "NOLAN RYAN", cardNumber: null, category: "BASEBALL CARDS", variety: "3 OF SPADES" } })
    results["physical_card_claims:insert"] = [{ data: { id: "g1" }, error: null }]
    const r = await post({ kind: "graded", grader: "psa", certNumber: "PSA 84704893" })
    expect(r.status).toBe(201)
    const ins = calls.find((c) => c.op === "insert")!.args[0] as Record<string, unknown>
    expect(ins).toMatchObject({ user_id: ME, kind: "graded", grader: "psa", cert_number: "84704893", grade: "GEM MT 10", verified_by: "psa", verified_subject: "NOLAN RYAN", verified_set: "ACES · 3 OF SPADES" })
  })
  it("a race on the cert (23505) is 409, not a server fault", async () => {
    bump.mockResolvedValue({ allowed: true })
    psa.mockResolvedValue({ ok: true, cert: { certNumber: "84704893", grade: "GEM MT 10", year: null, brand: null, subject: null, cardNumber: null, category: null, variety: null } })
    results["physical_card_claims:insert"] = [{ data: null, error: { code: "23505", message: "dup" } }]
    expect((await post({ kind: "graded", grader: "psa", certNumber: "84704893" })).status).toBe(409)
  })
  it("the site-wide cap stays under the 100 calls a day PSA's free API answers", async () => {
    const { PSA_SITE_DAILY } = await route()
    expect(PSA_SITE_DAILY).toBeLessThan(100)
    results["physical_card_claims:select"] = [{ data: [], error: null }]
    bump.mockResolvedValueOnce({ allowed: false, failed: false })
    await post({ kind: "graded", grader: "psa", certNumber: "84704893" })
    expect((bump.mock.calls[0][0] as { bucket: string; limit: number }[]).find((c) => c.bucket === "physical_cert_global")?.limit).toBe(PSA_SITE_DAILY)
  })
  it("capped → 429, counter down → 503, both before PSA", async () => {
    bump.mockResolvedValueOnce({ allowed: false, failed: false })
    expect((await post({ kind: "graded", grader: "psa", certNumber: "84704893" })).status).toBe(429)
    bump.mockResolvedValueOnce({ allowed: false, failed: true })
    expect((await post({ kind: "graded", grader: "psa", certNumber: "84704893" })).status).toBe(503)
    expect(psa).not.toHaveBeenCalled()
  })
})

describe("claims route — GET and DELETE", () => {
  const claim = { id: "c1", kind: "raw", tcg_single_id: SINGLE, added_via: "scan", quantity: 2, grader: null, cert_number: null, grade: null, verified_by: null, verified_at: null, verified_subject: null, verified_year: null, verified_set: null, verified_card_number: null, created_at: "2026-12-22T00:00:00Z", tcg_singles: { game: "pokemon", name: "Snivy", group_name: "Black Bolt", card_number: "001/086", rarity: "Common", image_url: null, tcgplayer_url: null } }
  // Re-pinned 2026-12-24 (was "Holofoil-first"): a copy whose printing nobody stated must not raise the total.
  it("prices an unsaid printing at the card's lowest, and lists the printings to choose from", async () => {
    results["physical_card_claims:select"] = [{ data: [claim], error: null, count: 1 }]
    results["tcg_single_prices:select"] = [{ data: [{ single_id: SINGLE, sub_type: "Normal", market_usd: 0.1, priced_on: "2026-12-22" }, { single_id: SINGLE, sub_type: "Holofoil", market_usd: 0.5, priced_on: "2026-12-22" }], error: null }]
    const b = await (await (await route()).GET(ask())).json()
    expect(b).toMatchObject({ complete: true, total: 1, prices_unavailable: false })
    expect(b.claims[0]).toMatchObject({ id: "c1", quantity: 2, market_usd: 0.1, printing: null, printings: ["Holofoil", "Normal"], card: { name: "Snivy" } })
  })
  it("prices a stated printing at its own market price, and never borrows another's", async () => {
    const prices = { data: [{ single_id: SINGLE, sub_type: "Normal", market_usd: 0.1, priced_on: "2026-12-22" }, { single_id: SINGLE, sub_type: "Reverse Holofoil", market_usd: 0.5, priced_on: "2026-12-22" }, { single_id: SINGLE, sub_type: "Holofoil", market_usd: null, priced_on: null }], error: null }
    for (const [printing, want] of [["Reverse Holofoil", 0.5], ["Holofoil", null]] as const) {
      results["physical_card_claims:select"] = [{ data: [{ ...claim, printing }], error: null, count: 1 }]
      results["tcg_single_prices:select"] = [{ ...prices }]
      expect((await (await (await route()).GET(ask())).json()).claims[0].market_usd).toBe(want)
    }
  })
  it("a failed price read says prices are unavailable — no $0", async () => {
    results["physical_card_claims:select"] = [{ data: [claim], error: null, count: 1 }]
    results["tcg_single_prices:select"] = [{ data: null, error: { message: "timeout" } }]
    const b = await (await (await route()).GET(ask())).json()
    expect(b.prices_unavailable).toBe(true)
    expect(b.claims[0].market_usd).toBeNull()
  })
  it("a failed list read is an error status, not an empty list", async () => {
    results["physical_card_claims:select"] = [{ data: null, error: { message: "boom" } }]
    const r = await (await route()).GET(ask())
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect((await r.json()).claims).toBeUndefined()
  })
  it("pages from where the caller got to, in one fixed order, and knows when that was the last page (2026-12-24)", async () => {
    results["physical_card_claims:select"] = [{ data: [claim], error: null, count: 501 }, { data: [claim], error: null, count: 502 }]
    expect(await (await (await route()).GET(ask("500"))).json()).toMatchObject({ complete: true, total: 501 })
    expect(calls.find((c) => c.op === "range")!.args).toEqual([500, 999])
    expect(calls.filter((c) => c.op === "order").map((c) => c.args[0])).toEqual(["created_at", "id"])
    expect((await (await (await route()).GET(ask("500"))).json()).complete).toBe(false)
    for (const o of ["-1", "x", "1.5", "99999"]) expect((await (await route()).GET(ask(o))).status).toBe(400)
  })
  it("past the end is an empty page; a price answer that may be cut off is no price at all", async () => {
    results["physical_card_claims:select"] = [{ data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" } }, { data: [claim], error: null, count: 1 }]
    expect(await (await (await route()).GET(ask("500"))).json()).toMatchObject({ claims: [], complete: true, total: null })
    results["tcg_single_prices:select"] = [{ data: Array.from({ length: 1000 }, () => ({ single_id: SINGLE, sub_type: "Normal", market_usd: 1, priced_on: null })), error: null }]
    const b = await (await (await route()).GET(ask())).json()
    expect(b).toMatchObject({ prices_unavailable: true, claims: [{ market_usd: null, prices: [] }] })
  })
  it("DELETE is scoped to the caller and 404s when nothing of theirs matched", async () => {
    const del = async () => (await route()).DELETE(new NextRequest("https://www.rippackscity.com/api/physical/claims", { method: "DELETE", body: JSON.stringify({ id: SINGLE }) }))
    results["physical_card_claims:delete"] = [{ data: [], error: null }]
    expect((await del()).status).toBe(404)
    expect(calls.filter((c) => c.op === "eq").map((c) => c.args)).toEqual([["id", SINGLE], ["user_id", ME]])
  })
})

describe("claims route — PATCH quantity", () => {
  const patch = async (body: unknown) => (await route()).PATCH(new NextRequest("https://www.rippackscity.com/api/physical/claims", { method: "PATCH", body: JSON.stringify(body) }))
  it("refuses a count outside 1–999 or a fraction before any write", async () => {
    for (const q of [0, 1000, 1.5, "2"]) expect((await patch({ id: SINGLE, quantity: q })).status).toBe(400)
    expect(calls.some((c) => c.op === "update")).toBe(false)
  })
  it("changes only the caller's own raw row and returns the new count", async () => {
    results["physical_card_claims:update"] = [{ data: [{ id: SINGLE, quantity: 4 }], error: null }]
    const r = await patch({ id: SINGLE, quantity: 4 })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ id: SINGLE, quantity: 4 })
    expect(calls.filter((c) => c.op === "eq").map((c) => c.args)).toEqual([["id", SINGLE], ["user_id", ME], ["kind", "raw"]])
  })
  it("a slab or someone else's row matches nothing → 404; a failed write is an error", async () => {
    results["physical_card_claims:update"] = [{ data: [], error: null }, { data: null, error: { message: "boom" } }]
    expect((await patch({ id: SINGLE, quantity: 2 })).status).toBe(404)
    expect((await patch({ id: SINGLE, quantity: 2 })).status).toBeGreaterThanOrEqual(500)
  })
})

describe("claims route — PATCH printing (2026-12-24)", () => {
  const patch = async (body: unknown) => (await route()).PATCH(new NextRequest("https://www.rippackscity.com/api/physical/claims", { method: "PATCH", body: JSON.stringify(body) }))
  const own = { data: [{ tcg_single_id: SINGLE }], error: null }
  it("saves a printing the card comes in, on the caller's own row", async () => {
    results["physical_card_claims:select"] = [own]
    results["tcg_single_prices:select"] = [{ data: [{ sub_type: "Reverse Holofoil" }], error: null }]
    results["physical_card_claims:update"] = [{ data: [{ id: SINGLE, printing: "Reverse Holofoil" }], error: null }]
    const r = await patch({ id: SINGLE, printing: "Reverse Holofoil" })
    expect(await r.json()).toEqual({ id: SINGLE, printing: "Reverse Holofoil" })
    expect(calls.filter((c) => c.table === "physical_card_claims" && c.op === "eq" && c.args[0] === "user_id")).toHaveLength(2)
  })
  it("not theirs → 404, not a printing of that card → 400, neither writes", async () => {
    results["physical_card_claims:select"] = [{ data: [], error: null }, own]
    expect((await patch({ id: SINGLE, printing: "Normal" })).status).toBe(404)
    results["tcg_single_prices:select"] = [{ data: [], error: null }]
    expect((await patch({ id: SINGLE, printing: "Gold" })).status).toBe(400)
    expect(calls.some((c) => c.op === "update")).toBe(false)
  })
  it("a printing already listed on another row is 409 with what to do", async () => {
    results["physical_card_claims:select"] = [own]
    results["tcg_single_prices:select"] = [{ data: [{ sub_type: "Normal" }], error: null }]
    results["physical_card_claims:update"] = [{ data: null, error: { message: "dup", code: "23505" } }]
    const r = await patch({ id: SINGLE, printing: "Normal" })
    expect(r.status).toBe(409)
    expect((await r.json()).error).toContain("already have that printing")
  })
})
