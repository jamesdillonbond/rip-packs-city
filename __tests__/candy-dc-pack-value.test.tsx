// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

// 2026-12-24 — what a DC3 Super Power Pack holds. Pinned: a series with an unpriced comic has no value (never a $0
// comic), the pack token's own catalogue row and the sixth comic are not in the pool, and the average is the count
// over the minted comics.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }))

import CandyDcPackValues from "@/components/candy/CandyDcPackValues"
import CandyIssuePack from "@/components/candy/CandyIssuePack"
import CandyPackPull from "@/components/candy/CandyPackPull"
import { DC3_PACKS } from "@/lib/candy/dc3-packs"
import { dcPackRows } from "@/lib/candy/dc-pack-rows"
import { issuePackValue, issueShareWorthAtLeast, toIssuePacks } from "@/lib/candy/issue-packs"
import { computeIssuePacks, readIssuePacks } from "@/lib/candy/issue-packs-server"
import { issueCardPack } from "@/lib/candy/pack-odds"
import { CANDY_PACK_SPECS, candyPackPull, type CandyPackCard, type CandyPackPullView } from "@/lib/candy/pack-pull-model"
import { readCandyPackValues } from "@/lib/candy/pack-pull-server"
import { toWalletSealedPacks, withPackValues } from "@/lib/candy/wallet-sealed-packs"

afterEach(cleanup)

const DC = CANDY_PACK_SPECS.filter((s) => s.line === "dc")
const spec = (end: string) => DC.find((s) => s.setSlug.endsWith(end))!
const CRISIS2 = spec("series-2-crisis-on-infinite-earths")
const JLSS = spec("justice-league-vs-suicide-squad")
const TIERS = ["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY"]
const comics = (setId: string, prices: (number | null)[], supply = [5000, 4750, 2750, 1750, 750]): CandyPackCard[] => [
  ...TIERS.map((tier, i) => ({ setId, tier, badges: [], supply: supply[i], price: prices[i] })),
  // The chain catalogues the sealed pack itself in the set, with no mint count.
  { setId, tier: null, badges: [], supply: null, price: null },
]
const C2 = [1.18, 3.27, 11.91, 20.53, 109.2]

describe("the model", () => {
  it("every series is listed once, and packs × 3 is a count of comics", () => {
    expect(DC).toHaveLength(17)
    expect(new Set(DC3_PACKS.flatMap((d) => [d.address, d.setId, d.slug])).size).toBe(51)
    expect(DC.every((s) => s.slots === 3 && s.priceUsd === null && s.setIds.length === 1)).toBe(true)
    expect(DC.some((s) => /superman/i.test(s.name))).toBe(false)
  })
  it("the average is the count over the minted comics, and a pack always holds one Rare or better", () => {
    const p = candyPackPull(CRISIS2, comics(CRISIS2.setIds[0], C2))
    if (p.status !== "ok") throw new Error(p.status)
    const mean = (5000 * 1.18 + 4750 * 3.27 + 2750 * 11.91 + 1750 * 20.53 + 750 * 109.2) / 5000
    expect(p.averageUsd).toBeCloseTo(mean, 2)
    expect(p.typicalUsd).toBeLessThan(p.averageUsd)
    // Cheapest possible pack: two Commons and a Rare. Without the guarantee the floor would be three Commons, $3.54.
    expect(p.quantiles[0]).toBeCloseTo(2 * 1.18 + 11.91, 2)
    expect(p.unpricedCards).toBe(0)
  })
  it("one unpriced comic holds the value back and says how many are priced", () => {
    expect(candyPackPull(CRISIS2, comics(CRISIS2.setIds[0], [1.18, 3.27, 11.91, 20.53, null]))).toMatchObject({ status: "waiting", priced: 4, needed: 5 })
  })
  it("the sixth comic is not in the packs; a pool that does not add up has no value", () => {
    const id = JLSS.setIds[0]
    const five = comics(id, [0.52, 0.44, 0.41, 0.52, 5.62])
    const six = [...five, { setId: id, tier: "LEGENDARY", badges: [], supply: 181, price: 8.92 }]
    expect(candyPackPull(JLSS, six)).toEqual(candyPackPull(JLSS, five))
    expect(candyPackPull(CRISIS2, [...comics(CRISIS2.setIds[0], C2), { setId: CRISIS2.setIds[0], tier: "LEGENDARY", badges: [], supply: 181, price: 1 }]).status).toBe("mismatch")
  })
})

