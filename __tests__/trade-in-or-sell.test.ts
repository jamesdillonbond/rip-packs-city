// __tests__/trade-in-or-sell.test.ts
//
// lib/insights/trade-in-or-sell.ts: the shared read behind /insights/trade-in-or-sell. Pins the honesty rules
// (a malformed answer is a FAILED read, a row without an ask or any trade-in figure is dropped, never $0) and the
// comparison (Top Shot's fee is netted from the ask, an official auction value outranks RPC's estimate, ties are
// not verdicts).

import { describe, expect, it } from "vitest"
import {
  fetchTradeInOrSell,
  isSmallRow,
  normalizeTradeInOrSell,
  normalizeTradeInOrSellRow,
  scoreAndSort,
  scoreTradeInOrSellRow,
  TOPSHOT_SELLER_FEE_PCT,
  type TradeInOrSellRow,
} from "@/lib/insights/trade-in-or-sell"

function row(over: Partial<TradeInOrSellRow> = {}): TradeInOrSellRow {
  return {
    edition_id: "e-1",
    external_id: "1:1",
    player_name: "A Player",
    team_name: null,
    set_name: "Set",
    tier: "RARE",
    series: 8,
    printing: "Standard",
    moments: 1,
    asp: 20,
    asp_at: "2026-12-20T00:00:00Z",
    bid_value: 10,
    bid_at: "2026-12-20T00:00:00Z",
    low_ask: 10,
    ...over,
  }
}

describe("normalizeTradeInOrSellRow", () => {
  it("drops a row with no ask, no trade-in figure or no edition, never rendering $0", () => {
    expect(normalizeTradeInOrSellRow({ ...row(), low_ask: null })).toBeNull()
    expect(normalizeTradeInOrSellRow({ ...row(), low_ask: 0 })).toBeNull()
    expect(normalizeTradeInOrSellRow({ ...row(), asp: null, bid_value: null })).toBeNull()
    expect(normalizeTradeInOrSellRow({ ...row(), edition_id: "" })).toBeNull()
  })
  it("keeps a row with only one trade-in figure, the other null (not 0)", () => {
    const r = normalizeTradeInOrSellRow({ ...row(), bid_value: null, bid_at: "x" })
    expect(r?.bid_value).toBeNull()
    expect(r?.bid_at).toBeNull()
    expect(r?.asp).toBe(20)
  })
})

describe("normalizeTradeInOrSell", () => {
  it("a non-object or a body without rows is a failed read, not an empty wallet", () => {
    expect(normalizeTradeInOrSell(null, "0x1")).toBeNull()
    expect(normalizeTradeInOrSell([], "0x1")).toBeNull()
    expect(normalizeTradeInOrSell({ moments: 0, editions: 0 }, "0x1")).toBeNull()
  })
  it("an indexed-nothing wallet reads as moments 0 with no rows", () => {
    const w = normalizeTradeInOrSell({ wallet: "0xabc", moments: 0, editions: 0, rows: [] }, "0xabc")
    expect(w).not.toBeNull()
    expect(w?.moments).toBe(0)
    expect(w?.rows).toEqual([])
  })
})

describe("scoreTradeInOrSellRow", () => {
  it("nets Top Shot's seller fee from the ask", () => {
    expect(TOPSHOT_SELLER_FEE_PCT).toBe(0.05)
    const s = scoreTradeInOrSellRow(row({ low_ask: 10 }))
    expect(s?.sell_net).toBe(9.5)
  })
  it("picks the larger trade-in figure and calls the verdict against what a sale keeps", () => {
    const s = scoreTradeInOrSellRow(row({ asp: 20, bid_value: 12, low_ask: 10 }))
    expect(s?.best_program).toBe("top_shot_this")
    expect(s?.best_trade_in).toBe(20)
    expect(s?.edge).toBe(10.5)
    expect(s?.verdict).toBe("trade_in")
  })
  it("an official open-auction value outranks RPC's estimate and is marked official", () => {
    const s = scoreTradeInOrSellRow(row({ asp: 5, bid_value: 6, official_value: 30, low_ask: 10 }))
    expect(s?.auction_value).toBe(30)
    expect(s?.auction_official).toBe(true)
    expect(s?.best_program).toBe("auction")
    const e = scoreTradeInOrSellRow(row({ asp: 5, bid_value: 6, low_ask: 10 }))
    expect(e?.auction_official).toBe(false)
  })
  it("a sale that keeps more is a sell verdict; a sub-cent difference is not a trade-in verdict", () => {
    expect(scoreTradeInOrSellRow(row({ asp: 5, bid_value: 6, low_ask: 10 }))?.verdict).toBe("sell")
    // ask 10 → keeps 9.50; a 9.50 trade-in figure is a tie
    expect(scoreTradeInOrSellRow(row({ asp: 9.5, bid_value: null, low_ask: 10 }))?.verdict).toBe("sell")
  })
})

describe("scoreAndSort + isSmallRow", () => {
  it("largest trade-in edge first, deterministic", () => {
    const out = scoreAndSort([
      row({ edition_id: "a", external_id: "1:1", asp: 11, low_ask: 10 }),
      row({ edition_id: "b", external_id: "1:2", asp: 40, low_ask: 10 }),
      row({ edition_id: "c", external_id: "1:3", asp: 1, bid_value: 1, low_ask: 10 }),
    ])
    expect(out.map((r) => r.edition_id)).toEqual(["b", "a", "c"])
  })
  it("a few-cent common on both sides is small; a cheap Moment that counts for $5 is not", () => {
    expect(isSmallRow(scoreTradeInOrSellRow(row({ asp: 0.4, bid_value: 0.3, low_ask: 0.5 }))!)).toBe(true)
    expect(isSmallRow(scoreTradeInOrSellRow(row({ asp: 5, bid_value: null, low_ask: 0.5 }))!)).toBe(false)
  })
})

describe("fetchTradeInOrSell", () => {
  it("a db error or a malformed answer is a failed read", async () => {
    const err = { rpc: async () => ({ data: null, error: { message: "boom" } }) }
    expect((await fetchTradeInOrSell(err, "0x1")).data).toBeNull()
    const bad = { rpc: async () => ({ data: [], error: null }) }
    const r = await fetchTradeInOrSell(bad, "0x1")
    expect(r.data).toBeNull()
    expect(r.error).not.toBeNull()
  })
  it("layers the official values and keeps the rows when that read fails", async () => {
    const body = { wallet: "0x1", moments: 1, editions: 1, editions_compared: 1, rows: [row()] }
    const ok = {
      rpc: async (fn: string) =>
        fn === "get_topshot_trade_in_or_sell"
          ? { data: body, error: null }
          : { data: { "e-1": { official_value: 25, auction_title: "Rookie Debut", closes_at: null } }, error: null },
    }
    const a = await fetchTradeInOrSell(ok, "0x1")
    expect(a.data?.rows[0].official_value).toBe(25)
    const failing = {
      rpc: async (fn: string) =>
        fn === "get_topshot_trade_in_or_sell" ? { data: body, error: null } : { data: null, error: { message: "down" } },
    }
    const b = await fetchTradeInOrSell(failing, "0x1")
    expect(b.data?.rows).toHaveLength(1)
    expect(b.data?.rows[0].official_value).toBeUndefined()
  })
})
