import { beforeEach, describe, expect, it, vi } from "vitest"

// Browsing MFL's Clubs and Pack types (2026-12-24). A list is whole or it failed; an absence is never a claim.

type Res = { data?: unknown; error?: { message: string } | null; count?: number | null }
const state = vi.hoisted(() => ({ answer: null as null | ((table: string, calls: Array<[string, unknown[]]>) => Res), log: [] as Array<{ table: string; calls: Array<[string, unknown[]]> }> }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc(fn: string, args: unknown) {
      const calls: Array<[string, unknown[]]> = [["rpc", [fn, args]]]
      state.log.push({ table: fn, calls })
      return Promise.resolve(state.answer ? state.answer(fn, calls) : {})
    },
    from(table: string) {
      const calls: Array<[string, unknown[]]> = []
      state.log.push({ table, calls })
      const q: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "gte", "gt", "order", "limit", "range", "maybeSingle"]) q[m] = (...a: unknown[]) => { calls.push([m, a]); return q }
      q.then = (ok: (r: Res) => unknown) => Promise.resolve(state.answer!(table, calls)).then(ok)
      return q
    },
  },
}))
vi.mock("@/lib/api/bounded-read", () => ({ boundedRead: (q: PromiseLike<unknown>) => q }))

import {
  __resetMflBrowseCaches, browseClubs, clubsHref, countryLabel, packTypeOf, packTypesFrom, readClubMove, readDivisionMoves, readPackTypePulls, showableArt, parseSlots, readLastClubSales, readMflClubs, readMflPackTypeForPack, readMflPackTypes, readRecentPackSales,
  CLUBS_PER_PAGE, MFL_BROWSE_TTL_MS, type MflClub,
} from "@/lib/flow-items/mfl-browse"

const club = (id: number, o: Partial<MflClub> = {}): MflClub => ({ id, name: `Club ${id}`, imageUrl: "https://h/u/clubs/1/logo.webp", division: 10, country: "ITALY", city: "Verona", founded: true, ...o })
const row = (id: number, o: Record<string, unknown> = {}) => ({ nft_id: String(id), name: `Club ${id}`, image_url: `https://h/u/clubs/${id}/logo.webp`, division: 9, country: "ITALY", city: "Verona", ...o })
// The shared cache: off by default (as outside a Next request, where it throws), or passing through / holding a copy.
const store = vi.hoisted(() => ({ mode: "off" as "off" | "on" | "held", held: null as unknown }))
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => async () => {
    if (store.mode === "off") throw new Error("Invariant: incrementalCache missing in unstable_cache")
    if (store.mode === "held") return store.held
    store.held = JSON.parse(JSON.stringify(await fn()))
    return store.held
  },
}))
const rangeOf = (calls: Array<[string, unknown[]]>) => calls.find(([m]) => m === "range")![1] as [number, number]

beforeEach(() => { __resetMflBrowseCaches(); store.mode = "off"; store.held = null; state.log = []; state.answer = null })