const view = (over: Partial<CandyPackPullView> = {}): CandyPackPullView => ({
  line: "dc", setSlug: CRISIS2.setSlug, name: CRISIS2.name, address: CRISIS2.address, packs: 5000, priceUsd: null, slots: 3, sourceUrl: CRISIS2.sourceUrl,
  pull: candyPackPull(CRISIS2, comics(CRISIS2.setIds[0], C2)), asks: 1, lowestAskUsd: 60, asksFailed: false, ...over,
})
const waiting = (setSlug: string) => view({ setSlug, pull: { status: "waiting", priced: 4, needed: 5, groups: [] } })

describe("the Super Power Pack panel", () => {
  it("the set page says comics, how many packs were made, and never a Candy price RPC does not know", () => {
    const { container } = render(<CandyPackPull pack={view()} />)
    const t = container.textContent!
    for (const s of ["Typical pack", "Packs made", "5,000", "3 comics each", "at least one of them Rare or better", "comics would likely bring less"]) expect(t).toContain(s)
    expect(t).not.toMatch(/Candy’s price|\bcards\b|confidence/)
  })
  it("does not call an average that sits under the typical pack lifted", () => {
    const pull = { ...view().pull, typicalUsd: 28.42, averageUsd: 23.88 } as CandyPackPullView["pull"]
    const t = render(<CandyPackPull pack={view({ pull })} />).container.textContent!
    expect(t).toContain("across every pack made")
    expect(t).not.toContain("lifted by")
  })
})

