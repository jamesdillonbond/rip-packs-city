import { describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { buildSetSingles, fetchSetSingles, isPlainBoosterPack, oddsText, studyName, type RateRow, type SetSingles, type SetSinglesRead, type SingleRow } from "@/lib/sealed/set-singles"
import SetSinglesPanel from "@/components/sealed/SetSinglesPanel"

// /sealed/set/<id> singles (2026-12-24): a failed read says so and is never "no cards"; a card's price is its main
// printing, never a reverse holo or a price TCGplayer stopped refreshing; hits show only with a study and a price for
// every rated rarity, and the copy says what the number leaves out.

const one = (id: string, rarity: string, prices: [string, number | null, string?][], name = id): SingleRow => ({
  id, name, card_number: "1/9", rarity, image_url: null, tcgplayer_url: `https://tcgplayer.test/${id}`,
  tcg_single_prices: prices.map(([sub_type, market_usd, priced_on = "2026-12-23"]) => ({ sub_type, market_usd, priced_on })),
})
const rate = (rarity: string, per_pack: number): RateRow => ({ rarity, per_pack, source: "TCGplayer Authentication Center study (tcgplayer.com, article 1b9f)", sample_packs: 8000, source_kind: "company_study" })

describe("buildSetSingles", () => {
  // Re-pinned 2026-12-24 (was "never a reverse holo"): a card that only comes as a reverse holo was called unpriced,
  // which hid a $2,999.99 Skyridge card and read "295 of 575 cards have a price" on Ascended Heroes.
  it("prices the main printing: Holofoil, then Normal, then the highest; a reverse holo only when it is the card's one price", () => {
    const d = buildSetSingles([one("a", "Rare", [["Normal", 1], ["Holofoil", 3], ["Reverse Holofoil", 99]]), one("b", "Rare", [["Unlimited Holofoil", 7], ["1st Edition Holofoil", 9]]), one("c", "Rare", [["Reverse Holofoil", 50]])], [], null)
    expect(d.top.map((t) => [t.single_id, t.market_usd, t.printing])).toEqual([["c", 50, "Reverse Holofoil"], ["b", 9, "1st Edition Holofoil"], ["a", 3, "Holofoil"]])
    expect([d.cards, d.priced]).toEqual([3, 3])
  })
  it("a reverse-holo-only card never enters the hit average or its card count", () => {
    const d = buildSetSingles([one("a", "Double Rare", [["Holofoil", 2]]), one("r", "Double Rare", [["Reverse Holofoil", 900]])], [rate("Double Rare", 0.5)], null)
    expect(d.hit_usd).toBe(1)
    expect(d.rates[0]).toMatchObject({ cards: 1, priced: 1, avg_usd: 2 })
  })
  it("drops a price 15+ days older than the set's newest and keeps one 14 days older", () => {
    const d = buildSetSingles([one("new", "Rare", [["Holofoil", 1]]), one("ok", "Rare", [["Holofoil", 5, "2026-12-09"]]), one("dead", "Rare", [["Holofoil", 500, "2026-12-08"]])], [], null)
    expect(d.top.map((t) => t.single_id)).toEqual(["ok", "new"])
  })
  it("hit value = rate × average per rated rarity; Ball-pattern cards are their own rarity", () => {
    const rows = [one("a", "Double Rare", [["Holofoil", 2]]), one("b", "Double Rare", [["Holofoil", 4]]), one("c", "Double Rare", [["Holofoil", 600]], "Eevee (Master Ball Pattern)"), one("d", "Hyper Rare", [["Holofoil", 100]])]
    const d = buildSetSingles(rows, [rate("Hyper Rare", 0.01), rate("Double Rare", 0.2)], null)
    expect(d.hit_usd).toBe(1.6)
    expect(d.rates.map((r) => [r.rarity, r.cards, r.avg_usd])).toEqual([["Double Rare", 2, 3], ["Hyper Rare", 1, 100]])
  })
  it("a rated rarity with no priced card makes the hit value unknown, never a smaller sum", () => {
    expect(buildSetSingles([one("a", "Double Rare", [["Holofoil", 2]]), one("d", "Hyper Rare", [["Holofoil", null]])], [rate("Double Rare", 0.2), rate("Hyper Rare", 0.01)], null).hit_usd).toBeNull()
    expect(buildSetSingles([one("a", "Double Rare", [["Holofoil", 2]])], [], null).hit_usd).toBeNull()
  })
  it("only the plain booster pack is the pack", () => {
    expect(["Journey Together Booster Pack", "Journey Together Sleeved Booster Pack", "Journey Together Fun Pack", "Journey Together Booster Pack Art Bundle [Set of 4]"].map(isPlainBoosterPack)).toEqual([true, false, false, false])
  })
})

/** A db whose reads answer by table, in order; the last answer repeats. */
function fakeDb(answers: Record<string, unknown[]>) {
  const from = vi.fn((t: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "eq", "order", "range", "limit", "gte", "gt"]) b[m] = () => b
    b.then = (ok: (r: unknown) => unknown) => { const q = answers[t] ?? []; return Promise.resolve(q.length > 1 ? q.shift() : q[0]).then(ok) }
    return b
  })
  return { from }
}
const good = (data: unknown) => ({ data, error: null })
const bad = { data: null, error: { message: "boom" } }

