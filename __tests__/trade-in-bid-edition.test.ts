import { describe, it, expect, vi } from "vitest"

// 2026-12-11: the Top Shot edition page's "Trade-in auction value" read. Three states plus a failure, never two:
// a failed read and a not-yet-computed row both render NOTHING (decorative section) — neither may read as
// "no bid value"; a computed NULL bid is the stated "cannot be committed"; a value carries its sale count.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
import { toEditionBidRead, toEditionOfficialRead, tradeInSectionShows } from "@/lib/insights/trade-in-bid-edition"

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

// 2026-12-18: Top Shot's OWN value for the edition in an auction open now. Failed, not eligible and a value are
// three different answers; only a value renders.
describe("toEditionOfficialRead", () => {
  const NOW = Date.parse("2026-12-18T16:30:00Z")
  const entry = (over: Record<string, unknown> = {}) => ({ official_value: 952.5, auction_title: "Trade in: Earn a Moment", auction_id: "a1", closes_at: "2026-12-21T20:00:00Z", values_read_at: "2026-12-18T10:56:00Z", ...over })
  it("a read error or a wrong shape is failed, never 'not eligible'", () => {
    expect(toEditionOfficialRead(null, { message: "boom" }, "e1", NOW)).toEqual({ kind: "failed" })
    expect(toEditionOfficialRead(null, null, "e1", NOW)).toEqual({ kind: "failed" })
    expect(toEditionOfficialRead([], null, "e1", NOW)).toEqual({ kind: "failed" })
  })
  it("an answered read without this edition is none; so is another edition's entry and a zero value", () => {
    expect(toEditionOfficialRead({}, null, "e1", NOW)).toEqual({ kind: "none" })
    expect(toEditionOfficialRead({ e2: entry() }, null, "e1", NOW)).toEqual({ kind: "none" })
    expect(toEditionOfficialRead({ e1: entry({ official_value: 0 }) }, null, "e1", NOW)).toEqual({ kind: "none" })
  })
  it("a value carries Top Shot's figure, the auction and its closing time", () => {
    expect(toEditionOfficialRead({ e1: entry() }, null, "e1", NOW)).toEqual({
      kind: "value", value: 952.5, auctionTitle: "Trade in: Earn a Moment", closesAt: "2026-12-21T20:00:00Z", valuesReadAt: "2026-12-18T10:56:00Z",
    })
  })
  it("an auction that has already closed is none, even from a cached answer; a missing closing time is kept", () => {
    expect(toEditionOfficialRead({ e1: entry({ closes_at: "2026-12-18T16:00:00Z" }) }, null, "e1", NOW)).toEqual({ kind: "none" })
    expect(toEditionOfficialRead({ e1: entry({ closes_at: null }) }, null, "e1", NOW)).toMatchObject({ kind: "value", closesAt: null })
  })
})

describe("tradeInSectionShows", () => {
  const value = { kind: "value", bid: 95, sales: 41, lastSaleAt: null, computedAt: null } as const
  const official = { kind: "value", value: 952.5, auctionTitle: "T", closesAt: null, valuesReadAt: null } as const
  it("no section when neither read has anything to say — a failed read is not 'no value'", () => {
    for (const read of [{ kind: "failed" }, { kind: "absent" }] as const) {
      for (const off of [{ kind: "failed" }, { kind: "none" }] as const) expect(tradeInSectionShows(read, off).any).toBe(false)
    }
  })
  it("Top Shot's value shows even when RPC's read failed or has not been computed", () => {
    expect(tradeInSectionShows({ kind: "failed" }, official)).toEqual({ official: true, estimate: false, none: false, any: true })
    expect(tradeInSectionShows({ kind: "absent" }, official)).toEqual({ official: true, estimate: false, none: false, any: true })
  })
  it("with Top Shot's value on the page, 'cannot be committed' is never printed", () => {
    expect(tradeInSectionShows({ kind: "none", computedAt: null }, official)).toEqual({ official: true, estimate: false, none: false, any: true })
    expect(tradeInSectionShows({ kind: "none", computedAt: null }, { kind: "none" })).toEqual({ official: false, estimate: false, none: true, any: true })
    expect(tradeInSectionShows({ kind: "none", computedAt: null }, { kind: "failed" })).toEqual({ official: false, estimate: false, none: true, any: true })
  })
  it("both figures show side by side when both exist", () => {
    expect(tradeInSectionShows(value, official)).toEqual({ official: true, estimate: true, none: false, any: true })
    expect(tradeInSectionShows(value, { kind: "none" })).toEqual({ official: false, estimate: true, none: false, any: true })
  })
})
