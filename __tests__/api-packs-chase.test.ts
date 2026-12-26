import { describe, it, expect, beforeEach, vi } from "vitest"

// GET /api/packs/chase — Top Shot-only "Chase left" read. Pins: a non-Top-Shot
// collection is REFUSED with no rows (substitution rule); a failed page fails
// the whole response (no partial ranked list); paging reads past PostgREST's
// 1000-row cap; the tier filter and availability gate are asked of the DB.

const state: {
  atlasPages: any[][]
  atlasErrAt: number | null
  meta: any[]
  metaErr: boolean
  calls: Array<[string, string, ...any[]]>
  // topshot_confirmed_opens_as_of answers by dist id: a count, or "err" for a failed read.
  asOf: Record<string, number | "err">
  asOfCalls: string[]
} = { atlasPages: [[]], atlasErrAt: null, meta: [], metaErr: false, calls: [], asOf: {}, asOfCalls: [] }

vi.mock("@/lib/collections", () => ({
  COLLECTION_UUID_BY_SLUG: { "nba-top-shot": "uuid-ts", "nfl-all-day": "uuid-ad" },
}))

vi.mock("@/lib/supabase", () => {
  const make = (table: string) => {
    let from = 0
    let inIds: any[] | null = null
    const b: any = {
      select: () => b,
      eq: (...a: any[]) => { state.calls.push([table, "eq", ...a]); return b },
      gt: (...a: any[]) => { state.calls.push([table, "gt", ...a]); return b },
      gte: (...a: any[]) => { state.calls.push([table, "gte", ...a]); return b },
      or: (...a: any[]) => { state.calls.push([table, "or", ...a]); return b },
      in: (...a: any[]) => { state.calls.push([table, "in", ...a]); inIds = a[1]; return b },
      order: () => b,
      range: (f: number) => { from = f; return b },
      then: (resolve: any) => {
        if (table === "topshot_atlas_dists") {
          const page = from / 1000
          if (state.atlasErrAt === page) return resolve({ data: null, error: { message: "boom" } })
          return resolve({ data: state.atlasPages[page] ?? [], error: null })
        }
        if (table === "pack_table_rows" && state.metaErr) return resolve({ data: null, error: { message: "meta boom" } })
        if (table === "pack_table_rows" && inIds) {
          return resolve({ data: state.meta.filter((m) => inIds!.includes(m.dist_id)), error: null })
        }
        return resolve({ data: from === 0 ? state.meta : [], error: null })
      },
    }
    return b
  }
  const rpc = (name: string, args: { p_dist_id: string }) => {
    if (name !== "topshot_confirmed_opens_as_of") throw new Error(`unexpected rpc ${name}`)
    state.asOfCalls.push(args.p_dist_id)
    const c = state.asOf[args.p_dist_id]
    return Promise.resolve(c === "err" || c === undefined ? { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } } : { data: c, error: null })
  }
  return { supabaseAdmin: { from: (t: string) => make(t), rpc } }
})

import { GET } from "@/app/api/packs/chase/route"

const req = (url: string) => ({ url }) as any
const fresh = () => new Date(Date.now() - 3600_000).toISOString()

function atlasRow(id: string, over: Record<string, unknown> = {}) {
  // Every tier, as Dapper sends it: a Common tier keeps the payload self-consistent
  // (3 moments per pack now and at launch) whatever unopened count a case overrides.
  const unopened = Number((over as { unopened_count?: number }).unopened_count ?? 10)
  return {
    dist_id: id,
    title: `Pack ${id}`,
    summary_fetched_at: fresh(),
    unopened_count: 10,
    total_pack_count: 100,
    remaining_by_tier: { legendary: "1", common: String(3 * unopened - 1) },
    original_by_tier: { legendary: "2", common: "298" },
    ...over,
  }
}

beforeEach(() => {
  state.atlasPages = [[]]
  state.atlasErrAt = null
  state.meta = []
  state.metaErr = false
  state.calls = []
  state.asOf = {}
  state.asOfCalls = []
})