describe("single-comic packs", () => {
  const card = (tier: string, supply: number, price_usd: number | null, key = `k:${tier}:${supply}`) => ({ key, tier, supply, price_usd })
  const raw = (name: string, packs: number, cards: unknown[]) => ({ address: `A-${name}`, name, packs, set_slug: name.toLowerCase(), cards })
  // Real counts and prices, 2026-12-24.
  const B181 = raw("B181", 2000, [card("COMMON", 800, 10.59), card("UNCOMMON", 600, 8.44), card("RARE", 300, 11.75), card("EPIC", 200, 68.08), card("LEGENDARY", 100, null)])
  const SUMMER = raw("SUMMER", 1938, [card("COMMON", 154, 8.13), card("UNCOMMON", 775, 9.89), card("RARE", 581, 12.28), card("EPIC", 388, 34.87), card("LEGENDARY", 194, 19.86)])
  const PENGUIN = raw("PENGUIN", 2000, [card("COMMON", 800, 1), card("UNCOMMON", 600, 1), card("RARE", 300, 1), card("EPIC", 200, 1), card("LEGENDARY", 100, 1, "a"), card("LEGENDARY", 100, 1, "b")])
  const TITANS = raw("TITANS", 2500, [card("COMMON", 2000, 1), card("UNCOMMON", 1500, 1), card("RARE", 750, 1), card("EPIC", 500, 1), card("LEGENDARY", 250, 1)])
  const one = (r: unknown) => toIssuePacks([r])![0]

  it("the counts must add up, with at most one comic left out, and only one way to do it", () => {
    expect(one(B181)).toMatchObject({ packs: 2000, left: null })
    expect(one(SUMMER).left).toMatchObject({ tier: "COMMON", supply: 154 })
    // Candy's own page for this pack: Uncommon 40 %, Rare 30 %, Epic 20 %, Legendary 10 %, no Common.
    expect(one(SUMMER).comics.map((c) => [c.tier, Math.round((100 * c.supply) / 1938)])).toEqual([["UNCOMMON", 40], ["RARE", 30], ["EPIC", 20], ["LEGENDARY", 10]])
    // Two comics of 100 could each be the one left out; 5,000 comics in 2,500 packs is not one a pack.
    expect(toIssuePacks([PENGUIN, TITANS])).toEqual([])
    for (const bad of [null, {}, [null], [{ ...B181, cards: [card("COMMON", 0, 1)] }], [{ ...B181, set_slug: null }]]) expect(toIssuePacks(bad)).toBeNull()
  })
  it("a missing price blanks the average, and blanks the typical figure only when it could change it", () => {
    expect(issuePackValue(one(B181))).toEqual({ typicalUsd: 10.59, averageUsd: null, unpriced: 1 })
    expect(issuePackValue(one(raw("X", 2000, [card("COMMON", 800, null), card("UNCOMMON", 600, 8), card("RARE", 300, 9), card("EPIC", 200, 20), card("LEGENDARY", 100, 90)])))).toEqual({ typicalUsd: null, averageUsd: null, unpriced: 1 })
    const s = issuePackValue(one(SUMMER))
    expect(s.averageUsd).toBeCloseTo((775 * 9.89 + 581 * 12.28 + 388 * 34.87 + 194 * 19.86) / 1938, 2)
    expect(s.typicalUsd).toBe(12.28)
    expect(issueShareWorthAtLeast(one(B181), 30)).toBe(10)
    expect(issueShareWorthAtLeast(one(B181), null)).toBeNull()
  })
  it("the set page shows the odds even with no figure, says which comic was left out, and prints no advice", () => {
    const { container } = render(<CandyIssuePack pack={one(SUMMER)} asks={1} lowestAskUsd={26.11} asksFailed={false} askVenue="OpenSea" askUrl="https://opensea.io/item/solana/x" />)
    const t = container.textContent!
    for (const s of ["$12.28", "Packs made1,938one comic each", "1 in 2.5 packs", "1 in 10 packs", "about 20% of packs hold a comic worth $26.11 or more", "the Core version (154 copies) is left out"]) expect(t).toContain(s)
    expect(t).toContain("$26.11 ↗1 confirmed on OpenSea")
    expect(container.querySelector('a[href="https://opensea.io/item/solana/x"]')).not.toBeNull()
    expect(t).not.toMatch(/confidence|good buy|undervalued/i)
    cleanup()
    const none = render(<CandyIssuePack pack={one(raw("Y", 3, [card("COMMON", 2, null), card("LEGENDARY", 1, null)]))} asks={null} lowestAskUsd={null} asksFailed />).container.textContent!
    expect(none).toContain("2 of 2 versions have no price")
    expect(none).toContain("asks couldn’t load")
    expect(none).toContain("1 in 1.5 packs")
    expect(none).not.toContain("$")
  })
  it("a comic's own page finds its odds by key; the one left out has none", () => {
    const packs = [one(SUMMER)]
    expect(issueCardPack(packs, "summer", "k:LEGENDARY:194")).toMatchObject({ slots: 1, packs: 1938, priceUsd: null })
    expect(issueCardPack(packs, "summer", "k:COMMON:154")).toBeNull()
    expect(issueCardPack(packs, "other", "k:LEGENDARY:194")).toBeNull()
    expect(issueCardPack(null, "summer", "k:LEGENDARY:194")).toBeNull()
  })
  it("a failed or empty read is null, never an empty list", async () => {
    const db = (res: unknown) => ({ rpc: async () => res })
    expect(await readIssuePacks(() => computeIssuePacks(db({ data: [SUMMER], error: null })))).toHaveLength(1)
    for (const res of [{ data: null, error: { message: "x" } }, { data: [], error: null }, { data: {}, error: null }]) expect(await readIssuePacks(() => computeIssuePacks(db(res)))).toBeNull()
  })

  it("one list: on sale first and cheapest first, then the richest; packs without a figure are counted", () => {
    const more = Array.from({ length: 6 }, (_, i) => one(raw(`M${i}`, 10, [card("COMMON", 10, i + 1)])))
    const list = dcPackRows([view(), waiting("w1")], [one(SUMMER), one(raw("NP", 3, [card("COMMON", 3, null)])), ...more], new Map([["A-SUMMER", { asks: 1, lowestAskUsd: 26.11 }], ["A-M1", { asks: 2, lowestAskUsd: 9, lowestAskUrl: "https://magiceden.io/item-details/m" }], ["A-M2", { asks: 0, lowestAskUsd: null }]]))
    expect(list.waiting).toBe(2)
    expect(list.rows.map((r) => r.name)).toEqual(["M1", "SUMMER", CRISIS2.name, "M5", "M4", "M3", "M2", "M0"])
    const { container } = render(<CandyDcPackValues list={list} />)
    expect(container.querySelectorAll("tbody tr")).toHaveLength(6)
    fireEvent.click(screen.getByRole("button", { name: "Show all 8" }))
    const cells = [...container.querySelectorAll("tbody tr")].map((r) => [r.querySelector("th")!.textContent, r.lastElementChild!.textContent])
    expect(cells).toHaveLength(8)
    expect(cells).toContainEqual(["M1", "$9.00"])
    expect([...container.querySelectorAll("tbody td a")].map((a) => a.getAttribute("href"))).toEqual(["https://magiceden.io/item-details/m"])
    expect(cells).toContainEqual(["M2", "none"])
    expect(cells).toContainEqual(["M0", "—"])
    expect(cells).toContainEqual(["Super Power Pack: Series 2 Crisis on Infinite Earths", "—"])
    expect(container.textContent).toContain("2 more packs have too few priced comics for a figure.")
    expect(container.textContent).not.toContain("$0.00")
    cleanup()
    expect(render(<CandyDcPackValues list={{ rows: [], waiting: 1 }} />).container.textContent).toBe("1 more pack has too few priced comics for a figure.")
    cleanup()
    expect(render(<CandyDcPackValues list={{ rows: [], waiting: 0 }} />).container.textContent).toBe("")
    cleanup()
    expect(render(<CandyDcPackValues list={list} asksFailed />).container.textContent).toContain("Asks couldn’t load right now.")
  })
})

