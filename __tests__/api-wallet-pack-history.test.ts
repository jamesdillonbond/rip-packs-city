import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/wallet/pack-history. requireUser() runs
// first and throws a 401 Response when unauthenticated → fail-closed 401 before
// the wallet guard. Success path: a signed-in user whose requested wallet is a
// verified saved_wallet reaches get_wallet_pack_history. The 2026-07-28 Gap-C+
// pass adds the previously-dark branches: the wallet/collection/status param
// 400s, slug normalization (hyphen↔DB form), the limit clamp, the verify-lookup
// 500, and the RPC error + thrown-RPC 500 legs.

const state: { user: any; owned: any; rpc: any; rpcParams: any; rpcThrows: boolean; cacheRpc: any; lastGoodRpc: unknown; saves: Array<{ p_result: unknown }>; liveCalls: number; liveDelayMs: number } = {
  liveDelayMs: 0,
  cacheRpc: null,
  lastGoodRpc: null,
  saves: [],
  liveCalls: 0,
  user: null,
  owned: { data: [], error: null },
  rpc: { data: null, error: null },
  rpcParams: null,
  rpcThrows: false,
}

vi.mock("@/lib/supabase", () => {
  const b: any = {
    select: () => b, eq: () => b, not: () => b, limit: () => b,
    then: (resolve: any) => resolve(state.owned),
  }
  return {
    supabaseAdmin: {
      from: () => b,
      rpc: async (_fn: string, params: any) => {
        if (_fn === "read_wallet_pack_history_cache" && state.cacheRpc) return state.cacheRpc
        if (_fn === "read_wallet_pack_history_last_good") return state.lastGoodRpc ?? { data: null, error: null }
        if (_fn === "save_wallet_pack_history_last_good") { state.saves.push(params); return { data: null, error: null } }
        if (_fn === "get_wallet_pack_history") state.liveCalls++
        state.rpcParams = params
        if (state.rpcThrows) throw new Error("rpc exploded")
        if (_fn === "get_wallet_pack_history" && state.liveDelayMs) await new Promise((r) => setTimeout(r, state.liveDelayMs))
        return state.rpc
      },
    },
  }
})
const oldSales = vi.hoisted(() => vi.fn(async (_db: unknown, _slug: string, _ids: string[]) => new Map<string, number>()))
vi.mock("@/lib/packs/old-sale-share", async (orig) => ({ ...(await orig<typeof import("@/lib/packs/old-sale-share")>()), readOldSaleHeavy: oldSales }))
// The route requests a background holdings sync in after(); stub it so the
// request scope is not required and the sync call is observable.
const afterCalls: Array<() => unknown> = []
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => unknown) => { afterCalls.push(fn) } }
})
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!state.user)
      throw new Response(JSON.stringify({ error: "Authentication required" }), {
        status: 401, headers: { "Content-Type": "application/json" },
      })
    return state.user
  },
}))

import { GET } from "@/app/api/wallet/pack-history/route"

const req = (u: string) => ({ nextUrl: new URL(u) }) as any

beforeEach(() => {
  state.user = null
  state.owned = { data: [], error: null }
  state.rpc = { data: null, error: null }
  state.rpcParams = null
  state.rpcThrows = false
  state.cacheRpc = null
  state.lastGoodRpc = null
  state.saves = []
  state.liveCalls = 0
  state.liveDelayMs = 0
  afterCalls.length = 0
})

const verified = () => {
  state.user = { id: "u1" }
  state.owned = { data: [{ wallet_addr: "0xabc" }], error: null }
  state.rpc = { data: {}, error: null }
}

