// 2026-12-31: a Trade Ticket pack's "retail" is a ticket count. It read as dollars on 40 pack pages ("Retail $10.00").
import { describe, expect, it } from "vitest"
import { isTicketPricedPack, packTicketCount, withoutTicketRetail } from "@/lib/packs/ticket-price"
import { shapeRealizedPulls } from "@/lib/packs/realized-pulls"
import { shapePullsBoard, shapeRow } from "@/lib/insights/pulls-board"
import { bucketPackMarketRows, type PackMarketRow } from "@/lib/insights/pack-market-board"

describe("withoutTicketRetail", () => {
  it("blanks the dollar retail and the ratio against it on a ticket pack, and nothing else", () => {
    expect(withoutTicketRetail({ title: "Origins Trade Ticket Pack", retail_price_usd: 10, retail_price: 10, secondary_vs_retail_ratio: 0.18, median_price_90d: 1.8 }))
      .toEqual({ title: "Origins Trade Ticket Pack", retail_price_usd: null, retail_price: null, secondary_vs_retail_ratio: null, median_price_90d: 1.8 })
    expect(withoutTicketRetail({ title: "WNBA Rookie Debut Trade Ticket pack" })).toEqual({ title: "WNBA Rookie Debut Trade Ticket pack" })
  })
  it("leaves every other pack's own object alone", () => {
    for (const title of ["Rookie Debut Standard Pack", "Silver Forge Pack", "Ticket to Ride", null]) {
      const row = { title, retail_price_usd: 9 }
      expect(withoutTicketRetail(row)).toBe(row)
    }
    expect(isTicketPricedPack(undefined)).toBe(false)
  })
})

describe("packTicketCount", () => {
  it("reads the count from either key and either unit, and never guesses one", () => {
    expect(packTicketCount("Origins Trade Ticket Pack", "10")).toBe(10)
    expect(packTicketCount("Quick Rip January Trade Ticket", 700000000)).toBe(7)
    expect(packTicketCount("Silver Forge Pack", null, "100")).toBe(100)
    expect(packTicketCount("Gold Forge Pack", null)).toBeNull()
    expect(packTicketCount("Run It Back (Trade Ticket)", null)).toBeNull()
    expect(packTicketCount("Rookie Debut Standard Pack", 9)).toBeNull()
  })
})

describe("the readers", () => {
  const q = Array.from({ length: 99 }, (_, i) => 0.2 + i * 0.1)
  it("pulls from a ticket pack are measured against its market price, never '$10'", () => {
    const t = shapeRealizedPulls({ n: 500, q }, { title: "Origins Trade Ticket Pack", retail_price_usd: 10, ev_pack_price: 3.7 })
    expect(t).toMatchObject({ kind: "spread", price: 3.7, priceKind: "market" })
    const d = shapeRealizedPulls({ n: 500, q }, { title: "Rookie Debut Standard Pack", retail_price_usd: 9, ev_pack_price: 3.7 })
    expect(d).toMatchObject({ price: 9, priceKind: "drop" })
  })
  it("a ticket pack is traded, never ranked as a discount to retail", () => {
    const row = (title: string): PackMarketRow => ({ dist_id: title, title, drop_size: 100, retail_price: 10, opened_pct: 50, n_sales: 100, n_sales_90d: 100, last_sale_price: 2, last_sale_at: null, median_price_90d: 2, secondary_vs_retail_ratio: 0.2 })
    const b = bucketPackMarketRows([row("Origins Trade Ticket Pack"), row("Rookie Debut Standard Pack")].map(withoutTicketRetail))
    expect(b.discount.map((r) => r.title)).toEqual(["Rookie Debut Standard Pack"])
    expect(b.mostTraded).toHaveLength(2)
  })
  it("the Pulls feed gives a ticket pack no drop price and no multiple of one", () => {
    const raw = (pack: string, price_kind: string) => ({ collection: "nba_top_shot", pack_nft_id: "1", opened_at: "2026-12-31T00:00:00Z", pack, price_usd: 10, price_kind, value_usd: 30, mult: 3 })
    expect(shapeRow(raw("Origins Trade Ticket Pack", "drop"))).toMatchObject({ price_usd: null, price_kind: null, mult: null, value_usd: 30 })
    expect(shapeRow(raw("Origins Trade Ticket Pack", "market"))).toMatchObject({ price_usd: 10, mult: 3 })
    expect(shapeRow(raw("Rookie Debut Standard Pack", "drop"))).toMatchObject({ price_usd: 10, price_kind: "drop", mult: 3 })
    const rows = [raw("Origins Trade Ticket Pack", "drop"), raw("Rookie Debut Standard Pack", "drop")]
    expect(shapePullsBoard({ lists: { best_roi: rows, latest: rows } }, null).lists).toMatchObject({ best_roi: [{ pack: "Rookie Debut Standard Pack" }], latest: [{}, {}] })
  })
})