describe("a wallet's sealed packs", () => {
  const evDb = (res: { data: unknown; error: unknown }) => { const b = { select: () => b, limit: async () => res }; return { from: () => b } }
  const pulls = async () => ({ [CRISIS2.setSlug]: view().pull, w: waiting("w").pull })
  const none = async () => null
  it("each read fails on its own; only a pack with a value has one", async () => {
    const ok = (await readCandyPackValues({ db: evDb({ data: [{ typical_pull_ev_usd: "6.45" }], error: null }), pulls, issues: none }))!
    expect(Object.keys(ok).sort()).toEqual([CRISIS2.setSlug, "2026-mlb-base-series-icons"].sort())
    expect(ok["2026-mlb-base-series-icons"]).toEqual({ typicalUsd: 6.45 })
    const down = async () => { throw new Error("down") }
    expect(Object.keys((await readCandyPackValues({ db: evDb({ data: null, error: { message: "x" } }), pulls, issues: none }))!)).toEqual([CRISIS2.setSlug])
    expect(await readCandyPackValues({ db: evDb({ data: null, error: { message: "x" } }), pulls: down, issues: none })).toBeNull()
  })
  it("a product with no figure stays blank, and the figure survives the API round trip", () => {
    const read = toWalletSealedPacks({ products: [{ name: "A", packs: 1, set_slug: "a" }, { name: "B", packs: 2, set_slug: null }] })!
    const out = withPackValues(read, { a: { typicalUsd: 14.2 } })
    expect(out.products.map((p) => p.typicalUsd)).toEqual([14.2, null])
    expect(toWalletSealedPacks(JSON.parse(JSON.stringify(out)))).toEqual(out)
    expect(withPackValues(read, null).products.every((p) => p.typicalUsd === null)).toBe(true)
  })
})