describe("GET /api/wallet/pack-history", () => {
  it("401s when unauthenticated (requireUser fail-closed)", async () => {
    expect((await GET(req("https://t/api/wallet/pack-history?wallet=0xabc"))).status).toBe(401)
  })

  it("400s without a wallet param", async () => {
    state.user = { id: "u1" }
    const res = await GET(req("https://t/api/wallet/pack-history"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("wallet required")
  })

  it("400s on an unknown collection", async () => {
    state.user = { id: "u1" }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&collection=pokemon"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("unknown collection")
  })

  it("400s on an invalid status", async () => {
    state.user = { id: "u1" }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=teleported"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("invalid status")
  })

  it("403s when the wallet is not a verified saved_wallet", async () => {
    state.user = { id: "u1" }
    state.owned = { data: [], error: null }
    expect((await GET(req("https://t/api/wallet/pack-history?wallet=0xabc"))).status).toBe(403)
  })

  it("500s when the verify lookup errors", async () => {
    state.user = { id: "u1" }
    state.owned = { data: null, error: { message: "lookup down" } }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("lookup down")
  })

  it("200s and returns the RPC payload for a verified wallet", async () => {
    verified()
    state.rpc = { data: { total: 3, packs: [{ pack_nft_id: "p1" }] }, error: null }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.total).toBe(3)
    // status=all default → NULL to the RPC; default limit 50 / offset 0
    expect(state.rpcParams.p_status).toBeNull()
    expect(state.rpcParams.p_limit).toBe(50)
    expect(state.rpcParams.p_offset).toBe(0)
    expect(res.headers.get("Cache-Control")).toContain("no-store")
  })

  it("normalizes a hyphen-form collection slug to the DB form", async () => {
    verified()
    await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&collection=nba-top-shot"))
    expect(state.rpcParams.p_collection_slug).toBe("nba_top_shot")
  })

  it("accepts a DB-form collection slug unchanged", async () => {
    verified()
    await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&collection=nba_top_shot"))
    expect(state.rpcParams.p_collection_slug).toBe("nba_top_shot")
  })

  it("passes an allowlisted status through and clamps the limit to 200", async () => {
    verified()
    await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=sold_any&limit=9999"))
    expect(state.rpcParams.p_status).toBe("sold_any")
    expect(state.rpcParams.p_limit).toBe(200)
  })

  // 2026-11-26 (v38): the binder's Packs filters. Applied in the RPC before the page; an unknown value is a
  // 400, never dropped -- a binder that asked for winners and got every pack would read as an answer.
  it("passes search / tier / outcome / sort to the RPC, normalised", async () => {
    verified()
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=held&q=%20Rookie%20Debut%20&tier=RARE&outcome=UP&sort=value_desc"))
    expect(res.status).toBe(200)
    expect(state.rpcParams.p_search).toBe("Rookie Debut")
    expect(state.rpcParams.p_tier).toBe("rare")
    expect(state.rpcParams.p_outcome).toBe("up")
    expect(state.rpcParams.p_sort).toBe("value_desc")
  })

  it("sends NULL for every absent filter, and outcome=all as no filter", async () => {
    verified()
    await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&outcome=all"))
    expect(state.rpcParams.p_search).toBeNull()
    expect(state.rpcParams.p_tier).toBeNull()
    expect(state.rpcParams.p_outcome).toBeNull()
    expect(state.rpcParams.p_sort).toBeNull()
  })

  it.each([
    ["sort=cheapest", "invalid sort"],
    ["outcome=sideways", "invalid outcome"],
    ["tier=%25rare", "invalid tier"],
    ["q=" + "x".repeat(81), "longer than 80"],
  ])("400s on %s, before any read", async (qs, msg) => {
    verified()
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&" + qs))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain(msg)
    expect(state.rpcParams).toBeNull()
  })

  it("schedules a background holdings sync for the wallet, and only after the ownership check", async () => {
    verified()
    const rpcNames: string[] = []
    const origRpc = (await import("@/lib/supabase")).supabaseAdmin.rpc as any
    ;((await import("@/lib/supabase")).supabaseAdmin as any).rpc = async (fn: string, params: any) => { rpcNames.push(fn); return origRpc(fn, params) }
    const res = await GET(req("http://x/api/wallet/pack-history?wallet=0xABC"))
    expect(res.status).toBe(200)
    expect(afterCalls).toHaveLength(2) // the sync, then the last-good save (2026-12-21)
    await afterCalls[0]()
    expect(rpcNames).toContain("request_wallet_pack_sync")
    // 2026-09-26: and the per-pack pull-list walk that prices every rip.
    expect(rpcNames).toContain("request_wallet_pack_pulls")
    ;((await import("@/lib/supabase")).supabaseAdmin as any).rpc = origRpc
  })

  it("does NOT schedule a sync for a wallet that is not saved on the account", async () => {
    state.user = { id: "u1" }
    state.owned = { data: [], error: null }
    const res = await GET(req("http://x/api/wallet/pack-history?wallet=0xabc"))
    expect(res.status).toBe(403)
    expect(afterCalls).toHaveLength(0)
  })

  it("500s when the history RPC returns an error", async () => {
    verified()
    state.rpc = { data: null, error: { message: "rpc boom" } }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("rpc boom")
  })

  it("500s (caught) when the history RPC throws", async () => {
    verified()
    state.rpcThrows = true
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("rpc exploded")
  })
})

describe("heavy-wallet cache (2026-12-14)", () => {
  const copy = (age: number) => ({
    data: { result: { total_count: 35442, packs: [] }, computed_at: "2026-12-15T06:23:00Z", age_seconds: age },
    error: null,
  })
  it("serves a fresh precomputed copy without the live read, and says it is one", async () => {
    verified()
    state.cacheRpc = copy(600)
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=ripped"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.total_count).toBe(35442)
    expect(body.cache).toEqual({ computed_at: "2026-12-15T06:23:00Z", age_seconds: 600, stale: false })
    expect(state.liveCalls).toBe(0)
  })
  it("an old copy is not served while the live read works", async () => {
    verified()
    state.cacheRpc = copy(4 * 3600)
    state.rpc = { data: { total_count: 1 }, error: null }
    const body = await (await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=ripped"))).json()
    expect(state.liveCalls).toBe(1)
    expect(body.total_count).toBe(1)
    expect(body.cache).toBeUndefined()
  })
  it("an old copy stands in for a failed live read, labelled stale", async () => {
    verified()
    state.cacheRpc = copy(4 * 3600)
    state.rpc = { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=ripped"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.cache.stale).toBe(true)
    expect(body.total_count).toBe(35442)
  })
  it("no copy and a failed live read is still an error, never an empty history", async () => {
    verified()
    state.rpc = { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }
    const res = await GET(req("https://t/api/wallet/pack-history?wallet=0xabc&status=ripped"))
    expect(res.status).toBeGreaterThanOrEqual(500)
  })
})

// 2026-12-21: the quiet refresh's change check. Same ownership gate as the list; never a false "unchanged".
describe("probe=1", () => {
  const url = "https://t/api/wallet/pack-history?wallet=0xabc&probe=1"
  it("answers the stamp alone, for a wallet on the account", async () => {
    state.user = { id: "u1" }
    state.owned = { data: [{ wallet_addr: "0xabc" }], error: null }
    state.rpc = { data: "1.2.3", error: null }
    const res = await GET(req(url))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ stamp: "1.2.3" })
  })
  it("is refused for a wallet that is not on the account", async () => {
    state.user = { id: "u1" }
    state.rpc = { data: "1.2.3", error: null }
    expect((await GET(req(url))).status).toBe(403)
  })
  it("a failed check is an error, not a stamp", async () => {
    state.user = { id: "u1" }
    state.owned = { data: [{ wallet_addr: "0xabc" }], error: null }
    state.rpc = { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }
    const res = await GET(req(url))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.json()).not.toHaveProperty("stamp")
  })
})

