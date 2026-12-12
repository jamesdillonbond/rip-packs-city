import { describe, it, expect } from "vitest"

// 2026-12-11: lib/insights/trade-in-bid-board.ts fetchers (the route test mocks them). Pins: each sort orders on its
// own column with a UNIQUE tiebreak; ratio / edge sorts drop rows with no ask; min_bid filters; the player filter is
// cleaned; a failed read is { data: null, error }; a wallet answer of the wrong shape is a FAILED read, never empty.

import { fetchBidBoard, fetchBidWallet } from "@/lib/insights/trade-in-bid-board"

function fakeDb(res: { data: any; error: any }, rpcRes?: { data: any; error: any }) {
  const calls: string[] = []
  const q: any = {
    select: (_c: string) => { calls.push(`select`); return q },
    ilike: (c: string, p: string) => { calls.push(`ilike:${c}:${p}`); return q },
    eq: (c: string, v: string) => { calls.push(`eq:${c}:${v}`); return q },
    filter: (c: string, op: string, _v: string) => { calls.push(`filter:${c}:${op}`); return q },
    gte: (c: string, v: number) => { calls.push(`gte:${c}:${v}`); return q },
    not: (c: string, op: string) => { calls.push(`not:${c}:${op}`); return q },
    order: (c: string, o: any) => { calls.push(`order:${c}:${o.ascending ? "asc" : "desc"}`); return q },
    limit: (n: number) => { calls.push(`limit:${n}`); return Promise.resolve(res) },
  }
  return {
    calls,
    db: {
      from: (t: string) => { calls.push(`from:${t}`); return q },
      rpc: (fn: string, args: any) => { calls.push(`rpc:${fn}:${args.p_wallet}`); return Promise.resolve(rpcRes ?? { data: null, error: null }) },
    },
  }
}

const ROW = { edition_id: "e1", external_id: "281:9321", bid_value: 95, low_ask: 80, bid_to_ask: 1.19, bid_minus_ask: 15 }

describe("fetchBidBoard", () => {
  it("ratio (default): drops rows with no ratio, orders desc with a unique tiebreak, applies min bid and the cleaned player", async () => {
    const { db, calls } = fakeDb({ data: [ROW, { ...ROW, edition_id: "e2", bid_value: null }], error: null })
    const r = await fetchBidBoard(db as never, { player: "%flag_g%", sort: "ratio", minBid: 10, limit: 25 })
    expect(r.data).toHaveLength(1)
    expect(calls).toContain("from:v_insights_trade_in_bid")
    expect(calls).toContain("ilike:player_name:%flagg%")
    expect(calls).toContain("gte:bid_value:10")
    expect(calls).toContain("not:bid_to_ask:is")
    expect(calls).toContain("order:bid_to_ask:desc")
    expect(calls).toContain("order:edition_id:asc")
    expect(calls).toContain("limit:25")
  })
  it("bid and edge sorts order on their own columns; no min bid means no filter", async () => {
    const a = fakeDb({ data: [ROW], error: null })
    await fetchBidBoard(a.db as never, { sort: "bid", limit: 5 })
    expect(a.calls).toContain("order:bid_value:desc")
    expect(a.calls.some((c) => c.startsWith("gte:"))).toBe(false)
    const b = fakeDb({ data: [ROW], error: null })
    await fetchBidBoard(b.db as never, { sort: "edge", limit: 5 })
    expect(b.calls).toContain("not:bid_minus_ask:is")
    expect(b.calls).toContain("order:bid_minus_ask:desc")
  })
  it("league filters on the stored league (upper-case); 'all' or absent applies no league filter; set is a cleaned ilike", async () => {
    const w = fakeDb({ data: [{ ...ROW, league: "WNBA" }], error: null })
    const r = await fetchBidBoard(w.db as never, { sort: "ratio", league: "wnba", set: "Rookie_Debut%", limit: 5 })
    expect(w.calls).toContain("eq:league:WNBA")
    expect(w.calls).toContain("ilike:set_name:%RookieDebut%")
    expect(r.data?.[0].league).toBe("WNBA")
    const a = fakeDb({ data: [{ ...ROW, league: "bogus" }], error: null })
    const ra = await fetchBidBoard(a.db as never, { sort: "ratio", league: "all", limit: 5 })
    expect(a.calls.some((c) => c.startsWith("eq:"))).toBe(false)
    expect(a.calls.some((c) => c.startsWith("ilike:set_name"))).toBe(false)
    // an unrecognised stored league is null, never coerced to NBA
    expect(ra.data?.[0].league).toBeNull()
  })
  it("a failed read is data null with the error, never an empty board", async () => {
    const { db } = fakeDb({ data: null, error: { message: "boom" } })
    const r = await fetchBidBoard(db as never, { sort: "ratio", limit: 5 })
    expect(r.data).toBeNull()
    expect(r.error?.message).toBe("boom")
  })
})

describe("fetchBidWallet", () => {
  it("reads the wallet function and normalizes it", async () => {
    const { db, calls } = fakeDb({ data: [], error: null }, { data: { wallet: "0xabc", moments: 2, total_bid_value: 7, by_tier: [], top: [] }, error: null })
    const r = await fetchBidWallet(db as never, "0xabc")
    expect(calls).toContain("rpc:get_topshot_trade_in_bid_wallet:0xabc")
    expect(r.data?.total_bid_value).toBe(7)
  })
  it("an rpc error or a wrong shape is a failed read, never an empty wallet", async () => {
    const e = await fetchBidWallet(fakeDb({ data: [], error: null }, { data: null, error: { message: "x" } }).db as never, "0xabc")
    expect(e.data).toBeNull()
    const s = await fetchBidWallet(fakeDb({ data: [], error: null }, { data: [1, 2], error: null }).db as never, "0xabc")
    expect(s.data).toBeNull()
    expect(s.error?.message).toMatch(/unexpected/)
  })
})
