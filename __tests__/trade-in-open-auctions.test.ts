import { describe, it, expect } from "vitest"
import {
  OPEN_AUCTION_LIST_MAX_AGE_MS,
  fetchOpenTradeInAuctions,
  normalizeOpenAuctions,
  openAuctionsToShow,
} from "@/lib/insights/trade-in-open-auctions"

// 2026-12-18: the "Open on Top Shot now" panel of /insights/trade-in-auctions. Pins the three states: a read that
// is not the function's object shape is a FAILED read (never "nothing open"); a list read that is too old calls
// nothing open; a fresh read with no auction is an empty list. And the value rules: a row with no positive official
// value is dropped (never $0), a missing ask or estimate stays null (never $0).

const NOW = Date.parse("2026-12-18T14:00:00Z")
const edition = (over: Record<string, unknown> = {}) => ({
  external_id: "90:3169",
  player_name: "Jayson Tatum",
  set_name: "Metallic Gold LE",
  printing: "Standard",
  tier: "RARE",
  official_value: 59.5,
  rpc_estimate: 61,
  low_ask: 70,
  ...over,
})
const auction = (over: Record<string, unknown> = {}) => ({
  auction_id: "a1",
  title: "Trade in: Earn a Moment",
  opens_at: "2026-12-14T21:00:00Z",
  closes_at: "2026-12-21T20:00:00Z",
  eligible_editions: 99,
  values_read_at: "2026-12-18T10:56:00Z",
  values_read: 99,
  values_mapped: 99,
  editions: [edition()],
  ...over,
})
const payload = (over: Record<string, unknown> = {}) => ({ list_read_at: "2026-12-18T13:56:00Z", auctions: [auction()], ...over })

describe("normalizeOpenAuctions", () => {
  it("treats a non-object or an answer without an auctions array as a failed read, not as nothing open", () => {
    for (const bad of [null, undefined, "", 0, [], [payload()], {}, { list_read_at: "x" }, { auctions: "none" }]) {
      expect(normalizeOpenAuctions(bad)).toBeNull()
    }
  })

  it("keeps a well-formed auction and its edition values", () => {
    const d = normalizeOpenAuctions(payload())
    expect(d).not.toBeNull()
    expect(d!.auctions).toHaveLength(1)
    expect(d!.auctions[0]).toMatchObject({ auction_id: "a1", eligible_editions: 99, values_read: 99 })
    expect(d!.auctions[0].editions[0]).toMatchObject({ external_id: "90:3169", official_value: 59.5, rpc_estimate: 61, low_ask: 70 })
  })

  it("drops an edition with no positive official value and never renders a missing ask or estimate as 0", () => {
    const d = normalizeOpenAuctions(
      payload({
        auctions: [
          auction({
            editions: [
              edition({ external_id: "1:1", official_value: 0 }),
              edition({ external_id: "1:2", official_value: null }),
              edition({ external_id: "", official_value: 5 }),
              edition({ external_id: "1:3", rpc_estimate: null, low_ask: 0 }),
              edition({ external_id: "1:4", rpc_estimate: 0, low_ask: null, printing: null }),
            ],
          }),
        ],
      }),
    )!
    const eds = d.auctions[0].editions
    expect(eds.map((e) => e.external_id)).toEqual(["1:3", "1:4"])
    expect(eds[0].rpc_estimate).toBeNull()
    expect(eds[0].low_ask).toBeNull()
    expect(eds[1].rpc_estimate).toBeNull()
    expect(eds[1].low_ask).toBeNull()
    expect(eds[1].printing).toBe("Standard")
  })

  it("drops an auction with no id or title, and keeps 'values not read yet' distinct from 'no values'", () => {
    const d = normalizeOpenAuctions(
      payload({ auctions: [auction({ auction_id: "" }), auction({ title: null }), auction({ auction_id: "a2", values_read_at: null, values_read: 0, editions: [] })] }),
    )!
    expect(d.auctions.map((a) => a.auction_id)).toEqual(["a2"])
    expect(d.auctions[0].values_read_at).toBeNull()
    expect(d.auctions[0].values_read).toBe(0)
  })
})

describe("openAuctionsToShow", () => {
  it("shows a fresh read's auctions", () => {
    expect(openAuctionsToShow(normalizeOpenAuctions(payload()), NOW).map((a) => a.auction_id)).toEqual(["a1"])
  })

  it("calls nothing open when the read failed, has no list stamp, or the list read is too old", () => {
    expect(openAuctionsToShow(null, NOW)).toEqual([])
    expect(openAuctionsToShow(normalizeOpenAuctions(payload({ list_read_at: null })), NOW)).toEqual([])
    expect(openAuctionsToShow(normalizeOpenAuctions(payload({ list_read_at: "not a date" })), NOW)).toEqual([])
    const stale = new Date(NOW - OPEN_AUCTION_LIST_MAX_AGE_MS - 1000).toISOString()
    expect(openAuctionsToShow(normalizeOpenAuctions(payload({ list_read_at: stale })), NOW)).toEqual([])
    const justInside = new Date(NOW - OPEN_AUCTION_LIST_MAX_AGE_MS + 1000).toISOString()
    expect(openAuctionsToShow(normalizeOpenAuctions(payload({ list_read_at: justInside })), NOW)).toHaveLength(1)
  })

  it("never shows an auction whose end time has passed, and keeps one with no end time", () => {
    const d = normalizeOpenAuctions(
      payload({ auctions: [auction({ auction_id: "ended", closes_at: "2026-12-18T13:59:59Z" }), auction({ auction_id: "no-end", closes_at: null }), auction({ auction_id: "live" })] }),
    )
    expect(openAuctionsToShow(d, NOW).map((a) => a.auction_id)).toEqual(["no-end", "live"])
  })
})

describe("fetchOpenTradeInAuctions", () => {
  const db = (answer: { data: unknown; error: { message?: string } | null }, seen: { fn?: string; args?: Record<string, unknown> } = {}) => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      seen.fn = fn
      seen.args = args
      return answer
    },
  })

  it("reads the one function with the top count", async () => {
    const seen: { fn?: string; args?: Record<string, unknown> } = {}
    const r = await fetchOpenTradeInAuctions(db({ data: payload(), error: null }, seen), 7)
    expect(seen.fn).toBe("get_topshot_open_trade_in_auctions")
    expect(seen.args).toEqual({ p_top: 7 })
    expect(r.error).toBeNull()
    expect(r.data!.auctions).toHaveLength(1)
  })

  it("returns an error, not an empty list, when the read errors or the shape is wrong", async () => {
    const failed = await fetchOpenTradeInAuctions(db({ data: null, error: { message: "timeout" } }))
    expect(failed.data).toBeNull()
    expect(failed.error?.message).toBe("timeout")
    const wrong = await fetchOpenTradeInAuctions(db({ data: [], error: null }))
    expect(wrong.data).toBeNull()
    expect(wrong.error).not.toBeNull()
  })

  it("a fresh read with no auction open is an empty list, not an error", async () => {
    const r = await fetchOpenTradeInAuctions(db({ data: { list_read_at: "2026-12-18T13:56:00Z", auctions: [] }, error: null }))
    expect(r.error).toBeNull()
    expect(r.data).toEqual({ list_read_at: "2026-12-18T13:56:00Z", auctions: [] })
  })
})
