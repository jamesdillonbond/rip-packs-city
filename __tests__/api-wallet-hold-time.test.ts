import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

// Drives GET /api/wallet-hold-time end-to-end. Pins the param guards, the
// non-TopShot short-circuit, username→wallet resolution, the mapping of the
// get_wallet_hold_time_buckets aggregate, and timeout → 503 (deterministic via
// fake timers). The bucket edges themselves are pinned in the DB test. moment_acquisitions is TopShot-only, so other collections return a
// 200 empty payload the card hides on, not a 404.

type Result = { data: any; error: any }
// 2026-12-02: the route reads ONE aggregate, get_wallet_hold_time_buckets (bucket edges are pinned in
// supabase/tests/get_wallet_hold_time_buckets.sql). The stub answers that rpc with `state.payload`.
const state: { payload: any; error: any; username: any; rpcCalls: any[]; delayMs: number } = {
  payload: null,
  error: null,
  username: null,
  rpcCalls: [],
  delayMs: 0,
}

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: (fn: string, args: any): Promise<Result> => {
      state.rpcCalls.push({ fn, args })
      const out: Result = state.error ? { data: null, error: state.error } : { data: state.payload, error: null }
      return state.delayMs > 0 ? new Promise((r) => setTimeout(() => r(out), state.delayMs)) : Promise.resolve(out)
    },
  },
}))

// resolveWallet uses this only for non-0x (username) input.
vi.mock("@/lib/chains/flow/topshot", () => ({
  topshotGraphql: async () => state.username,
}))

// 2026-09-29: the route resolves usernames through the shared ladder
// (lib/chains/flow/flow-resolve → resolveTopShotUsernameCacheAware), so that is
// the seam mocked here — found / confirmed miss / failure to look.
vi.mock("@/lib/chains/flow/topshot-username-resolve", () => ({
  lookupCachedTopShotUsername: async () => null,
  resolveTopShotUsernameCacheAware: async () => {
    const a = (state.username as any)?.getUserProfileByUsername?.publicInfo?.flowAddress ?? null
    return a
      ? { found: true, walletAddress: a, username: "u", source: "atlas", cacheLayer: "atlas_live" }
      : { found: false, reason: "username_not_found_on_topshot" }
  },
}))

import { GET } from "@/app/api/wallet-hold-time/route"

const req = (qs: string) => ({ nextUrl: new URL("https://t/api/wallet-hold-time" + qs) }) as any
const WALLET = "0x1234567890abcdef" // 18 chars → resolveWallet returns it directly
const NOW = new Date("2026-07-19T00:00:00Z")

beforeEach(() => {
  state.payload = { total: 0, b0_30: 0, b30_90: 0, b90_180: 0, b180_365: 0, b365: 0 }
  state.error = null
  state.username = null
  state.rpcCalls = []
  state.delayMs = 0
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe("GET /api/wallet-hold-time — guards", () => {
  it("400s without a wallet", async () => {
    const res = await GET(req("?collection=nba-top-shot"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("wallet required")
  })

  it("400s on an unknown collection slug", async () => {
    const res = await GET(req(`?wallet=${WALLET}&collection=not_a_collection`))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("unknown collection")
  })

  it("non-TopShot collection returns an empty payload with the graceful reason (200)", async () => {
    const res = await GET(req(`?wallet=${WALLET}&collection=nfl-all-day`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toEqual([])
    expect(body.reason).toBe("acquisition_data_unavailable")
  })

  it("a Candy (Solana) wallet gets the graceful reason too, echoed VERBATIM — never a username-lookup error", async () => {
    const sol = "BhA2Bfd8t2F2jDiUNdioGRJQt7MiaWo3Ro5H2Yt7APe2"
    const res = await GET(req(`?wallet=${sol}&collection=candy-mlb`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.wallet).toBe(sol)
    expect(body.reason).toBe("acquisition_data_unavailable")
  })

  it("500s when the acquisitions query errors", async () => {
    state.error = { message: "db down" }
    const res = await GET(req(`?wallet=${WALLET}&collection=nba-top-shot`))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("db down")
  })
})

describe("GET /api/wallet-hold-time — buckets", () => {
  it("maps the aggregate into the canonical bucket order, scoped to the wallet AND Top Shot", async () => {
    state.payload = { total: 7, b0_30: 2, b30_90: 1, b90_180: 1, b180_365: 1, b365: 2 }
    const body = await (await GET(req(`?wallet=${WALLET}&collection=nba-top-shot`))).json()
    expect(state.rpcCalls).toEqual([
      { fn: "get_wallet_hold_time_buckets", args: { p_wallet: WALLET, p_collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd" } },
    ])
    expect(body.total).toBe(7)
    expect(body.buckets).toEqual([
      { bucket: "0-30d", count: 2 },
      { bucket: "30-90d", count: 1 },
      { bucket: "90-180d", count: 1 },
      { bucket: "180-365d", count: 1 },
      { bucket: "365d+", count: 2 },
    ])
  })

  it("an unreadable payload is a failed read, never a wallet with no acquisitions", async () => {
    state.payload = { total: 3 } // bucket keys missing
    const res = await GET(req(`?wallet=${WALLET}&collection=nba-top-shot`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).buckets).toBeUndefined()
  })

  it("a read past the bound is a retryable 503, not a 500 'internal' (2026-12-02: the code was dropped by a rethrow)", async () => {
    state.delayMs = 60_000
    const pending = GET(req(`?wallet=${WALLET}&collection=nba-top-shot`))
    await vi.advanceTimersByTimeAsync(9_000)
    const res = await pending
    expect(res.status).toBe(503)
    expect((await res.json()).buckets).toBeUndefined()
  })

  it("resolves a username to its flowAddress before reading", async () => {
    state.username = { getUserProfileByUsername: { publicInfo: { flowAddress: "0xabc0000000000001" } } }
    state.payload = { total: 1, b0_30: 1, b30_90: 0, b90_180: 0, b180_365: 0, b365: 0 }
    const body = await (await GET(req(`?wallet=someuser&collection=nba-top-shot`))).json()
    expect(body.wallet).toBe("0xabc0000000000001")
    expect(state.rpcCalls[0].args.p_wallet).toBe("0xabc0000000000001")
    expect(body.total).toBe(1)
  })

  it("500s when a username cannot be resolved", async () => {
    state.username = { getUserProfileByUsername: { publicInfo: { flowAddress: null } } }
    const res = await GET(req(`?wallet=ghostuser&collection=nba-top-shot`))
    expect(res.status).toBe(500)
  })
})
