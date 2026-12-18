import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-11: /insights/trade-in-auctions — Top Shot trade-in AUCTION bid values (median rule), separate from the
// Top Shot This ASP board. Pins: a row with no bid value is dropped (never $0); a missing ask stays null (never $0);
// a non-object wallet answer is a FAILED read (never an empty wallet); the route refuses a malformed wallet, cleans
// the player filter, defaults sort/min_bid NaN-safely, states the rule and that the value is an estimate, and maps a
// failed read to the shared 5xx envelope.

const state: {
  board: { data: any[] | null; error: any }
  wallet: { data: any | null; error: any }
  throwErr: Error | null
  lastOpts: any
  lastWallet: any
  /** Answers for the open-auction readers, by function name. A missing name throws, as a client with no rpc would. */
  rpc: Record<string, { data: unknown; error: { message?: string } | null }>
  rpcCalls: Array<[string, unknown]>
} = {
  board: { data: [], error: null },
  wallet: { data: null, error: null },
  throwErr: null,
  lastOpts: null,
  lastWallet: null,
  rpc: {},
  rpcCalls: [],
}

vi.mock("@/lib/supabase", () => {
  const client = {
    rpc: (fn: string, args: unknown) => {
      state.rpcCalls.push([fn, args])
      if (!state.rpc[fn]) throw new Error(`no answer for ${fn}`)
      return Promise.resolve(state.rpc[fn])
    },
  }
  return { supabaseAdmin: client, supabase: client }
})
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
  state.rpc = {}
  state.rpcCalls = []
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

  // 2026-12-18: Top Shot's own values for the auction open now, on the board rows and in the wallet arm.
  const WALLET_OK = { wallet: "0xbd94cade097e50ac", moments: 2, moments_with_value: 2, moments_not_yet_computed: 0, total_bid_value: 5, oldest_value_at: null, by_tier: [], top: [] }
  const openAnswer = (over: Record<string, unknown> = {}) => ({
    wallet: "0xbd94cade097e50ac",
    list_read_at: new Date().toISOString(),
    wallet_has_moments: true,
    auctions: [
      {
        auction_id: "a1", title: "Trade in: Earn a Moment", closes_at: new Date(Date.now() + 86_400_000).toISOString(), values_read_at: new Date().toISOString(),
        eligible_moments: 3, eligible_editions: 1, total_official_value: 178.5,
        top: [{ edition_key: "90:3169", player_name: "Jayson Tatum", set_name: "Metallic Gold LE", printing: "Standard", tier: "RARE", official_value: 59.5, moments: 3, total: 178.5 }],
      },
    ],
    ...over,
  })

  it("board rows eligible in an open auction carry Top Shot's official value; the others carry none", async () => {
    state.board = { data: [{ edition_id: "e1", external_id: "90:3169", bid_value: 61, low_ask: 70 }, { edition_id: "e2", external_id: "1:2", bid_value: 5, low_ask: 6 }], error: null }
    state.rpc.get_topshot_open_auction_values = { data: { e1: { official_value: 59.5, auction_title: "Trade in: Earn a Moment" } }, error: null }
    const body = await (await GET(req(base))).json()
    expect(state.rpcCalls.filter(([fn]) => fn === "get_topshot_open_auction_values")).toEqual([["get_topshot_open_auction_values", { p_edition_ids: ["e1", "e2"] }]])
    expect(state.rpcCalls.filter(([fn]) => fn === "get_topshot_open_trade_in_auctions")).toEqual([["get_topshot_open_trade_in_auctions", { p_top: 1 }]])
    expect(body.rows[0]).toMatchObject({ edition_id: "e1", bid_value: 61, official_value: 59.5, official_auction: "Trade in: Earn a Moment" })
    expect(body.rows[1].official_value).toBeUndefined()
  })

  it("a failed official-values read leaves the board as read — still 200, same rows, no official value", async () => {
    state.board = { data: [{ edition_id: "e1", external_id: "90:3169", bid_value: 61, low_ask: 70 }], error: null }
    for (const answer of [undefined, { data: null, error: { message: "boom" } }, { data: "nope", error: null }]) {
      if (answer) state.rpc.get_topshot_open_auction_values = answer
      const res = await GET(req(base))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.rows).toHaveLength(1)
      expect(body.rows[0].bid_value).toBe(61)
      expect(body.rows[0].official_value).toBeUndefined()
    }
  })

  it("the wallet arm adds the wallet's eligible Moments at Top Shot's values for the open auction", async () => {
    state.wallet = { data: WALLET_OK, error: null }
    state.rpc.get_topshot_open_auction_wallet = { data: openAnswer(), error: null }
    const res = await GET(req(`${base}?wallet=0xBD94CADE097E50AC`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(state.rpcCalls).toEqual([["get_topshot_open_auction_wallet", { p_wallet: "0xbd94cade097e50ac", p_limit: 25 }]])
    expect(body.wallet.total_bid_value).toBe(5)
    expect(body.open_auctions).toMatchObject({ ok: true, wallet_has_moments: true })
    expect(body.open_auctions.auctions[0]).toMatchObject({ eligible_moments: 3, eligible_editions: 1, total_official_value: 178.5 })
  })

  it("a failed open-auction read is its own flag: the wallet answer still stands and nothing is claimed about eligibility", async () => {
    state.wallet = { data: WALLET_OK, error: null }
    for (const answer of [undefined, { data: null, error: { message: "boom" } }, { data: { auctions: "x" }, error: null }]) {
      if (answer) state.rpc.get_topshot_open_auction_wallet = answer
      const res = await GET(req(`${base}?wallet=0xbd94cade097e50ac`))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.wallet.total_bid_value).toBe(5)
      expect(body.open_auctions).toEqual({ ok: false })
    }
  })

  it("a stale auction list calls nothing open for the wallet (ok, no auctions) — not a failure and not 'none eligible'", async () => {
    state.wallet = { data: WALLET_OK, error: null }
    state.rpc.get_topshot_open_auction_wallet = { data: openAnswer({ list_read_at: new Date(Date.now() - 4 * 3_600_000).toISOString() }), error: null }
    const body = await (await GET(req(`${base}?wallet=0xbd94cade097e50ac`))).json()
    expect(body.open_auctions).toEqual({ ok: true, wallet_has_moments: true, auctions: [] })
  })

  it("a failed wallet read is still the shared 5xx even when the open-auction read answered", async () => {
    state.wallet = { data: null, error: { message: "boom" } }
    state.rpc.get_topshot_open_auction_wallet = { data: openAnswer(), error: null }
    const res = await GET(req(`${base}?wallet=0xbd94cade097e50ac`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).open_auctions).toBeUndefined()
  })

  // 2026-12-18 (third pass): the board arm names the auctions open now in `meta`.
  const openList = (over: Record<string, unknown> = {}) => ({
    list_read_at: new Date().toISOString(),
    auctions: [{ auction_id: "a1", title: "Trade in: Earn a Moment", opens_at: null, closes_at: new Date(Date.now() + 86_400_000).toISOString(), eligible_editions: 99, values_read_at: new Date().toISOString(), values_read: 99, values_mapped: 99, editions: [] }],
    ...over,
  })
  it("meta.open_auctions lists what is open now: title, closing time, eligible count", async () => {
    state.rpc.get_topshot_open_trade_in_auctions = { data: openList(), error: null }
    const body = await (await GET(req(base))).json()
    expect(body.meta.open_auctions).toHaveLength(1)
    expect(body.meta.open_auctions[0]).toMatchObject({ title: "Trade in: Earn a Moment", eligible_editions: 99 })
    expect(Object.keys(body.meta.open_auctions[0]).sort()).toEqual(["closes_at", "eligible_editions", "title", "values_read_at"])
  })
  it("a failed open-auction read is null — never an empty list, which would say nothing is open; the board still answers", async () => {
    state.board = { data: [{ edition_id: "e1", external_id: "90:3169", bid_value: 61, low_ask: 70 }], error: null }
    for (const answer of [undefined, { data: null, error: { message: "boom" } }, { data: "nope", error: null }]) {
      if (answer) state.rpc.get_topshot_open_trade_in_auctions = answer
      const res = await GET(req(base))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.meta.open_auctions).toBeNull()
      expect(body.rows).toHaveLength(1)
    }
  })
  it("nothing open, a stale list or an ended auction is an empty list (read ok)", async () => {
    state.rpc.get_topshot_open_trade_in_auctions = { data: openList({ auctions: [] }), error: null }
    expect((await (await GET(req(base))).json()).meta.open_auctions).toEqual([])
    state.rpc.get_topshot_open_trade_in_auctions = { data: openList({ list_read_at: new Date(Date.now() - 4 * 3_600_000).toISOString() }), error: null }
    expect((await (await GET(req(base))).json()).meta.open_auctions).toEqual([])
  })
})
