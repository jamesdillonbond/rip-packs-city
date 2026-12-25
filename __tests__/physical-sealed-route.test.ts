import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"

// /api/physical/sealed (2026-12-24). A failed read is an error, never an empty list; a failed price read is said, never $0;
// every write is scoped to the caller and only a row that came back counts as saved.
type Result = { data: unknown; error: unknown; count?: number | null }
const results: Record<string, Result[]> = {}
const calls: { op: string; args: unknown[] }[] = []
function builder(table: string) {
  let op = "select"
  const b: Record<string, unknown> = {}
  for (const m of ["select", "eq", "neq", "or", "order", "limit"]) b[m] = (...args: unknown[]) => { calls.push({ op: m, args }); return b }
  for (const m of ["upsert", "delete"]) b[m] = (...args: unknown[]) => { op = m; calls.push({ op: m, args }); return b }
  b.then = (ok: (r: Result) => unknown, no: (e: unknown) => unknown) => Promise.resolve(results[`${table}:${op}`]?.shift() ?? { data: [], error: null, count: 0 }).then(ok, no)
  return b
}
const rpc = vi.fn()
const bump = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { from: (t: string) => builder(t), rpc: (...a: unknown[]) => rpc(...a) } }))
vi.mock("@/lib/api/bounded-read", async (orig) => ({ ...(await orig<typeof import("@/lib/api/bounded-read")>()), boundedRead: async (p: PromiseLike<unknown>) => await p }))
vi.mock("@/lib/abuse/anon-rate", () => ({ bumpAnonRates: (...a: unknown[]) => bump(...a) }))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
const me = { id: ME as string | null }
vi.mock("@/lib/auth/supabase-server", () => ({ requireUser: async () => { if (!me.id) throw new Response("{}", { status: 401 }); return { id: me.id } } }))

const URL_ = "https://www.rippackscity.com/api/physical/sealed"
const P = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b"
const product = { id: P, group_id: 24325, game: "pokemon", group_name: "Black Bolt", name: "Booster Bundle", product_type: "booster_bundle", image_url: null, tcgplayer_url: null }
const held = { product_id: P, quantity: 2, paid_each_usd: "20", product }
const T = "physical_sealed_holdings"
const route = () => import("@/app/api/physical/sealed/route")
const get = async (qs = "") => (await route()).GET(new NextRequest(URL_ + qs))
const send = async (m: "PUT" | "DELETE", body: unknown) => (await route())[m](new NextRequest(URL_, { method: m, body: JSON.stringify(body) }))

beforeEach(() => { process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME; rpc.mockResolvedValue({ data: [{ product_id: P, market_usd: "26.94", priced_on: "2026-12-24" }], error: null }); bump.mockResolvedValue({ allowed: true }) })
afterEach(() => { delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS; me.id = ME; rpc.mockReset(); bump.mockReset(); calls.length = 0; for (const k of Object.keys(results)) delete results[k] })

it("off is 404, a stranger to the preview is 404, signed out is 401 — for every method", async () => {
  const all = async () => [(await get()).status, (await send("PUT", { productId: P, quantity: 1 })).status, (await send("DELETE", { productId: P })).status]
  delete process.env.PHYSICAL_SCAN
  expect(await all()).toEqual([404, 404, 404])
  process.env.PHYSICAL_SCAN = "users"
  me.id = "33a80b32-393f-4c14-87eb-b89017e65c5e"
  expect(await all()).toEqual([404, 404, 404])
  me.id = null
  expect(await all()).toEqual([401, 401, 401])
  expect(calls).toHaveLength(0)
})

describe("GET", () => {
  it("lists the caller's own, with each product's newest price", async () => {
    results[`${T}:select`] = [{ data: [held], error: null }]
    const b = await (await get()).json()
    expect(b).toMatchObject({ complete: true, prices_unavailable: false, holdings: [{ product_id: P, quantity: 2, paid_each_usd: 20, product: { name: "Booster Bundle", group_id: 24325, market_usd: 26.94 } }] })
    expect(calls.find((c) => c.op === "eq")!.args).toEqual(["user_id", ME])
  })
  it("a failed list is an error; a failed price read keeps the list and says so", async () => {
    results[`${T}:select`] = [{ data: null, error: { message: "boom" } }, { data: [held], error: null }]
    const bad = await get()
    expect(bad.status).toBeGreaterThanOrEqual(500)
    expect((await bad.json()).holdings).toBeUndefined()
    rpc.mockResolvedValueOnce({ data: null, error: { message: "timeout" } })
    expect(await (await get()).json()).toMatchObject({ prices_unavailable: true, holdings: [{ product: { market_usd: null } }] })
  })
})