describe("GET /api/packs/chase", () => {
  it("400s without a collection", async () => {
    expect((await GET(req("https://t/api/packs/chase"))).status).toBe(400)
  })

  it("refuses another collection with no rows rather than answering with Top Shot's", async () => {
    const res = await GET(req("https://t/api/packs/chase?collection=nfl-all-day"))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
    expect(state.calls).toHaveLength(0)
  })

  it("returns ranked rows and asks the DB for the tier filter", async () => {
    state.atlasPages = [[atlasRow("1"), atlasRow("2", { unopened_count: 5 })]]
    const res = await GET(req("https://t/api/packs/chase?collection=nba-top-shot&tier=legendary"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows.map((r: any) => r.distId)).toEqual(["2", "1"])
    expect(body.total).toBe(2)
    expect(state.calls).toContainEqual(["topshot_atlas_dists", "gt", "remaining_by_tier->>legendary", "0"])
    expect(state.calls).toContainEqual(["topshot_atlas_dists", "gt", "unopened_count", 0])
  })

  it("reads past the 1000-row cap", async () => {
    const page0 = Array.from({ length: 1000 }, (_, i) => atlasRow(String(i)))
    state.atlasPages = [page0, [atlasRow("5000", { unopened_count: 1 })]]
    const body = await (await GET(req("https://t/api/packs/chase?collection=nba-top-shot&limit=1"))).json()
    expect(body.total).toBe(1001)
    expect(body.rows[0].distId).toBe("5000")
  })

  it("a failed later page fails the response — never a partial ranked list", async () => {
    state.atlasPages = [Array.from({ length: 1000 }, (_, i) => atlasRow(String(i)))]
    state.atlasErrAt = 1
    const res = await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
  })

  it("buyableOnly gates availability on a fresh stamp in the query", async () => {
    state.atlasPages = [[atlasRow("1")]]
    await GET(req("https://t/api/packs/chase?collection=nba-top-shot&buyableOnly=true"))
    expect(state.calls).toContainEqual(["pack_table_rows", "or", "primary_available.eq.true,secondary_available.eq.true"])
    expect(state.calls.some((c) => c[0] === "pack_table_rows" && c[1] === "gte" && c[2] === "ev_snapshotted_at")).toBe(true)
  })

  it("reads pack metadata only for the Atlas dists, by id, in chunks of at most 200", async () => {
    const page0 = Array.from({ length: 1000 }, (_, i) => atlasRow(String(i)))
    state.atlasPages = [page0, [atlasRow("5000")]]
    state.meta = [{ dist_id: "5000", title: "Meta 5000", image_url: null, primary_available: true, secondary_available: false, ev_snapshotted_at: fresh(), observed_packs_opened: 0 }]
    await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))
    const inCalls = state.calls.filter((c) => c[0] === "pack_table_rows" && c[1] === "in")
    expect(inCalls.length).toBe(6)
    const asked = inCalls.flatMap((c) => c[3] as string[])
    expect(inCalls.every((c) => (c[3] as string[]).length <= 200)).toBe(true)
    expect(new Set(asked).size).toBe(1001)
    expect(asked).toContain("5000")
  })

  it("a failed metadata chunk fails the response — never rows missing their pack data", async () => {
    state.atlasPages = [[atlasRow("1")]]
    state.metaErr = true
    const res = await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).rows).toBeUndefined()
  })
})