describe("readMflClubs", () => {
  const league = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1))
  it("reads every page in one deterministic order", async () => {
    const all = league(2300)
    state.answer = (_t, calls) => { const [a, b] = rangeOf(calls); return { data: all.slice(a, b + 1), error: null, count: a === 0 ? 2300 : null } }
    const r = await readMflClubs()
    expect(r.ok && r.value.length).toBe(2300)
    expect(new Set(r.ok ? r.value.map((c) => c.id) : []).size).toBe(2300)
    expect(state.log.every((q) => q.calls.some(([m, a]) => m === "order" && a[0] === "nft_id"))).toBe(true)
  })
  it("a failed page, a short page or a missing count fails the whole list, never a shorter league", async () => {
    const all = league(2300)
    state.answer = (_t, calls) => { const [a, b] = rangeOf(calls); return a === 1000 ? { data: null, error: { message: "timeout" } } : { data: all.slice(a, b + 1), error: null, count: 2300 } }
    expect(await readMflClubs()).toEqual({ ok: false, error: "timeout" })
    state.answer = (_t, calls) => { const [a, b] = rangeOf(calls); return { data: all.slice(a, b + 1).slice(0, a === 2000 ? 5 : 1000), error: null, count: 2300 } }
    expect((await readMflClubs()).ok).toBe(false)
    state.answer = () => ({ data: league(3), error: null, count: null })
    expect((await readMflClubs()).ok).toBe(false)
  })
  it("a complete list is kept for ten minutes; a failure never is", async () => {
    state.answer = () => ({ data: null, error: { message: "x" } })
    expect((await readMflClubs(() => 0)).ok).toBe(false)
    state.answer = () => ({ data: league(3), error: null, count: 3 })
    expect((await readMflClubs(() => 1)).ok).toBe(true)
    const n = state.log.length
    await readMflClubs(() => MFL_BROWSE_TTL_MS)
    expect(state.log.length).toBe(n)
    await readMflClubs(() => MFL_BROWSE_TTL_MS + 2)
    expect(state.log.length).toBe(n + 1)
  })
  it("one failed try is tried again; two are a failed read, with the cache on or off", async () => {
    for (const mode of ["off", "on"] as const) {
      __resetMflBrowseCaches(); store.mode = mode
      let n = 0
      state.answer = () => (++n === 1 ? { data: null, error: { message: "read exceeded 8000ms" } } : { data: league(3), error: null, count: 3 })
      expect((await readMflClubs()).ok).toBe(true)
      __resetMflBrowseCaches(); state.log = []
      state.answer = () => ({ data: null, error: { message: "down" } })
      expect(await readMflClubs()).toEqual({ ok: false, error: "down" })
      expect(state.log).toHaveLength(2)
    }
  })
  it("the shared copy comes back exactly as it was read, and answers with the database down", async () => {
    state.answer = () => ({ data: [row(1, { image_url: "https://h/clubs/1/licenses/foundation.png" }), row(2, { division: null, country: "", city: null }), row(3, { image_url: "https://d13e14gtps4iwl.cloudfront.net/u/clubs/3/logo.webp" }), row(4, { image_url: null })], error: null, count: 4 })
    const direct = await readMflClubs()
    __resetMflBrowseCaches(); store.mode = "on"
    expect(await readMflClubs()).toEqual(direct)
    __resetMflBrowseCaches(); store.mode = "held"; state.log = []
    state.answer = () => ({ data: null, error: { message: "down" } })
    expect(await readMflClubs()).toEqual(direct)
    expect(state.log).toHaveLength(0)
  })
  it("every Club MFL has fits in one cache entry (Next refuses 2 MB)", async () => {
    const all = Array.from({ length: 11537 }, (_, i) => row(i + 1, { name: "A Club With A Rather Long Name", image_url: `https://d13e14gtps4iwl.cloudfront.net/u/clubs/${i + 1}/logo.webp?v=0123456789abcdef`, city: "Santa Cruz de la Sierra", country: "REPUBLIC_OF_IRELAND" }))
    state.answer = (_t, calls) => { const [a, b] = rangeOf(calls); return { data: all.slice(a, b + 1), error: null, count: a === 0 ? all.length : null } }
    store.mode = "on"
    expect((await readMflClubs()).ok).toBe(true)
    expect(JSON.stringify(JSON.stringify(store.held)).length) // Next stores the text of the text
      .toBeLessThan(2_000_000)
  })
  it("a licence nobody founded is marked, and an unnamed Club is not given a name", async () => {
    state.answer = () => ({ data: [row(1, { image_url: "https://h/clubs/1/licenses/foundation.png" }), row(2, { name: null, division: null, country: "", city: null })], error: null, count: 2 })
    const r = await readMflClubs()
    expect(r.ok && r.value.map((c) => c.founded)).toEqual([false, true])
    expect(r.ok && r.value[1]).toMatchObject({ name: "Club #2", division: null, country: null, city: null })
  })
})

