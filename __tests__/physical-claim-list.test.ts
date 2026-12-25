import { describe, it, expect } from "vitest"
import { EVERYTHING, extrasText, merge, viewOf, withPrinting, type Claim } from "@/lib/physical/claim-list"

// 2026-12-24: finding, sorting and narrowing a collector's list on the page (lib/physical/claim-list.ts).
const c = (id: string, o: Partial<Claim> & { n?: string; set?: string; no?: string } = {}): Claim => ({
  id, kind: "raw", quantity: 1, printing: null, printings: ["Normal"], added_via: "scan", created_at: "", slab: null, market_usd: null, priced_on: null,
  card: { game: "pokemon", name: o.n ?? id, set_name: o.set ?? "Set", card_number: o.no ?? "1", rarity: null, image_url: null, tcgplayer_url: null }, ...o,
})
const slab: Claim = { ...c("s"), kind: "graded", card: null, slab: { grader: "psa", cert_number: "84704893", grade: "10", verified: true, subject: "DAMIAN LILLARD", year: "2012", set_name: "PANINI PRIZM", card_number: "245" } }
const ids = (l: Claim[]) => l.map((x) => x.id)

describe("viewOf", () => {
  it("needs every word, in any order, and reads slabs by cert too", () => {
    const l = [c("a", { n: "Pikachu", set: "151" }), c("b", { n: "Pikachu", set: "Paldea" }), slab]
    expect(ids(viewOf(l, { ...EVERYTHING, q: "151 pika" }))).toEqual(["a"])
    expect(ids(viewOf(l, { ...EVERYTHING, q: "84704893" }))).toEqual(["s"])
    expect(viewOf(l, { ...EVERYTHING, q: "   " })).toHaveLength(3)
  })
  it("puts unpriced last in both price orders", () => {
    const l = [c("none"), c("lo", { market_usd: 1 }), c("hi", { market_usd: 5 })]
    expect(ids(viewOf(l, { ...EVERYTHING, sort: "high" }))).toEqual(["hi", "lo", "none"])
    expect(ids(viewOf(l, { ...EVERYTHING, sort: "low" }))).toEqual(["lo", "hi", "none"])
    expect(ids(l)).toEqual(["none", "lo", "hi"]) // the list itself is not reordered
  })
  it("orders numbers as numbers", () => {
    expect(ids(viewOf([c("a", { no: "10/99" }), c("b", { no: "9/99" })], { ...EVERYTHING, sort: "set" }))).toEqual(["b", "a"])
  })
  it("a slab is never an extra, and a one-way card is never 'printing not said'", () => {
    const l = [c("two", { quantity: 2 }), c("ways", { printings: ["Normal", "Holofoil"] }), slab]
    expect(ids(viewOf(l, { ...EVERYTHING, only: "extras" }))).toEqual(["two"])
    expect(ids(viewOf(l, { ...EVERYTHING, only: "unsaid" }))).toEqual(["ways"])
  })
})

it("saying the printing takes that printing's price, never another's", () => {
  const card = c("a", { market_usd: 1, prices: [{ printing: "Normal", usd: 1 }] })
  expect(withPrinting(card, "Normal").market_usd).toBe(1)
  expect(withPrinting(card, "Holofoil").market_usd).toBeNull()
})
it("extras keep one of each and name the printing", () => {
  expect(extrasText([c("Snivy", { quantity: 3, printing: "Holofoil" }), c("One")])).toBe("My extras\n2x Snivy 1 Set (Holofoil)")
})
it("a page that repeats a line keeps the count already changed here", () => {
  expect(merge([c("a", { quantity: 5 })], [c("a"), c("b")]).map((x) => x.quantity)).toEqual([5, 1])
})
