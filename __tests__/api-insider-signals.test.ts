import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/insider-signals (GET).
// Two modes: ?collection=<kebab> is PUBLIC (SECDEF get_insider_signals_top_n
// RPC); the no-param legacy pool read is session-gated (getCurrentUser → 401).
// Pins the auth split, the collection happy path, and the RPC-error 500.

const state: { rpc: any; user: any; pool: any; rpcArgs: any } = {
  rpc: { data: [], error: null },
  user: null,
  pool: { data: [], error: null },
  rpcArgs: null,
}

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (_name: string, args: any) => { state.rpcArgs = args; return state.rpc },
    from() {
      const b: any = {
        select: () => b, or: () => b, order: () => b, limit: () => b,
        then: (resolve: any) => resolve(state.pool),
      }
      return b
    },
  },
}))
vi.mock("@/lib/auth/supabase-server", () => ({
  getCurrentUser: async () => state.user,
}))

import { GET } from "@/app/api/insider-signals/route"

const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any

beforeEach(() => {
  state.rpc = { data: [], error: null }
  state.user = null
  state.pool = { data: [], error: null }
  state.rpcArgs = null
})

describe("GET /api/insider-signals", () => {
  it("401s the legacy no-param pool read when unauthenticated", async () => {
    state.user = null
    const res = await GET(req("https://t/api/insider-signals"))
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe("Authentication required")
  })

  it("serves the collection-scoped mode publicly (no session)", async () => {
    state.user = null
    state.rpc = { data: [{ id: 1, title: "signal" }], error: null }
    const res = await GET(req("https://t/api/insider-signals?collection=nba-top-shot&limit=5"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.collection).toBe("nba_top_shot") // kebab → DB slug
    expect(body.alerts).toHaveLength(1)
  })

  it("500s when the collection RPC errors", async () => {
    state.rpc = { data: null, error: { message: "rpc down" } }
    const res = await GET(req("https://t/api/insider-signals?collection=ufc"))
    expect(res.status).toBe(500)
    // The driver message must NOT be published — lib/api-error.ts classifies it.
    expect((await res.json()).error).not.toContain("rpc down")
  })
})

// --- deeper legs: the authed legacy pool read, limit clamping, slug passthrough ---

describe("GET /api/insider-signals — legacy pool read (authed)", () => {
  it("returns the non-expired alert pool for a signed-in user", async () => {
    state.user = { id: "u1" }
    state.pool = { data: [{ id: "a1", severity: "high" }, { id: "a2", severity: "low" }], error: null }
    const res = await GET(req("https://t/api/insider-signals"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.alerts).toHaveLength(2)
  })

  it("defaults to an empty list when the pool read returns null data", async () => {
    state.user = { id: "u1" }
    state.pool = { data: null, error: null }
    expect((await (await GET(req("https://t/api/insider-signals"))).json()).alerts).toEqual([])
  })

  it("500s when the pool read errors", async () => {
    state.user = { id: "u1" }
    state.pool = { data: null, error: { message: "pool down" } }
    const res = await GET(req("https://t/api/insider-signals"))
    expect(res.status).toBe(500)
    // The driver message must NOT be published — lib/api-error.ts classifies it.
    expect((await res.json()).error).not.toContain("pool down")
  })
})

const row = (id: string) => ({ id, alert_type: "unusual_edition_volume", evidence_jsonb: {} })
const sweep = (id: string, buyer: string, first: string, last: string, moments: number) => ({
  id,
  alert_type: "floor_sweep",
  generated_at: last,
  evidence_jsonb: { buyer_address: buyer, collection_slug: "nba_top_shot", first_buy: first, last_buy: last, moments },
})

describe("GET /api/insider-signals — limit + slug handling", () => {
  const got = async (q: string) => (await (await GET(req(`https://t/api/insider-signals?collection=nba-top-shot${q}`))).json()).alerts

  it("returns 8 when the limit is absent or unparseable", async () => {
    state.rpc = { data: Array.from({ length: 50 }, (_, i) => row(`r${i}`)), error: null }
    expect(await got("")).toHaveLength(8)
    expect(await got("&limit=abc")).toHaveLength(8)
  })

  it("clamps the limit to [1, 50]", async () => {
    state.rpc = { data: Array.from({ length: 50 }, (_, i) => row(`r${i}`)), error: null }
    expect(await got("&limit=999")).toHaveLength(50)
    expect(await got("&limit=0")).toHaveLength(1)
    expect(await got("&limit=-5")).toHaveLength(1)
  })

  // 2026-12-28: the overview listed one buyer's burst twice, as 244 and as 119 Moments.
  it("one burst takes one of the slots, and the freed slot goes to the next signal", async () => {
    state.rpc = {
      data: [
        sweep("full", "0xa", "2026-12-29T04:48:30Z", "2026-12-29T04:54:18Z", 244),
        sweep("early", "0xa", "2026-12-29T04:48:30Z", "2026-12-29T04:53:58Z", 119),
        row("next"),
      ],
      error: null,
    }
    expect((await got("&limit=2")).map((a: any) => a.id)).toEqual(["full", "next"])
    expect(state.rpcArgs.p_limit).toBe(50) // the whole pool, or a repeat would leave the panel short
  })

  it("maps ufc -> ufc_strike (the DB slug the detectors run against)", async () => {
    const body = await (await GET(req("https://t/api/insider-signals?collection=ufc"))).json()
    expect(state.rpcArgs.p_collection_slug).toBe("ufc_strike")
    expect(body.collection).toBe("ufc_strike")
  })

  it("accepts the DB slug as well as the registry id", async () => {
    const body = await (await GET(req("https://t/api/insider-signals?collection=nfl_all_day"))).json()
    expect(state.rpcArgs.p_collection_slug).toBe("nfl_all_day")
    expect(body.collection).toBe("nfl_all_day")
  })

  // 2026-12-04: these used to be passed to the RPC and answered `{ ok: true, alerts: [] }` — "no
  // signals" about a market no detector reads (live: LaLiga Golazos, Disney Pinnacle, Candy MLB,
  // Panini, and a made-up slug all returned it). Each is refused now, the RPC is never called, and
  // the body carries neither an `alerts` list nor the name that was asked about.
  it("refuses a collection no detector reads: no alerts list, no RPC call, no subject in the body", async () => {
    state.rpc = { data: [{ id: 1, title: "would be someone else's signal" }], error: null }
    for (const c of ["laliga-golazos", "laliga_golazos", "disney-pinnacle", "candy-mlb", "candy_mlb", "panini-blockchain", "ballerz", "bogus-zzz"]) {
      state.rpcArgs = null
      const res = await GET(req(`https://t/api/insider-signals?collection=${c}`))
      expect(res.status, c).toBe(400)
      const body = await res.json()
      expect(body.error, c).toBe("unsupported_collection")
      expect("alerts" in body, c).toBe(false)
      expect("ok" in body, c).toBe(false)
      expect(JSON.stringify(body), c).not.toContain(c)
      expect(state.rpcArgs, c).toBeNull()
    }
  })

  it("an Object.prototype key is refused and never reaches the RPC", async () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      state.rpcArgs = null
      const res = await GET(req(`https://t/api/insider-signals?collection=${key}`))
      expect(res.status, key).toBe(400)
      expect(state.rpcArgs, key).toBeNull()
    }
  })

  it("defaults alerts to [] when the RPC returns null data", async () => {
    state.rpc = { data: null, error: null }
    expect((await (await GET(req("https://t/api/insider-signals?collection=nba-top-shot"))).json()).alerts).toEqual([])
  })
})
