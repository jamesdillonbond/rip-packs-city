import { describe, it, expect, beforeEach, vi } from "vitest"

// Route test for /api/public/insights/trade-in-or-sell. The handler takes an address OR a Top Shot username,
// answers Top Shot's own "no such user" as a 404 about what was typed, maps every other failed lookup or read to
// the shared 503 envelope (never an empty wallet), scores and sorts the rows, and never caches.

const state: {
  read: { data: any | null; error: any }
  resolve: any
  resolveThrows: boolean
  lastWallet: string | null
} = { read: { data: null, error: null }, resolve: null, resolveThrows: false, lastWallet: null }

const scan = vi.hoisted(() => ({ row: null as unknown, error: null as unknown, asked: 0 }))
vi.mock("@/lib/supabase", () => {
  const q: any = { select: () => q, eq: () => q, maybeSingle: async () => { scan.asked += 1; return { data: scan.row, error: scan.error } } }
  const db = { from: () => q }
  return { supabaseAdmin: db, supabase: db }
})
vi.mock("@/lib/chains/flow/topshot-username-resolve", () => ({
  resolveTopShotUsernameCacheAware: async () => {
    if (state.resolveThrows) throw new Error("atlas down")
    return state.resolve
  },
}))
vi.mock("@/lib/insights/trade-in-or-sell", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/trade-in-or-sell")>()
  return {
    ...actual,
    fetchTradeInOrSell: async (_db: any, wallet: string) => {
      state.lastWallet = wallet
      return state.read
    },
  }
})

import { GET } from "@/app/api/public/insights/trade-in-or-sell/route"

const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any
const base = "https://t/api/public/insights/trade-in-or-sell"
const W = "0x0123456789abcdef"

function wallet(rows: any[] = []) {
  return { wallet: W, moments: rows.length ? 3 : 0, editions: rows.length, editions_compared: rows.length, editions_no_ask: 0, editions_no_value: 0, oldest_bid_at: null, rows }
}
const r = (id: string, asp: number, ask: number) => ({
  edition_id: id, external_id: `1:${id}`, player_name: "P", team_name: null, set_name: "S", tier: "RARE", series: 8,
  printing: "Standard", moments: 1, asp, asp_at: null, bid_value: null, bid_at: null, low_ask: ask,
})

beforeEach(() => {
  state.read = { data: wallet(), error: null }
  state.resolve = { found: true, walletAddress: W, username: "someone", source: "wallet_usernames", cacheLayer: "wallet_usernames" }
  state.resolveThrows = false
  state.lastWallet = null
})

describe("GET /api/public/insights/trade-in-or-sell", () => {
  it("refuses a missing or malformed input with a 400, never an empty wallet", async () => {
    expect((await GET(req(base))).status).toBe(400)
    expect((await GET(req(`${base}?wallet=${encodeURIComponent("not a name!")}`))).status).toBe(400)
  })

  it("no Moments stored: says whether the wallet was ever read, or that it could not tell; asks only then", async () => {
    const state_ = async () => (await (await GET(req(`${base}?wallet=${W}`))).json()).meta.index_state
    Object.assign(scan, { row: null, error: null, asked: 0 })
    expect(await state_()).toBe("not_indexed")
    scan.row = { last_scanned_at: new Date().toISOString(), last_found_count: 0 }
    expect(await state_()).toBe("empty")
    scan.row = { last_scanned_at: new Date().toISOString(), last_found_count: 40 } // its rows expired: worth reading again
    expect(await state_()).toBe("not_indexed")
    scan.error = { message: "timeout" }
    expect(await state_()).toBe("unknown")
    scan.asked = 0
    state.read = { data: wallet([r("a", 11, 10)]), error: null }
    expect(await state_()).toBe("indexed")
    expect(scan.asked).toBe(0)
  })

  it("scores and sorts an address's rows, and does not cache", async () => {
    state.read = { data: wallet([r("a", 11, 10), r("b", 40, 10), r("c", 2, 10)]), error: null }
    const res = await GET(req(`${base}?wallet=${W.toUpperCase().replace("0X", "0x")}`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(state.lastWallet).toBe(W)
    expect(body.rows.map((x: any) => x.edition_id)).toEqual(["b", "a", "c"])
    expect(body.rows[0]).toMatchObject({ verdict: "trade_in", sell_net: 9.5, best_program: "top_shot_this" })
    expect(body.rows[2].verdict).toBe("sell")
    expect(body.meta).toMatchObject({ wallet: W, username: null, trade_in_wins: 2, seller_fee_pct: 0.05 })
    expect(res.headers.get("Cache-Control")).toBe("no-store")
  })

  it("resolves a username to its wallet and says whose it is", async () => {
    const res = await GET(req(`${base}?wallet=someone`))
    expect(res.status).toBe(200)
    expect(state.lastWallet).toBe(W)
    expect((await res.json()).meta.username).toBe("someone")
  })

  it("answers Top Shot's own 'no such user' as a 404 about what was typed", async () => {
    state.resolve = { found: false, reason: "username_not_found_on_topshot" }
    const res = await GET(req(`${base}?wallet=nobody`))
    expect(res.status).toBe(404)
    expect((await res.json()).code).toBe("username_not_found")
  })

  it("a lookup that failed is a 503, never a not-found and never an empty wallet", async () => {
    state.resolve = { found: false, reason: "topshot_gql_error" }
    expect((await GET(req(`${base}?wallet=someone`))).status).toBe(503)
    state.resolveThrows = true
    expect((await GET(req(`${base}?wallet=someone`))).status).toBe(503)
  })

  it("a timed-out wallet read is a 503, and no failed read leaks driver text", async () => {
    state.read = { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
    expect((await GET(req(`${base}?wallet=${W}`))).status).toBe(503)
    state.read = { data: null, error: { message: "permission denied for function get_topshot_trade_in_or_sell" } }
    const res = await GET(req(`${base}?wallet=${W}`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(JSON.stringify(await res.json())).not.toContain("permission denied")
  })
})
