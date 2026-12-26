import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"

// GET /api/wallet-offers — the offers a wallet has made (Top Shot only).
// Contracts pinned:
//   - a collection without offer tracking answers supported:false and reads
//     NOTHING (never an empty list a card would render as "no offers");
//   - a failed status count is an ERROR response, never a measured 0;
//   - the happy path scopes every read by collection + offerer and returns
//     joined edition names with status totals.

const state = vi.hoisted(() => ({
  reads: [] as Array<{ table: string; filters: Array<[string, unknown[]]>; head: boolean }>,
  failCount: null as string | null,
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcResult: { data: null, error: null } as { data: unknown; error: { message: string; code?: string } | null },
  failCountCode: null as string | null,
  failList: null as { message: string; code?: string } | null,
  fmvResult: { data: [], error: null } as { data: unknown; error: { message: string } | null },
}))

function builder(table: string) {
  const rec = { table, filters: [] as Array<[string, unknown[]]>, head: false }
  state.reads.push(rec)
  const resolve = () => {
    if (rec.head) {
      const status = rec.filters.find(([m, a]) => m === "eq" && a[0] === "status")?.[1][1] as string
      if (state.failCount === status) {
        const error = state.failCountCode ? { message: "boom", code: state.failCountCode } : { message: "boom" }
        return { data: null, error, count: null }
      }
      return { data: null, error: null, count: { open: 2, filled: 5, cancelled: 9 }[status] ?? 0 }
    }
    if (table === "offers" && state.failList) return { data: null, error: state.failList }
    return {
      data: [
        {
          offer_type: "edition",
          offer_amount_usd: "4.00",
          status: "filled",
          created_at: "2026-09-20T02:00:00Z",
          resolved_at: "2026-09-20T02:05:00Z",
          serial_number: null,
          editions: { player_name: "Damian Lillard", set_name: "Base Set", tier: "COMMON", external_id: "8:133" },
        },
      ],
      error: null,
    }
  }
  const b: Record<string, unknown> = {}
  b.select = (_c: string, opts?: { head?: boolean }) => { if (opts?.head) rec.head = true; return b }
  for (const m of ["eq", "order", "limit", "in"]) b[m] = (...a: unknown[]) => { rec.filters.push([m, a]); return b }
  b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(resolve()).then(ok, bad)
  return b
}

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (t: string) => builder(t),
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args })
      return Promise.resolve(fn === "get_fmv_for_editions" ? state.fmvResult : state.rpcResult)
    },
  },
}))

const { GET } = await import("@/app/api/wallet-offers/route")

const W = "0xbd94cade097e50ac"
const req = (qs: string) => new NextRequest(`https://t/api/wallet-offers?${qs}`)

beforeEach(() => {
  state.reads = []
  state.failCount = null
  state.rpcCalls = []
  state.rpcResult = { data: null, error: null }
  state.failCountCode = null
  state.failList = null
  state.fmvResult = { data: [], error: null }
})