describe("fetchSetSingles", () => {
  it("no singles in the catalogue, or none priced → none", async () => {
    expect(await fetchSetSingles(1, fakeDb({ tcg_singles: [good([])] }))).toEqual({ state: "none" })
    expect(await fetchSetSingles(1, fakeDb({ tcg_singles: [good([one("a", "Rare", [])])], tcg_set_pull_rates: [good([])] }))).toEqual({ state: "none" })
  })
  it("any failed read is failed — never 'none', and never a partial set", async () => {
    const rows = good([one("a", "Double Rare", [["Holofoil", 2]])])
    const full = good(Array.from({ length: 1000 }, (_, i) => one(`c${i}`, "Common", [["Normal", 1]])))
    for (const a of [{ tcg_singles: [bad] }, { tcg_singles: [full, bad] }, { tcg_singles: [rows], tcg_set_pull_rates: [bad] }, { tcg_singles: [rows], tcg_set_pull_rates: [good([rate("Double Rare", 0.2)])], sealed_products: [bad] }] as Record<string, unknown[]>[]) {
      expect(await fetchSetSingles(1, fakeDb(a))).toEqual({ state: "failed" })
    }
  })
  it("reads past the 1,000-row page and takes the plain pack's latest price", async () => {
    const db = fakeDb({
      tcg_singles: [good(Array.from({ length: 1000 }, (_, i) => one(`c${i}`, "Common", [["Normal", 1]]))), good([one("z", "Double Rare", [["Holofoil", 50]])])],
      tcg_set_pull_rates: [good([rate("Double Rare", 0.2)])],
      sealed_products: [good([{ id: "p", name: "X Booster Pack" }, { id: "q", name: "X Fun Pack" }])],
      sealed_price_snapshots: [good([{ market_usd: "5.5", snapshot_date: "2026-12-23" }])],
    })
    const r = await fetchSetSingles(1, db)
    expect(r).toMatchObject({ state: "ok", data: { cards: 1001, hit_usd: 10, pack: { product_id: "p", market_usd: 5.5 } } })
    expect(db.from.mock.calls.filter((c) => c[0] === "sealed_price_snapshots")).toHaveLength(1)
  })
})

const data = (o: Partial<SetSingles> = {}): SetSingles => ({
  ...buildSetSingles([one("a", "Special Illustration Rare", [["Holofoil", 78.74]], "Lillie's Clefairy ex"), one("b", "Double Rare", [["Holofoil", 5.7]])], [rate("Double Rare", 0.2)], { product_id: "p", name: "Journey Together Booster Pack", market_usd: 6.37, priced_on: "2026-12-23" }), ...o,
})
const html = (read: SetSinglesRead) => renderToStaticMarkup(<SetSinglesPanel read={read} set="Journey Together" />)

describe("SetSinglesPanel", () => {
  it("a failed read says so; a set with no singles shows nothing", () => {
    expect(html({ state: "failed" })).toContain("load this set")
    expect(html({ state: "none" })).toBe("")
  })
  it("shows hits against the pack price, the odds, the study and what is left out", () => {
    const h = html({ state: "ok", data: data() })
    expect(h).toContain("On average $1.14 of hits per pack, against $6.37 for the pack.")
    expect(h).toContain("1 in 5 packs · 1 card")
    expect(h).toContain("Odds from TCGplayer Authentication Center study, 8,000+ packs")
    expect(h).not.toContain("1b9f")
    expect(h).toContain("reverse holos aren")
    expect(h).toContain("$78.74")
  })
  it("no study, or an unknown hit value → the cards alone, no hit number", () => {
    for (const o of [{ study: null, rates: [], hit_usd: null }, { hit_usd: null }]) {
      const h = html({ state: "ok", data: data(o) })
      expect(h).not.toContain("set-hits")
      expect(h).toContain("Top cards in Journey Together")
    }
  })
  it("odds wording", () => {
    expect([oddsText(0.2), oddsText(1.3), oddsText(0.0008), oddsText(0)]).toEqual(["1 in 5 packs", "1.3 per pack", "1 in 1,250 packs", "—"])
    expect(studyName("A study (x)")).toBe("A study")
  })
})
