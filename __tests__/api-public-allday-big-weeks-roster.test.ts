import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-24: "your players" on Big Weeks. A failed lookup or wallet read is a 5xx, never an empty roster; only a confirmed
// "no such user" is a 404; an unindexed wallet carries its scan state so the page never says it holds nothing.
const s: { rpc: any; scan: any; resolve: any; rpcCalls: any[] } = { rpc: null, scan: null, resolve: null, rpcCalls: [] }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: (fn: string, args: unknown) => { s.rpcCalls.push([fn, args]); return Promise.resolve(s.rpc) },
    from: () => { const q: any = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve(s.scan) }; return q },
  },
  supabase: {},
}))
vi.mock("@/lib/chains/flow/topshot-username-resolve", () => ({
  resolveTopShotUsernameCacheAware: async () => { if (s.resolve instanceof Error) throw s.resolve; return s.resolve },
}))
import { GET } from "@/app/api/public/insights/allday-big-weeks/roster/route"

const W = "0x00000000000000ab"
const get = (q: string) => GET({ url: `https://t/api/public/insights/allday-big-weeks/roster${q}` } as any)
const empty = { wallet: W, moments: 0, player_moments: 0, players: [] }
beforeEach(() => {
  s.rpc = { data: { wallet: W, moments: 9, player_moments: 9, players: [{ espn_id: "e1", moments: 9, editions: 2, fmv_usd: 1.2 }] }, error: null }
  s.scan = { data: null, error: null }
  s.resolve = { found: true, walletAddress: W, username: "trev" }
  s.rpcCalls = []
})

describe("GET allday-big-weeks/roster", () => {
  it("a username resolves to its wallet; an address is read as is; never cached", async () => {
    const r = await get("?wallet=trev")
    expect(await r.json()).toMatchObject({ index_state: "indexed", meta: { username: "trev" }, roster: { moments: 9, players: [{ espn_id: "e1" }] } })
    expect(r.headers.get("cache-control")).toBe("no-store")
    await get(`?wallet=${W}`)
    expect(s.rpcCalls.map((c) => c[1])).toEqual([{ p_wallet: W }, { p_wallet: W }])
  })
  it("nothing or nonsense is a 400; a confirmed missing user is a 404 and reads no wallet", async () => {
    expect((await get("")).status).toBe(400)
    expect((await get("?wallet=a%20b")).status).toBe(400)
    s.resolve = { found: false, reason: "username_not_found_on_topshot" }
    const r = await get("?wallet=ghost")
    expect(r.status).toBe(404)
    expect((await r.json()).code).toBe("username_not_found")
    expect(s.rpcCalls).toEqual([])
  })
  it("a lookup that failed, a wallet read that failed and an unknown shape are all 5xx with no roster", async () => {
    for (const set of [
      () => { s.resolve = { found: false, reason: "upstream_error" } },
      () => { s.resolve = new Error("boom") },
      () => { s.resolve = { found: true, walletAddress: W, username: "t" }; s.rpc = { data: null, error: { message: "canceling statement due to statement timeout" } } },
      () => { s.rpc = { data: { moments: 0 }, error: null } },
    ]) {
      set()
      const r = await get("?wallet=trev")
      expect(r.status).toBeGreaterThanOrEqual(500)
      expect((await r.json()).roster).toBeUndefined()
    }
  })
  it("no indexed Moments: the scan state says why", async () => {
    s.rpc = { data: empty, error: null }
    expect((await (await get(`?wallet=${W}`)).json()).index_state).toBe("not_indexed")
    s.scan = { data: { last_scanned_at: "2026-12-20T00:00:00Z", last_found_count: 0 }, error: null }
    expect((await (await get(`?wallet=${W}`)).json()).index_state).toBe("empty")
    s.scan = { data: { last_scanned_at: "2026-12-20T00:00:00Z", last_found_count: 40 }, error: null }
    expect((await (await get(`?wallet=${W}`)).json()).index_state).toBe("not_indexed")
    s.scan = { data: null, error: { message: "x" } }
    expect((await (await get(`?wallet=${W}`)).json()).index_state).toBe("unknown")
  })
})