// 2026-12-26: a pack the all-time count refutes is re-read at its payload's own stamp. When THAT read fails
// the pack is dropped exactly as a refuted pack is, and the list came back shorter with nothing said. The
// answer now counts those packs and is not kept five minutes plus fifteen stale.
describe("GET /api/packs/chase says how many packs it could not check", () => {
  // Atlas: 100 minted, 10 sealed, so 90 opened. An all-time observed count of 95 refutes it.
  const meta = (id: string, over: Record<string, unknown> = {}) => ({
    dist_id: id, title: `Meta ${id}`, image_url: null, primary_available: true, secondary_available: false,
    ev_snapshotted_at: fresh(), observed_packs_opened: 95, ...over,
  })
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {})

  it("a failed as-of read: the pack is left out, counted as unchecked, and the answer is kept one minute", async () => {
    const spy = quiet()
    state.atlasPages = [[atlasRow("1"), atlasRow("2")]]
    state.meta = [meta("1", { observed_packs_opened: 0 }), meta("2")]
    state.asOf = { "2": "err" }
    const res = await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows.map((r: any) => r.distId)).toEqual(["1"])
    expect(body.unchecked).toBe(1)
    expect(res.headers.get("cache-control")).toBe("s-maxage=60")
    expect(res.headers.get("cache-control")).not.toMatch(/stale-while-revalidate/)
    expect(state.asOfCalls).toEqual(["2"])
    spy.mockRestore()
  })

  it("the as-of read answers and admits the pack: listed, nothing unchecked, the usual five minutes", async () => {
    state.atlasPages = [[atlasRow("1"), atlasRow("2")]]
    state.meta = [meta("1", { observed_packs_opened: 0 }), meta("2")]
    state.asOf = { "2": 88 }
    const res = await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))
    const body = await res.json()
    expect(body.rows.map((r: any) => r.distId).sort()).toEqual(["1", "2"])
    expect(body.unchecked).toBe(0)
    expect(res.headers.get("cache-control")).toBe("s-maxage=300, stale-while-revalidate=900")
  })

  it("the as-of read answers and still refutes: that pack is refuted, NOT unchecked", async () => {
    state.atlasPages = [[atlasRow("2")]]
    state.meta = [meta("2")]
    state.asOf = { "2": 93 }
    const res = await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))
    const body = await res.json()
    expect(body.rows).toEqual([])
    expect(body.refuted).toBe(1)
    expect(body.unchecked).toBe(0)
    expect(res.headers.get("cache-control")).toBe("s-maxage=300, stale-while-revalidate=900")
  })

  it("nothing refuted: no as-of read at all, and unchecked is a 0 the client can read", async () => {
    state.atlasPages = [[atlasRow("1")]]
    state.meta = [meta("1", { observed_packs_opened: 90 })]
    const body = await (await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))).json()
    expect(state.asOfCalls).toEqual([])
    expect(body.unchecked).toBe(0)
    expect(body.rows).toHaveLength(1)
  })

  it("Buyable only counts just the unchecked packs that view could have listed", async () => {
    const spy = quiet()
    state.atlasPages = [[atlasRow("2"), atlasRow("3")]]
    // 3 is not for sale anywhere: "Buyable only" would not list it, so it is not missing from that list.
    state.meta = [meta("2"), meta("3", { primary_available: false, secondary_available: false })]
    state.asOf = { "2": "err", "3": "err" }
    const all = await (await GET(req("https://t/api/packs/chase?collection=nba-top-shot"))).json()
    expect(all.unchecked).toBe(2)
    // the buyable query asks the DB for available rows only, so the mock hands back just pack 2
    state.meta = [meta("2")]
    const buyable = await (await GET(req("https://t/api/packs/chase?collection=nba-top-shot&buyableOnly=true"))).json()
    expect(buyable.unchecked).toBe(1)
    spy.mockRestore()
  })

  it("a buyable-only pack whose availability stamp is old is not counted (the view would not list it)", async () => {
    const spy = quiet()
    state.atlasPages = [[atlasRow("2")]]
    state.meta = [meta("2", { ev_snapshotted_at: new Date(Date.now() - 400 * 3600_000).toISOString() })]
    state.asOf = { "2": "err" }
    const body = await (await GET(req("https://t/api/packs/chase?collection=nba-top-shot&buyableOnly=true"))).json()
    expect(body.unchecked).toBe(0)
    spy.mockRestore()
  })
})
