import { describe, it, expect, vi } from "vitest"

// 2026-12-11: the Top Shot edition page's "Trade-in auction value" read. Three states plus a failure, never two:
// a failed read and a not-yet-computed row both render NOTHING (decorative section) — neither may read as
// "no bid value"; a computed NULL bid is the stated "cannot be committed"; a value carries its sale count.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
import { toEditionBidRead } from "@/lib/insights/trade-in-bid-edition"

describe("toEditionBidRead", () => {
  it("a read error is failed, never 'none'", () => {
    expect(toEditionBidRead(null, { message: "boom" })).toEqual({ kind: "failed" })
  })
  it("no row is absent (not computed yet), never 'none'", () => {
    expect(toEditionBidRead(null, null)).toEqual({ kind: "absent" })
  })
  it("a computed row with no bid value is 'none'", () => {
    expect(toEditionBidRead({ bid_value: null, n_sales: 0, computed_at: "2026-12-12T01:00:00Z" }, null)).toEqual({ kind: "none", computedAt: "2026-12-12T01:00:00Z" })
  })
  it("a value carries the bid and the sales it came from", () => {
    expect(toEditionBidRead({ bid_value: "95.00", n_sales: 41, last_sale_at: "2026-12-11T20:00:00Z", computed_at: null }, null)).toEqual({
      kind: "value", bid: 95, sales: 41, lastSaleAt: "2026-12-11T20:00:00Z", computedAt: null,
    })
  })
})
