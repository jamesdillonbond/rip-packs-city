import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { rankCards, SEARCH_POOL, searchWords, wordFilter } from "@/lib/physical/card-search"

// /api/physical/search (2026-12-24): the scanner's switch; every typed word goes into a quoted filter with nothing that
// PostgREST could read as syntax; a failed read is an error, never an empty list; a pool that was cut says so.

const read = vi.fn()
const ops: { m: string; a: unknown[] }[] = []
const bump = vi.fn()
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { from: () => {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "eq", "neq", "or", "order", "limit"]) b[m] = (...a: unknown[]) => { ops.push({ m, a }); return b }
    b.then = (ok: (r: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(read()).then(ok, no)
    return b
  } },
}))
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
afterEach(() => { delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS; me.id = ME; read.mockReset(); bump.mockReset(); ops.length = 0 })
const search = async (q: string, extra = "") => (await import("@/app/api/physical/search/route")).GET(new NextRequest(`https://www.rippackscity.com/api/physical/search?q=${encodeURIComponent(q)}${extra}`))
const row = (id: string, name: string, usd: number | null) => ({ id, game: "pokemon", group_name: "Base Set", set_code: "BS", name, card_number: "004/102", rarity: "Rare", image_url: null, tcgplayer_url: null, tcg_single_prices: usd == null ? [] : [{ sub_type: "Holofoil", market_usd: usd, priced_on: "2026-12-22" }] })

describe("words", () => {
  it("keeps letters, digits, apostrophes, hyphens and slashes; drops everything PostgREST could read", () => {
    expect(searchWords(`Lillie's Clefairy, ex (184/159) %_*\\" name.eq.x`)).toEqual(["Lillie's", "Clefairy", "ex", "184/159", "name", "eq"])
    expect(searchWords("a b c d e f g h")).toHaveLength(6)
    expect(searchWords("Flabébé")).toEqual(["Flabébé"])
    for (const w of searchWords(`",) or=(id.gt.0)`)) expect(wordFilter(w)).not.toMatch(/[()\\]/)
  })
  it("names that start with the words come first, then the dearer card; an unpriced card is last, not $0", () => {
    const r = rankCards([row("1", "Dark Charizard", 900), row("2", "Charizard", 5), row("3", "Charizard VMAX", 50), row("4", "Charizard Promo", null)], "charizard")
    expect(r.map((c) => c.single_id)).toEqual(["3", "2", "4", "1"])
    expect(r[2].market_usd).toBeNull()
  })
})

describe("GET /api/physical/search", () => {
  it("off → 404, unlisted → 404, signed out → 401, too short → 400; none of them read", async () => {
    delete process.env.PHYSICAL_SCAN
    expect((await search("char")).status).toBe(404)
    process.env.PHYSICAL_SCAN = "users"
    me.id = "33a80b32-393f-4c14-87eb-b89017e65c5e"
    expect((await search("char")).status).toBe(404)
    me.id = null
    expect((await search("char")).status).toBe(401)
    me.id = ME
    for (const q of ["", "a", "%%%", "- -"]) expect((await search(q)).status).toBe(400)
    expect(read).not.toHaveBeenCalled()
  })
  it("one filter per word, the chosen game, and a clean empty answer", async () => {
    read.mockResolvedValue({ data: [], error: null })
    expect(await (await search("charizard base", "&game=pokemon")).json()).toEqual({ ok: true, cards: [], more: false, too_many: false })
    expect(ops.filter((o) => o.m === "or").map((o) => o.a[0])).toEqual([wordFilter("charizard"), wordFilter("base")])
    expect(ops.find((o) => o.m === "eq")?.a).toEqual(["game", "pokemon"])
    expect(ops.some((o) => o.m === "neq")).toBe(false)
  })
  it("no game picked leaves Japanese Pokémon out; picking it finds them", async () => {
    read.mockResolvedValue({ data: [], error: null })
    ops.length = 0
    await search("sobble")
    expect(ops.find((o) => o.m === "neq")?.a).toEqual(["game", "pokemon_jp"])
    ops.length = 0
    await search("sobble", "&game=pokemon_jp")
    expect(ops.find((o) => o.m === "eq")?.a).toEqual(["game", "pokemon_jp"])
  })
  it("a full pool says it was cut; a failed read and a used-up limit are errors", async () => {
    read.mockResolvedValueOnce({ data: Array.from({ length: SEARCH_POOL }, (_, i) => row(String(i), "Pikachu", 1)), error: null })
    const b = await (await search("pikachu")).json()
    expect(b).toMatchObject({ more: true, too_many: true })
    expect(b.cards).toHaveLength(24)
    read.mockResolvedValueOnce({ data: null, error: { message: "boom", code: "XX000" } })
    const r = await search("pikachu")
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect((await r.json()).cards).toBeUndefined()
    bump.mockResolvedValueOnce({ allowed: false, failed: false })
    expect((await search("pikachu")).status).toBe(429)
    bump.mockResolvedValueOnce({ allowed: false, failed: true })
    expect((await search("pikachu")).status).toBe(503)
  })
})