describe("browseClubs", () => {
  const all = [club(1, { name: "Zeta", division: 1, country: "SPAIN", city: "José C. Paz" }), club(2, { name: "alpha", division: 2 }), club(3, { name: "Bravo", division: 2 }), club(4, { division: null, name: "NoDiv" }), club(5, { founded: false, name: "Club License #5" })]
  it("top division first, then name; a Club whose division was not read goes last; licences are left out", () => {
    const b = browseClubs(all, {})
    expect(b.rows.map((c) => c.name)).toEqual(["Zeta", "alpha", "Bravo", "NoDiv"])
    expect(b).toMatchObject({ matched: 4, founded: 4, page: 1, hasMore: false })
    expect(browseClubs(all, { sort: "name" }).rows.map((c) => c.name)).toEqual(["alpha", "Bravo", "NoDiv", "Zeta"])
  })
  it("search ignores case and accents and also matches the city", () => {
    expect(browseClubs(all, { q: "jose c" }).rows.map((c) => c.id)).toEqual([1])
    expect(browseClubs(all, { q: "ALPHA" }).rows.map((c) => c.id)).toEqual([2])
  })
  it("division chips keep every division reachable while one is chosen, and follow the other filters", () => {
    expect(browseClubs(all, { division: 2 })).toMatchObject({ matched: 2, divisions: [{ division: 1, clubs: 1 }, { division: 2, clubs: 2 }] })
    expect(browseClubs(all, { country: "SPAIN" }).divisions).toEqual([{ division: 1, clubs: 1 }])
  })
  it("a page past the end shows the last page, not an empty league", () => {
    const many = Array.from({ length: CLUBS_PER_PAGE + 1 }, (_, i) => club(i + 1))
    expect(browseClubs(many, { page: 1 })).toMatchObject({ page: 1, hasMore: true })
    expect(browseClubs(many, { page: 99 })).toMatchObject({ page: 2, hasMore: false })
    expect(browseClubs(many, { page: 99 }).rows).toHaveLength(1)
    expect(browseClubs([], { page: 3 })).toMatchObject({ page: 1, matched: 0, rows: [] })
  })
  it("names countries the way people write them", () => {
    expect(["SAUDI_ARABIA", "BOSNIA_AND_HERZEGOVINA", "COTE_D_IVOIRE", "KOREA_REPUBLIC"].map(countryLabel)).toEqual(["Saudi Arabia", "Bosnia and Herzegovina", "Côte d'Ivoire", "South Korea"])
  })
  it("addresses carry only what is set", () => {
    expect(clubsHref({ q: null, division: 4, page: null })).toBe("/mfl/market?view=clubs&division=4")
  })
})

describe("readLastClubSales", () => {
  it("keeps the newest sale of each Club and leaves out transfers and MFL's own sales", async () => {
    state.answer = () => ({ data: [{ nft_id: "7", price_usd: "40", sold_at: "b" }, { nft_id: 7, price_usd: 35, sold_at: "a" }], error: null })
    const r = await readLastClubSales([7, 8])
    expect(r.ok && [...r.value]).toEqual([[7, { priceUsd: 40, soldAt: "b" }]])
    expect(state.log[0].calls).toContainEqual(["gte", ["price_usd", 1]])
    expect(state.log[0].calls).toContainEqual(["eq", ["is_primary", false]])
  })
  it("no ids asks nothing; a failure or a full page is a failed read (an absence would not prove 'never sold')", async () => {
    expect((await readLastClubSales([])).ok).toBe(true)
    expect(state.log).toHaveLength(0)
    state.answer = () => ({ data: null, error: { message: "x" } })
    expect((await readLastClubSales([1])).ok).toBe(false)
    state.answer = () => ({ data: Array.from({ length: 1000 }, () => ({ nft_id: 1, price_usd: 2, sold_at: "a" })), error: null })
    expect((await readLastClubSales([1, 2])).ok).toBe(false)
  })
})

const slot = [{ type: "COMMON", count: "1", chances: { rare: "0.09", common: "90", limited: "9", legendary: "0" } }]
const tpl = (id: number, o: Record<string, unknown> = {}) => ({ id, name: "Limited Pack", type: "LIMITED", image_url: `https://d13e14gtps4iwl.cloudfront.net/packs/${id}.png`, is_openable: true, slots: slot, current_supply: 10, read_at: "2026-11-29T01:18:26Z", ...o })

