import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-11: /insights/trade-in-auctions — Top Shot trade-in AUCTION bid values (median rule), separate from the
// Top Shot This ASP board. Pins: a row with no bid value is dropped (never $0); a missing ask stays null (never $0);
// a non-object wallet answer is a FAILED read (never an empty wallet); the route refuses a malformed wallet, cleans
// the player filter, defaults sort/min_bid NaN-safely, states the rule and that the value is an estimate, and maps a
// failed read to the shared 5xx envelope.

const state: { board: { data: any[] | null; error: any }; wallet: { data: any | null; error: any }; throwErr: Error | null; lastOpts: any; lastWallet: any } = {
  board: { data: [], error: null },
  wallet: { data: null, error: null },
  throwErr: null,
  lastOpts: null,
  lastWallet: null,
}

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/trade-in-bid-board", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/trade-in-bid-board")>()
  return {
    ...actual,
    fetchBidBoard: async (_db: any, opts: any) => {
      state.lastOpts = opts
      if (state.throwErr) throw state.throwErr
      return state.board
    },
    fetchBidWallet: async (_db: any, wallet: string) => {
      state.lastWallet = wallet
      if (state.throwErr) throw state.throwErr
      return state.wallet
    },
  }
})

import { GET } from "@/app/api/public/insights/trade-in-auctions/route"
import { normalizeBidRow, normalizeBidWallet, parseMinBid, cleanBidPlayer } from "@/lib/insights/trade-in-bid-board"

const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any
const base = "https://t/api/public/insights/trade-in-auctions"

beforeEach(() => {
  state.board = { data: [], error: null }
  state.wallet = { data: null, error: null }
  state.throwErr = null
  state.lastOpts = null
  state.lastWallet = null
})

describe("normalizeBidRow", () => {
  it("drops a row with no positive bid value instead of rendering $0", () => {
    expect(normalizeBidRow({ edition_id: "e", external_id: "1:2", bid_value: null, low_ask: 3 })).toBeNull()
    expect(normalizeBidRow({ edition_id: "e", external_id: "1:2", bid_value: 0, low_ask: 3 })).toBeNull()
  })
  it("keeps the bid value when there is no ask, with the ask-derived figures null — never $0", () => {
    const r = normalizeBidRow({ edition_id: "e", external_id: "1:2", bid_value: "4.50", low_ask: null, bid_to_ask: null, bid_minus_ask: null })
    expect(r).not.toBeNull()
    expect(r!.bid_value).toBe(4.5)
    expect(r!.low_ask).toBeNull()
    expect(r!.bid_to_ask).toBeNull()
    expect(r!.bid_minus_ask).toBeNull()
  })
  it("a zero ask is no ask", () => {
    const r = normalizeBidRow({ edition_id: "e", external_id: "1:2", bid_value: 2, low_ask: 0, bid_to_ask: 99 })
    expect(r!.low_ask).toBeNull()
    expect(r!.bid_to_ask).toBeNull()
  })
})

describe("normalizeBidWallet", () => {
  it("a non-object or shapeless answer is a failed read, not an empty wallet", () => {
    expect(normalizeBidWallet(null, "0x1")).toBeNull()
    expect(normalizeBidWallet([], "0x1")).toBeNull()
    expect(normalizeBidWallet({ wallet: "0x1" }, "0x1")).toBeNull()
  })
  it("reads totals and drops top rows without a bid value", () => {
    const w = normalizeBidWallet(
      {
        wallet: "0xabc", moments: 3, moments_with_value: 2, moments_not_yet_computed: 1, total_bid_value: 12.5,
        by_tier: [{ tier: "COMMON", moments: 3, with_value: 2, total: 12.5 }],
        top: [{ edition_key: "1:2", bid_value: 10, moments: 1, total: 10 }, { edition_key: "1:3", bid_value: null }],
      },
      "0xabc",
    )
    expect(w).not.toBeNull()
    expect(w!.total_bid_value).toBe(12.5)
    expect(w!.top).toHaveLength(1)
    expect(w!.moments_not_yet_computed).toBe(1)
  })
})

describe("parsers", () => {
  it("parseMinBid is NaN-safe and never negative", () => {
    expect(parseMinBid("abc")).toBe(0)
    expect(parseMinBid("-5")).toBe(0)
    expect(parseMinBid("10")).toBe(10)
  })
  it("cleanBidPlayer strips LIKE wildcards", () => {
    expect(cleanBidPlayer("%flag_g%")).toBe("flagg")
  })
})

describe("GET /api/public/insights/trade-in-auctions", () => {
  it("returns rows, states the rule and the estimate, and echoes the cleaned filters", async () => {
    state.board = { data: [{ edition_id: "e1", external_id: "281:9321", bid_value: 95, low_ask: 96 }], error: null }
    const res = await GET(req(`${base}?player=%25flag_g%25&sort=bid&min_bid=10&limit=25`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.meta.source).toBe("v_insights_trade_in_bid")
    expect(body.meta.estimate).toBe(true)
    expect(body.meta.rule).toMatch(/median/)
    expect(body.meta.filters).toMatchObject({ player: "flagg", sort: "bid", min_bid: 10, limit: 25 })
    expect(state.lastOpts).toMatchObject({ player: "flagg", sort: "bid", minBid: 10, limit: 25 })
  })

  it("league and set filters reach the reader; an unknown league is all (no filter), never a guess", async () => {
    const res = await GET(req(`${base}?league=WNBA&set=Rookie%25Debut`))
    const body = await res.json()
    expect(body.meta.filters).toMatchObject({ league: "wnba", set: "RookieDebut" })
    expect(state.lastOpts).toMatchObject({ league: "wnba", set: "RookieDebut" })
    const bogus = await GET(req(`${base}?league=nfl`))
    expect((await bogus.json()).meta.filters).toMatchObject({ league: "all", set: null })
  })

  it("defaults sort, min_bid and limit (NaN-safe)", async () => {
    const res = await GET(req(`${base}?sort=bogus&min_bid=x&limit=abc`))
    const body = await res.json()
    expect(body.meta.filters).toMatchObject({ player: null, sort: "ratio", min_bid: 0, limit: 100 })
  })

  it("the wallet arm refuses a malformed address and never reads it", async () => {
    const bad = await GET(req(`${base}?wallet=not-a-wallet`))
    expect(bad.status).toBe(400)
    expect(state.lastWallet).toBeNull()
  })

  it("the wallet arm answers no-store", async () => {
    state.wallet = { data: { wallet: "0xbd94cade097e50ac", moments: 2, moments_with_value: 2, moments_not_yet_computed: 0, total_bid_value: 5, oldest_value_at: null, by_tier: [], top: [] }, error: null }
    const res = await GET(req(`${base}?wallet=0xBD94CADE097E50AC`))
    expect(res.status).toBe(200)
    expect(res.headers.get("Cache-Control")).toBe("no-store")
    const body = await res.json()
    expect(body.wallet.total_bid_value).toBe(5)
    expect(state.lastWallet).toBe("0xbd94cade097e50ac")
  })

  it("a failed read is the shared 5xx, never an empty board or wallet", async () => {
    state.board = { data: null, error: { message: "boom" } }
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
    state.wallet = { data: null, error: { message: "boom" } }
    const w = await GET(req(`${base}?wallet=0xbd94cade097e50ac`))
    expect(w.status).toBeGreaterThanOrEqual(500)
  })
})