describe("GET ?q=", () => {
  it("needs two letters, and puts nothing from the box into the filter as syntax", async () => {
    expect((await get("?q=a")).status).toBe(400)
    results["sealed_products:select"] = [{ data: [product], error: null }]
    const b = await (await get(`?q=${encodeURIComponent('black bolt",id.eq.1),(')}`)).json()
    expect(b).toMatchObject({ too_many: false, products: [{ product_id: P, market_usd: 26.94 }] })
    for (const c of calls.filter((x) => x.op === "or")) expect(String(c.args[0])).toMatch(/^name\.ilike\."%[\p{L}\p{N}'\-/]+%",group_name\.ilike\."%[\p{L}\p{N}'\-/]+%"$/u)
  })
  it("a failed search is an error, not 'no matches'; too many searches is told apart from a broken limiter", async () => {
    results["sealed_products:select"] = [{ data: null, error: { message: "boom" } }]
    expect((await get("?q=bolt")).status).toBeGreaterThanOrEqual(500)
    bump.mockResolvedValueOnce({ allowed: false })
    expect((await get("?q=bolt")).status).toBe(429)
    bump.mockResolvedValueOnce({ allowed: false, failed: true })
    expect((await get("?q=bolt")).status).toBe(503)
  })
})

describe("PUT and DELETE", () => {
  it("saves the count under the caller, and sends what was paid only when asked to", async () => {
    results[`${T}:upsert`] = [{ data: [{ product_id: P, quantity: 3, paid_each_usd: "20" }], error: null }, { data: [{ product_id: P, quantity: 3, paid_each_usd: null }], error: null }]
    expect(await (await send("PUT", { productId: P, quantity: 3 })).json()).toEqual({ product_id: P, quantity: 3, paid_each_usd: 20 })
    const first = calls.find((c) => c.op === "upsert")!
    expect(first.args[0]).toMatchObject({ user_id: ME, product_id: P, quantity: 3 })
    expect(first.args[0]).not.toHaveProperty("paid_each_usd")
    expect(first.args[1]).toEqual({ onConflict: "user_id,product_id" })
    await send("PUT", { productId: P, quantity: 3, paidEach: null })
    expect(calls.filter((c) => c.op === "upsert")[1].args[0]).toHaveProperty("paid_each_usd", null)
  })
  it("a save with no row back, an unread count, a full list and an unknown product are each refused", async () => {
    results[`${T}:upsert`] = [{ data: [], error: null }, { data: null, error: { code: "23503" } }]
    expect((await send("PUT", { productId: P, quantity: 1 })).status).toBeGreaterThanOrEqual(500)
    expect((await send("PUT", { productId: P, quantity: 1 })).status).toBe(400)
    results[`${T}:select`] = [{ data: null, error: null, count: null }, { data: null, error: null, count: 500 }]
    expect((await send("PUT", { productId: P, quantity: 1 })).status).toBeGreaterThanOrEqual(500)
    expect((await send("PUT", { productId: P, quantity: 1 })).status).toBe(409)
    expect(calls.filter((c) => c.op === "upsert")).toHaveLength(2)
  })
  it("DELETE is scoped to the caller and 404s when nothing of theirs matched", async () => {
    expect((await send("DELETE", { productId: P })).status).toBe(404)
    expect(calls.filter((c) => c.op === "eq").map((c) => c.args)).toEqual([["product_id", P], ["user_id", ME]])
    results[`${T}:delete`] = [{ data: [{ id: "x" }], error: null }]
    expect((await send("DELETE", { productId: P })).status).toBe(200)
  })
})

describe("the sealed file", () => {
  const file = async () => (await import("@/app/api/physical/export/route")).GET(new NextRequest("https://www.rippackscity.com/api/physical/export?what=sealed"))
  it("is the caller's own, with what they paid and no price of ours; unsaid is blank, a gift is 0", async () => {
    const p = { source_product_id: 654137, game: "pokemon", group_name: "SV: Black Bolt", name: 'Bundle, "Exclusive"', product_type: "booster_bundle" }
    results[`${T}:select`] = [{ data: [{ quantity: 2, paid_each_usd: "20.5", product: p }, { quantity: 1, paid_each_usd: null, product: p }, { quantity: 1, paid_each_usd: 0, product: p }], error: null }]
    const res = await file()
    expect(res.headers.get("content-type")).toContain("text/csv")
    expect((await res.text()).trim().split("\r\n")).toEqual([
      "Quantity,Name,Set,Type,Game,Product ID,Paid Each (USD)",
      '2,"Bundle, ""Exclusive""",SV: Black Bolt,Booster bundle,Pokemon,654137,20.5',
      '1,"Bundle, ""Exclusive""",SV: Black Bolt,Booster bundle,Pokemon,654137,',
      '1,"Bundle, ""Exclusive""",SV: Black Bolt,Booster bundle,Pokemon,654137,0',
    ])
    expect(calls.find((c) => c.op === "eq")!.args).toEqual(["user_id", ME])
  })
  it("a failed read, or more than the cap, is an error and never a shorter file", async () => {
    results[`${T}:select`] = [{ data: null, error: { message: "boom" } }, { data: Array.from({ length: 501 }, () => ({})), error: null }]
    expect((await file()).status).toBeGreaterThanOrEqual(500)
    expect((await file()).status).toBeGreaterThanOrEqual(500)
  })
})