describe("Pack types", () => {
  it("merges re-releases with the same name and slots whatever their key order; different slots stay apart", () => {
    const reordered = [{ chances: { common: "90", legendary: "0", limited: "9", rare: "0.09" }, count: "1", type: "COMMON" }]
    const types = packTypesFrom([tpl(98, { slots: reordered, current_supply: "5" }), tpl(52), tpl(24, { slots: null })])
    expect(types.map((t) => [t.id, t.templateIds, t.minted, t.imageUrl])).toEqual([[24, [24], 10, "https://d13e14gtps4iwl.cloudfront.net/packs/24.png"], [52, [52, 98], 15, "https://d13e14gtps4iwl.cloudfront.net/packs/98.png"]])
  })
  it("MFL's test templates and types never minted are not products", () => {
    expect(packTypesFrom([tpl(1, { name: "Testing 1" }), tpl(10, { name: "Clubs Testing" }), tpl(107, { current_supply: 0 }), tpl(9, { name: null })])).toEqual([])
  })
  it("slots: chances highest first, zeros left out, malformed entries dropped", () => {
    expect(parseSlots(slot)).toEqual([{ type: "COMMON", count: 1, chances: [{ rarity: "common", pct: 90 }, { rarity: "limited", pct: 9 }, { rarity: "rare", pct: 0.09 }] }])
    expect(parseSlots([{ type: "COMMON", count: "x" }, { count: 1 }, null])).toEqual([])
    expect(parseSlots(null)).toEqual([])
  })
  it("a template id finds its type through any release", () => {
    const types = packTypesFrom([tpl(52), tpl(98)])
    expect(packTypeOf(types, 98)?.id).toBe(52)
    expect(packTypeOf(types, 5)).toBeNull()
    expect(packTypeOf(types, null)).toBeNull()
  })
  it("one Pack's type comes from its mint; never minted is null; either failed read is a failure", async () => {
    const answer = (mint: Res) => (t: string): Res => (t === "mfl_pack_mints" ? mint : { data: [tpl(52), tpl(98)], error: null })
    state.answer = answer({ data: { template_id: "98" }, error: null })
    const r = await readMflPackTypeForPack(5)
    expect(r.ok && r.value?.id).toBe(52)
    state.answer = answer({ data: null, error: null })
    expect(await readMflPackTypeForPack(5)).toEqual({ ok: true, value: null })
    state.answer = answer({ data: null, error: { message: "x" } })
    expect((await readMflPackTypeForPack(5)).ok).toBe(false)
    __resetMflBrowseCaches()
    state.answer = (t) => (t === "mfl_pack_mints" ? { data: { template_id: 98 }, error: null } : { data: null, error: { message: "down" } })
    expect(await readMflPackTypeForPack(5)).toEqual({ ok: false, error: "down" })
    expect((await readMflPackTypes()).ok).toBe(false)
  })
})

describe("readRecentPackSales", () => {
  const sales = Array.from({ length: 300 }, (_, i) => ({ nft_id: i + 1, price_usd: "14.99", sold_at: "2026-12-10", is_primary: true, venue: "v", transaction_hash: `t${i}` }))
  it("types each sale from its mint, in bounded id lists; a Pack with no mint record keeps a null type", async () => {
    state.answer = (t, calls) => t === "flow_item_sales" ? { data: sales, error: null } : { data: (calls.find(([m]) => m === "in")![1][1] as number[]).filter((id) => id !== 3).map((id) => ({ pack_id: id, template_id: 98 })), error: null }
    const r = await readRecentPackSales()
    expect(r.ok && r.value.length).toBe(300)
    expect(r.ok && [r.value[0].templateId, r.value[2].templateId]).toEqual([98, null])
    expect(state.log.filter((q) => q.table === "mfl_pack_mints").every((q) => (q.calls.find(([m]) => m === "in")![1][1] as number[]).length <= 250)).toBe(true)
  })
  it("a failed mint read fails the list: untyped sales would read as 'none was this type'", async () => {
    state.answer = (t) => (t === "flow_item_sales" ? { data: sales, error: null } : { data: null, error: { message: "x" } })
    expect((await readRecentPackSales()).ok).toBe(false)
    state.answer = () => ({ data: null, error: { message: "y" } })
    expect(await readRecentPackSales()).toEqual({ ok: false, error: "y" })
  })
})