// 2026-12-21: any wallet's last good first page stands in for a slow or failed live read.
describe("last good copy", () => {
  const good = { data: { result: { total_count: 513, packs: [] }, computed_at: "2026-12-22T04:00:00Z", age_seconds: 900 }, error: null }
  const failed = { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }
  const list = "https://t/api/wallet/pack-history?wallet=0xabc&limit=50"
  it("stands in for a failed live read, labelled stale with its time", async () => {
    verified()
    state.lastGoodRpc = good
    state.rpc = failed
    const res = await GET(req(list))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.total_count).toBe(513)
    expect(body.cache).toEqual({ computed_at: "2026-12-22T04:00:00Z", age_seconds: 900, stale: true })
  })
  // 2026-12-22: a cold load waited 8 s for the copy, and a read slower than the wait never refreshed it.
  it("shows after 3 s, and the same live read finishes behind it and is saved", async () => {
    vi.useFakeTimers()
    try {
      verified()
      state.lastGoodRpc = good
      state.rpc = { data: { total_count: 514, packs: [] }, error: null }
      state.liveDelayMs = 12_000
      const answer = GET(req(list))
      await vi.advanceTimersByTimeAsync(3_100)
      expect((await (await answer).json()).cache.stale).toBe(true)
      expect(state.saves).toHaveLength(0)
      const behind = Promise.all(afterCalls.splice(0).map((fn) => fn()))
      await vi.advanceTimersByTimeAsync(10_000)
      await behind
      expect(state.saves.map((s) => s.p_result)).toEqual([{ total_count: 514, packs: [] }])
      expect(state.liveCalls).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
  it("never replaces a live read that worked", async () => {
    verified()
    state.lastGoodRpc = good
    state.rpc = { data: { total_count: 1, packs: [] }, error: null }
    const body = await (await GET(req(list))).json()
    expect(body.total_count).toBe(1)
    expect(body.cache).toBeUndefined()
  })
  it("is saved from a good plain first page only", async () => {
    verified()
    state.rpc = { data: { total_count: 1, packs: [] }, error: null }
    await GET(req(list))
    for (const fn of afterCalls.splice(0)) await fn()
    expect(state.saves).toHaveLength(1)
    expect(state.saves[0].p_result).toEqual({ total_count: 1, packs: [] })
    for (const extra of ["&offset=50", "&q=rookie", "&tier=rare", "&outcome=up", "&sort=oldest"]) await GET(req(list + extra))
    for (const fn of afterCalls.splice(0)) await fn()
    expect(state.saves).toHaveLength(1)
  })
  it("a filtered read that fails is an error, never the unfiltered copy", async () => {
    verified()
    state.lastGoodRpc = good
    state.rpc = failed
    expect((await GET(req(list + "&q=rookie"))).status).toBeGreaterThanOrEqual(500)
  })
})

describe("a sealed pack whose rip EV beats its ask only on old sales (2026-12-30)", () => {
  it("is marked; only sealed packs at or above their ask are looked up", async () => {
    state.user = { id: "u1" }
    state.owned = { data: [{ wallet_addr: "0xabc" }], error: null }
    const pack = (dist_id: string, o: object = {}) => ({ dist_id, status: "held", collection_slug: "nfl_all_day", lowest_ask_usd: 350, pack_gross_ev_usd: 490, ...o })
    state.rpc = { data: { packs: [pack("4341"), pack("2", { pack_gross_ev_usd: 10 }), pack("3", { status: "sold" }), pack("5")] }, error: null }
    oldSales.mockClear()
    oldSales.mockResolvedValueOnce(new Map([["4341", 98]]))
    const res = await GET({ nextUrl: new URL("https://t/api/wallet/pack-history?wallet=0xabc&status=held") } as any)
    const { packs } = await res.json()
    expect(oldSales.mock.calls.map((c) => [c[1], c[2]])).toEqual([["nfl_all_day", ["4341", "5"]]])
    expect(packs.map((p: any) => p.ev_old_sale_pct ?? null)).toEqual([98, null, null, null])
  })
})
