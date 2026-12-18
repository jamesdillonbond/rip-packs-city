import { describe, it, expect } from "vitest"
import {
  OPEN_AUCTION_LIST_MAX_AGE_MS,
  annotateOfficialValues,
  fetchOpenAuctionsWallet,
  fetchOpenTradeInAuctions,
  fmtUsdCents,
  normalizeOfficialValues,
  normalizeOpenAuctions,
  normalizeOpenAuctionsWallet,
  openAuctionWalletToShow,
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

// 2026-12-18 (second pass): the same official values on the board's rows and in the wallet arm.
describe("fmtUsdCents", () => {
  it("always shows the cents a bid counts with, and a dash for a missing value — never $0", () => {
    expect(fmtUsdCents(952.5)).toBe("$952.50")
    expect(fmtUsdCents(1756)).toBe("$1,756.00")
    expect(fmtUsdCents(10881.16)).toBe("$10,881.16")
    expect(fmtUsdCents(null)).toBe("—")
    expect(fmtUsdCents(undefined)).toBe("—")
    expect(fmtUsdCents(Number.NaN)).toBe("—")
    expect(fmtUsdCents(-50.34)).toBe("-$50.34")
  })
})

describe("official values on board rows", () => {
  const rows = [
    { edition_id: "e1", bid_value: 60 },
    { edition_id: "e2", bid_value: 5 },
  ]
  const db = (answer: unknown) => {
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
    return {
      calls,
      rpc: (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args })
        if (answer instanceof Error) throw answer
        return Promise.resolve(answer as { data: unknown; error: { message?: string } | null })
      },
    }
  }

  it("a map that is not an object is a failed read; an entry without a positive value is dropped, never $0", () => {
    expect(normalizeOfficialValues(null)).toBeNull()
    expect(normalizeOfficialValues([])).toBeNull()
    expect(normalizeOfficialValues("x")).toBeNull()
    expect(normalizeOfficialValues({})).toEqual({})
    expect(normalizeOfficialValues({ e1: { official_value: 59.5, auction_title: "T" }, e2: { official_value: 0 }, e3: null })).toEqual({
      e1: { official_value: 59.5, auction_title: "T", auction_id: null, closes_at: null, values_read_at: null },
    })
    expect(normalizeOfficialValues({ e1: { official_value: 59.5, auction_title: "T", auction_id: "a1", closes_at: "2026-12-21T20:00:00Z", values_read_at: "2026-12-18T10:56:00Z" } })).toEqual({
      e1: { official_value: 59.5, auction_title: "T", auction_id: "a1", closes_at: "2026-12-21T20:00:00Z", values_read_at: "2026-12-18T10:56:00Z" },
    })
  })

  it("marks only the rows whose edition is eligible, and asks for exactly the rows' editions", async () => {
    const d = db({ data: { e1: { official_value: 59.5, auction_title: "Trade in: Earn a Moment", closes_at: "2026-12-21T20:00:00Z" } }, error: null })
    const out = await annotateOfficialValues(d, rows)
    expect(out[0]).toMatchObject({ official_closes_at: "2026-12-21T20:00:00Z" })
    expect(d.calls).toEqual([{ fn: "get_topshot_open_auction_values", args: { p_edition_ids: ["e1", "e2"] } }])
    expect(out[0]).toMatchObject({ edition_id: "e1", bid_value: 60, official_value: 59.5, official_auction: "Trade in: Earn a Moment" })
    expect(out[1]).toEqual({ edition_id: "e2", bid_value: 5 })
  })

  it("a failed, thrown, malformed or slow read hands back the rows exactly as read — it never fails or empties the board", async () => {
    expect(await annotateOfficialValues(db({ data: null, error: { message: "boom" } }), rows)).toBe(rows)
    expect(await annotateOfficialValues(db(new Error("no rpc")), rows)).toBe(rows)
    expect(await annotateOfficialValues(db({ data: [1, 2], error: null }), rows)).toBe(rows)
    const never = { rpc: () => new Promise<{ data: unknown; error: null }>(() => {}) }
    expect(await annotateOfficialValues(never, rows, 20)).toBe(rows)
  })

  it("no rows means no read", async () => {
    const d = db({ data: {}, error: null })
    expect(await annotateOfficialValues(d, [])).toEqual([])
    expect(d.calls).toHaveLength(0)
  })
})