describe("showableArt", () => {
  it("keeps art on a host pages may load, and drops the test templates' host, a lookalike and junk", () => {
    expect(showableArt("https://d13e14gtps4iwl.cloudfront.net/packs/1.png")).toBe(true)
    for (const bad of ["https://d3li26z37l6xaz.cloudfront.net/x.png", "https://d13e14gtps4iwl.cloudfront.net.evil.com/x.png", "img1", "", null, 7]) expect(showableArt(bad)).toBe(false)
    // an older release's good art is used when the newest one's cannot be shown
    const [t] = packTypesFrom([tpl(1), tpl(2, { image_url: "https://d3li26z37l6xaz.cloudfront.net/x.png" })])
    expect(t.imageUrl).toBe("https://d13e14gtps4iwl.cloudfront.net/packs/1.png")
  })
})

describe("readPackTypePulls", () => {
  const stat = { opened_90d: 3, openers_90d: 2, pulled_rated_90d: 9, ratings: [{ band: 0, players: 7 }, { band: 85, players: 2 }], best: [{ nft_id: "5", name: "", overall: 85, positions: null, delivered_at: null }], computed_at: "2026-12-24T18:30:00Z" }
  it("best group first; a gap stays a gap", async () => {
    state.answer = () => ({ data: stat, error: null })
    expect(await readPackTypePulls(51)).toEqual({ ok: true, value: { opened: 3, openers: 2, rated: 9, bands: [{ from: 85, players: 2 }, { from: 0, players: 7 }], best: [{ id: 5, name: null, overall: 85, positions: [], deliveredAt: null }], computedAt: "2026-12-24T18:30:00Z" } })
    expect(state.log[0].calls).toContainEqual(["eq", ["id", 51]])
  })
  it("no row is 'not counted yet'; an error or an odd shape is a failed read", async () => {
    state.answer = () => ({ data: null, error: null })
    expect(await readPackTypePulls(51)).toEqual({ ok: true, value: null })
    state.answer = () => ({ data: null, error: { message: "timeout" } })
    expect(await readPackTypePulls(51)).toEqual({ ok: false, error: "timeout" })
    state.answer = () => ({ data: { ...stat, ratings: null }, error: null })
    expect((await readPackTypePulls(51)).ok).toBe(false)
  })
})

describe("promotions and relegations", () => {
  const mv = { club_id: "7", name: "Zeta", old_division: 9, new_division: 8, old_read_at: "2026-11-29T05:00:00Z", seen_at: "2026-12-24T18:57:00Z" }
  it("reads the window's counts and Clubs; a row with no move or no name is not invented", async () => {
    state.answer = () => ({ data: { promoted: 6, relegated: 13, rows: [mv, { ...mv, club_id: 8, name: null, old_division: 3, new_division: 4 }, { ...mv, new_division: 9 }] }, error: null })
    const r = await readDivisionMoves()
    expect(r).toEqual({ ok: true, value: { promoted: 6, relegated: 13, rows: [
      { id: 7, name: "Zeta", from: 9, to: 8, oldReadAt: "2026-11-29T05:00:00Z", seenAt: "2026-12-24T18:57:00Z" },
      { id: 8, name: "Club #8", from: 3, to: 4, oldReadAt: "2026-11-29T05:00:00Z", seenAt: "2026-12-24T18:57:00Z" },
    ] } })
    for (const a of [{ data: null, error: { message: "x" } }, { data: { rows: [] }, error: null }, { data: null, error: null }]) { state.answer = () => a; expect((await readDivisionMoves()).ok).toBe(false) }
  })
  it("one Club: its latest move, none seen, or a failed read", async () => {
    state.answer = () => ({ data: [mv], error: null })
    expect(await readClubMove(7)).toMatchObject({ ok: true, value: { from: 9, to: 8 } })
    state.answer = () => ({ data: [], error: null })
    expect(await readClubMove(7)).toEqual({ ok: true, value: null })
    state.answer = () => ({ data: null, error: { message: "timeout" } })
    expect(await readClubMove(7)).toEqual({ ok: false, error: "timeout" })
  })
})