describe("GET /api/wallet-offers", () => {
  it("a collection without offer tracking answers supported:false and reads nothing", async () => {
    const res = await GET(req(`wallet=${W}&collection=nfl-all-day`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ supported: false, rows: [], summary: null })
    expect(state.reads).toHaveLength(0)
  })

  it("a failed status count is an error, never a measured zero", async () => {
    state.failCount = "open"
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.summary).toBeUndefined()
  })

  it("returns the wallet's offers scoped by collection + offerer, with totals", async () => {
    const res = await GET(req(`wallet=${W.toUpperCase().replace("0X", "0x")}&collection=nba-top-shot`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({
      supported: true,
      wallet: W,
      summary: { total: 16, open: 2, filled: 5, cancelled: 9 },
    })
    expect(body.rows[0]).toMatchObject({ player_name: "Damian Lillard", amount_usd: 4, status: "filled", offer_type: "edition" })
    expect(state.reads).toHaveLength(4)
    for (const r of state.reads) {
      expect(r.table).toBe("offers")
      expect(r.filters).toContainEqual(["eq", ["collection_id", "95f28a17-224a-4025-96ad-adf8a4c63bfd"]])
      expect(r.filters).toContainEqual(["eq", ["buyer_address", W]])
    }
  })

  it("requires a wallet and a known collection", async () => {
    expect((await GET(req(`collection=nba-top-shot`))).status).toBe(400)
    expect((await GET(req(`wallet=${W}&collection=nope`))).status).toBe(400)
  })

  it("the default view never calls the open-offers RPC (unchanged response)", async () => {
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot`))
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(["collection", "rows", "summary", "supported", "tracked_since", "wallet"])
    expect(Object.keys(body.summary).sort()).toEqual(["cancelled", "filled", "open", "total"])
    expect(state.rpcCalls).toHaveLength(0)
  })

  it("rejects an unknown view", async () => {
    expect((await GET(req(`wallet=${W}&collection=nba-top-shot&view=nope`))).status).toBe(400)
  })
})

describe("GET /api/wallet-offers?view=open", () => {
  const day = 86_400_000
  const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString()
  const row = (o: Record<string, unknown>) => ({
    offer_id: "1", offer_type: "edition", amount_usd: "5.00", created_at: iso(1), external_id: "8:133",
    player_name: "Damian Lillard", set_name: "Base Set", tier: "COMMON", parallel: null, serial_number: null,
    top_other_bid: null, own_higher_usd: null, floor_usd: null, floor_confirmed_at: null,
    serial_ask_usd: null, serial_ask_seen_at: null, age_days: "1.0", ...o,
  })

  it("calls the RPC with the normalized wallet and summarizes outbid / superseded / stale / at-floor", async () => {
    state.rpcResult = {
      data: [
        row({ offer_id: "a", top_other_bid: "6.00" }), // outbid
        row({ offer_id: "b", own_higher_usd: "9.00" }), // superseded by own
        row({ offer_id: "c", top_other_bid: "6.00", own_higher_usd: "9.00" }), // outbid wins
        row({ offer_id: "d", created_at: iso(20), floor_usd: "4.00" }), // stale + at/above floor
        row({ offer_id: "e", floor_usd: null }), // NULL floor: not at-floor, stays null
        // serial offer over the EDITION floor is NOT "at floor" — the floor is a different serial
        row({ offer_id: "f", offer_type: "serial", serial_number: 23, floor_usd: "0.69", amount_usd: "1.00" }),
        // serial offer whose exact Moment was SEEN listed at or under it IS
        row({ offer_id: "g", offer_type: "serial", serial_number: 7, floor_usd: "0.69", amount_usd: "1.00", serial_ask_usd: "0.95" }),
      ],
      error: null,
    }
    const res = await GET(req(`wallet=${W.toUpperCase().replace("0X", "0x")}&collection=nba-top-shot&view=open`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(state.rpcCalls).toEqual([{ fn: "get_topshot_wallet_open_offers", args: { p_wallet: W, p_limit: 3000 } }])
    expect(body).toMatchObject({ supported: true, view: "open", wallet: W })
    // open is the MEASURED head count (2 in the mock), not rows.length (5)
    // above_value 0: no row carries an edition_id, so no FMV is read and none is flagged
    expect(body.summary).toEqual({ open: 2, shown: 7, truncated: false, outbid: 2, superseded: 1, stale: 1, at_or_above_floor: 2, above_value: 0 })
    const by = Object.fromEntries(body.rows.map((r: { offer_id: string }) => [r.offer_id, r]))
    expect(by.a).toMatchObject({ outbid: true, superseded: false, top_other_bid: 6 })
    expect(by.b).toMatchObject({ outbid: false, superseded: true, own_higher_usd: 9 })
    expect(by.c).toMatchObject({ outbid: true, superseded: false })
    expect(by.d).toMatchObject({ stale: true, at_or_above_floor: true, floor_usd: 4 })
    expect(by.e.floor_usd).toBeNull()
    expect(by.e.at_or_above_floor).toBe(false)
    expect(by.f.at_or_above_floor).toBe(false)
    expect(by.g.at_or_above_floor).toBe(true)
  })

  it("flags an edition / parallel offer over 1.2x RPC value — never a serial one, never on an unknown FMV", async () => {
    state.rpcResult = {
      data: [
        row({ offer_id: "p", offer_type: "subedition", edition_id: "ed-par", amount_usd: "12.10" }), // 1.21x -> flagged
        row({ offer_id: "q", offer_type: "edition", edition_id: "ed-std", amount_usd: "11.90" }), // 1.19x -> not
        row({ offer_id: "s", offer_type: "serial", edition_id: "ed-par", amount_usd: "50.00" }), // serial: never, and no FMV read for it
        row({ offer_id: "u", offer_type: "edition", edition_id: "ed-unpriced", amount_usd: "99.00" }), // no FMV row -> unknown
      ],
      error: null,
    }
    state.fmvResult = { data: [{ edition_id: "ed-par", fmv_usd: "10.00" }, { edition_id: "ed-std", fmv_usd: "10.00" }], error: null }
    const body = await (await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))).json()
    const fmvCall = state.rpcCalls.find((c) => c.fn === "get_fmv_for_editions")
    expect((fmvCall?.args.p_edition_ids as string[]).sort()).toEqual(["ed-par", "ed-std", "ed-unpriced"])
    const by = Object.fromEntries(body.rows.map((r: { offer_id: string }) => [r.offer_id, r]))
    expect(by.p).toMatchObject({ above_value: true, fmv_usd: 10 })
    expect(by.q).toMatchObject({ above_value: false, fmv_usd: 10 })
    expect(by.s).toMatchObject({ above_value: false, fmv_usd: null })
    expect(by.u).toMatchObject({ above_value: false, fmv_usd: null })
    expect(body.summary.above_value).toBe(1)
  })

  it("a failed FMV read reports above_value as unknown (null), never 0, and keeps the offers", async () => {
    state.rpcResult = { data: [row({ offer_id: "p", offer_type: "edition", edition_id: "ed-1", amount_usd: "50.00" })], error: null }
    state.fmvResult = { data: null, error: { message: "boom" } }
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary.above_value).toBeNull()
    expect(body.rows[0]).toMatchObject({ offer_id: "p", above_value: false, fmv_usd: null })
  })

  it("says truncated when the measured open total exceeds the rows returned", async () => {
    state.rpcResult = { data: [row({ offer_id: "a" })], error: null }
    const body = await (await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))).json()
    expect(body.summary).toMatchObject({ open: 2, shown: 1, truncated: true })
  })

  it("a failed RPC is an error response, never rows: []", async () => {
    state.rpcResult = { data: null, error: { message: "boom" } }
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
    expect(body.summary).toBeUndefined()
  })

  // 2026-12-26: all four rethrows were `throw new Error(x.error.message)`, which drops the code.
  // The route's own read bound is recognised ONLY by its code, so a read that passed its bound
  // answered 500 "internal" and a client that retries on a timeout did not.
  it("a read that passed its bound answers a retryable timeout, on the open view (RPC and count)", async () => {
    state.rpcResult = { data: null, error: { code: "RPC_READ_TIMEOUT", message: "[api/wallet-offers/open] read exceeded 8000ms" } }
    const viaRpc = await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))
    expect(viaRpc.status).toBe(503)
    expect(await viaRpc.json()).toMatchObject({ code: "timeout", retryable: true })

    state.rpcResult = { data: [], error: null }
    state.failCount = "open"
    state.failCountCode = "RPC_READ_TIMEOUT"
    const viaCount = await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))
    expect(viaCount.status).toBe(503)
    expect(await viaCount.json()).toMatchObject({ code: "timeout", retryable: true })
  })

  it("the default view's LIST read that passed its bound answers a retryable timeout, never rows", async () => {
    state.failList = { code: "RPC_READ_TIMEOUT", message: "[api/wallet-offers/list] read exceeded 8000ms" }
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot`))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toMatchObject({ code: "timeout", retryable: true })
    expect(body.rows).toBeUndefined()
  })

  it("a status count that passed its bound answers a retryable timeout, on the default view", async () => {
    state.failCount = "filled"
    state.failCountCode = "RPC_READ_TIMEOUT"
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot`))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toMatchObject({ code: "timeout", retryable: true })
    expect(body.summary).toBeUndefined()
  })

  it("a failed open count is an error, never a measured zero", async () => {
    state.rpcResult = { data: [], error: null }
    state.failCount = "open"
    const res = await GET(req(`wallet=${W}&collection=nba-top-shot&view=open`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).summary).toBeUndefined()
  })

  it("a collection without offer tracking answers supported:false and calls nothing", async () => {
    const res = await GET(req(`wallet=${W}&collection=nfl-all-day&view=open`))
    expect(await res.json()).toMatchObject({ supported: false, rows: [], summary: null })
    expect(state.rpcCalls).toHaveLength(0)
    expect(state.reads).toHaveLength(0)
  })
})

describe("classifyOpenOffer — above_value", () => {
  it("never flags a serial offer, even with an FMV beside it", async () => {
    const { classifyOpenOffer } = await import("@/lib/market/open-offer-flags")
    const base = { amount_usd: 50, top_other_bid: null, own_higher_usd: null, floor_usd: null, created_at: new Date().toISOString(), fmv_usd: 10 }
    expect(classifyOpenOffer({ ...base, offer_type: "serial" }).above_value).toBe(false)
    expect(classifyOpenOffer({ ...base, offer_type: "subedition" }).above_value).toBe(true)
    expect(classifyOpenOffer({ ...base, offer_type: "edition", fmv_usd: null }).above_value).toBe(false)
    expect(classifyOpenOffer({ ...base, offer_type: "edition", amount_usd: 12 }).above_value).toBe(false)
  })
})