describe("the wallet against the open auctions", () => {
  const top = (over: Record<string, unknown> = {}) => ({
    edition_key: "90:3169", player_name: "Jayson Tatum", set_name: "Metallic Gold LE", printing: "Standard", tier: "RARE",
    official_value: 59.5, moments: 3, total: 178.5, ...over,
  })
  const wa = (over: Record<string, unknown> = {}) => ({
    auction_id: "a1", title: "Trade in: Earn a Moment", closes_at: "2026-12-21T20:00:00Z", values_read_at: "2026-12-18T13:00:00Z",
    eligible_moments: 3, eligible_editions: 1, total_official_value: 178.5, top: [top()], ...over,
  })
  const answer = (over: Record<string, unknown> = {}) => ({ wallet: "0xaa", list_read_at: "2026-12-18T13:56:00Z", wallet_has_moments: true, auctions: [wa()], ...over })

  it("a wrong shape is a failed read — never 'holds nothing eligible'", () => {
    expect(normalizeOpenAuctionsWallet(null)).toBeNull()
    expect(normalizeOpenAuctionsWallet([])).toBeNull()
    expect(normalizeOpenAuctionsWallet({ wallet_has_moments: true })).toBeNull()
    expect(normalizeOpenAuctionsWallet({ auctions: [] })).toBeNull()
    expect(normalizeOpenAuctionsWallet({ auctions: [], wallet_has_moments: "yes" })).toBeNull()
  })

  it("keeps 'not indexed' apart from 'indexed, none eligible', and 'values not read yet' apart from both", () => {
    const unindexed = normalizeOpenAuctionsWallet(answer({ wallet_has_moments: false, auctions: [wa({ eligible_moments: 0, eligible_editions: 0, total_official_value: 0, top: [] })] }))
    expect(unindexed?.wallet_has_moments).toBe(false)
    const notRead = normalizeOpenAuctionsWallet(answer({ auctions: [wa({ values_read_at: null, eligible_moments: 0, total_official_value: 0, top: [] })] }))
    expect(notRead?.auctions[0].values_read_at).toBeNull()
    const ok = normalizeOpenAuctionsWallet(answer())
    expect(ok?.auctions[0]).toMatchObject({ eligible_moments: 3, eligible_editions: 1, total_official_value: 178.5 })
    expect(ok?.auctions[0].top[0]).toMatchObject({ edition_key: "90:3169", official_value: 59.5, moments: 3, total: 178.5 })
  })

  it("drops a top row without a positive value or count, never $0", () => {
    const d = normalizeOpenAuctionsWallet(answer({ auctions: [wa({ top: [top(), top({ edition_key: "1:2", official_value: 0 }), top({ edition_key: "1:3", moments: 0 }), top({ edition_key: null })] })] }))
    expect(d?.auctions[0].top.map((t) => t.edition_key)).toEqual(["90:3169"])
  })

  it("a stale list calls nothing open; an ended auction is not shown", () => {
    const d = normalizeOpenAuctionsWallet(answer())
    expect(openAuctionWalletToShow(d, NOW)).toHaveLength(1)
    expect(openAuctionWalletToShow(d, Date.parse("2026-12-18T13:56:00Z") + OPEN_AUCTION_LIST_MAX_AGE_MS + 1)).toEqual([])
    expect(openAuctionWalletToShow(normalizeOpenAuctionsWallet(answer({ list_read_at: null })), NOW)).toEqual([])
    expect(openAuctionWalletToShow(normalizeOpenAuctionsWallet(answer({ auctions: [wa({ closes_at: "2026-12-18T13:59:00Z" })] })), NOW)).toEqual([])
    expect(openAuctionWalletToShow(null, NOW)).toEqual([])
  })

  it("the fetcher passes the wallet and limit, and maps an error or a wrong shape to an error — never empty data", async () => {
    const calls: unknown[] = []
    const good = { rpc: (fn: string, args: Record<string, unknown>) => (calls.push([fn, args]), Promise.resolve({ data: answer(), error: null })) }
    const r = await fetchOpenAuctionsWallet(good, "0xaa")
    expect(calls).toEqual([["get_topshot_open_auction_wallet", { p_wallet: "0xaa", p_limit: 25 }]])
    expect(r.error).toBeNull()
    expect(r.data?.auctions).toHaveLength(1)
    const failed = await fetchOpenAuctionsWallet({ rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }) }, "0xaa")
    expect(failed).toEqual({ data: null, error: { message: "boom" } })
    const shapeless = await fetchOpenAuctionsWallet({ rpc: () => Promise.resolve({ data: "nope", error: null }) }, "0xaa")
    expect(shapeless.data).toBeNull()
    expect(shapeless.error).not.toBeNull()
  })
})
