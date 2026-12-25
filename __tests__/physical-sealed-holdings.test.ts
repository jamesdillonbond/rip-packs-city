import { describe, it, expect } from "vitest"
import fs from "node:fs"
import { sealedChange, sealedProduct, sealedTotals, typedPaid, type SealedHolding } from "@/lib/physical/sealed-holdings"

// 2026-12-24: sealed products a collector has. Unknown is never $0, and paid is compared with market over the same boxes.
const ID = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b"
const row = { id: ID, group_id: 24325, game: "pokemon", group_name: "Black Bolt", name: "Booster Bundle", product_type: "booster_bundle", image_url: null, tcgplayer_url: null }
const h = (quantity: number, market: number | null, paid: number | null): SealedHolding => ({ product_id: ID, quantity, paid_each_usd: paid, product: { ...sealedProduct(row, new Map()), market_usd: market } })

describe("sealedChange", () => {
  it("takes a whole count, and leaves what was paid alone unless it is sent", () => {
    expect(sealedChange({ productId: ID, quantity: 2 })).toEqual({ productId: ID, quantity: 2 })
    expect(sealedChange({ productId: ID, quantity: 2, paidEach: null })).toEqual({ productId: ID, quantity: 2, paidEach: null })
    expect(sealedChange({ productId: ID, quantity: 2, paidEach: 0 })).toEqual({ productId: ID, quantity: 2, paidEach: 0 })
    expect(sealedChange({ productId: ID, quantity: 1, paidEach: 26.944 })).toEqual({ productId: ID, quantity: 1, paidEach: 26.94 })
  })
  it.each([null, {}, { productId: "x", quantity: 1 }, { productId: ID, quantity: 0 }, { productId: ID, quantity: 1.5 }, { productId: ID, quantity: "2" }, { productId: ID, quantity: 1000 }, { productId: ID, quantity: 1, paidEach: -1 }, { productId: ID, quantity: 1, paidEach: "9" }, { productId: ID, quantity: 1, paidEach: 100001 }])("refuses %j", (b) => {
    expect(typeof sealedChange(b)).toBe("string")
  })
})

it.each<[string, number | null | undefined]>([["49.99", 49.99], ["$1,249.50", 1249.5], ["", null], ["  ", null], ["0", 0], [".5", 0.5], ["1,2", undefined], ["abc", undefined], ["-4", undefined], ["$", null], [".", undefined], ["4.999", undefined], ["100001", undefined]])("typed paid %j is %j", (raw, want) => {
  expect(typedPaid(raw)).toBe(want)
})

it("a product with no price row, or a zero one, has no price", () => {
  expect(sealedProduct(row, new Map()).market_usd).toBeNull()
  expect(sealedProduct(row, new Map([[ID, { product_id: ID, market_usd: 0, priced_on: "2026-12-24" }]]))).toMatchObject({ market_usd: null, priced_on: null })
  expect(sealedProduct(row, new Map([[ID, { product_id: ID, market_usd: "26.94", priced_on: "2026-12-24" }]]))).toMatchObject({ market_usd: 26.94, priced_on: "2026-12-24" })
})

it("totals: unpriced boxes are counted, not valued; paid against market covers only boxes with both", () => {
  const t = sealedTotals([h(2, 30, 20), h(1, 100, null), h(3, null, 50)])
  expect(t).toEqual({ items: 6, market: 160, priced: 3, both: { items: 2, paid: 40, market: 60 } })
})

it("the table and the reader are closed to everyone but the server", () => {
  const f = fs.readdirSync("supabase/migrations").filter((x) => x.endsWith("_physical_sealed_holdings.sql"))
  expect(f).toHaveLength(1)
  const sql = fs.readFileSync(`supabase/migrations/${f[0]}`, "utf8")
  expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/)
  expect(sql).toMatch(/REVOKE ALL ON TABLE public\.physical_sealed_holdings FROM PUBLIC, anon, authenticated/)
  expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.get_sealed_latest_prices\(uuid\[\]\) FROM PUBLIC, anon, authenticated/)
})
