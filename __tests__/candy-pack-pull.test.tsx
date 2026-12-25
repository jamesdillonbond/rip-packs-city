// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

// 2026-12-24 — the pull value of the Candy packs whose contents Candy published. Pinned: the model is a count that must
// add up (packs × 10 = the regular cards minted) or gives no number; it waits until the everyday cards have prices; an
// unpriced card counts $0 and is said; typical and average are both there; a failed read is never "no pull value".

vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import CandyPackPull from "@/components/candy/CandyPackPull"
import { CANDY_PACK_SPECS, candyPackPull, insertLabel, perPackLabel, shareWorthAtLeast, type CandyPackCard, type CandyPackPullView } from "@/lib/candy/pack-pull-model"
import { computeCandyPackPulls, readCandyPackPulls, toPackCards } from "@/lib/candy/pack-pull-server"

afterEach(cleanup)

const POST = CANDY_PACK_SPECS.find((s) => s.setSlug === "2026-mlb-postseason-icons")!
const ASG = CANDY_PACK_SPECS.find((s) => s.setSlug === "2026-mlb-all-star-game-icons")!
const many = (n: number, c: CandyPackCard) => Array.from({ length: n }, () => ({ ...c }))
const card = (setId: string, tier: string | null, supply: number, price: number | null, badges: string[] = []): CandyPackCard => ({ setId, tier, supply, price, badges })

/** The Postseason pool exactly as minted (chain, 12-24), with chosen prices. */
function postseason(p: { core?: number | null; unc?: number | null; rare?: number | null; epic?: number | null; leg?: number | null; award?: number | null } = {}): CandyPackCard[] {
  const v = { core: 1, unc: 2, rare: 6, epic: 30, leg: 500, award: 50, ...p }
  const [own, awards] = POST.setIds
  return [
    ...many(30, card(own, "COMMON", 180, v.core)), ...many(30, card(own, "UNCOMMON", 90, v.unc)), ...many(30, card(own, "RARE", 45, v.rare)),
    ...many(30, card(own, "EPIC", 20, v.epic)), ...many(8, card(own, "LEGENDARY", 1, v.leg)),
    ...many(6, card(awards, null, 25, v.award, ["Insert (2026 MLB Award Winners)"])),
  ]
}
/** The All-Star pool as minted: 24,140 regular cards, 555 inserts. */
const allStar = (core: number | null = 1): CandyPackCard[] => [
  ...many(60, card(ASG.setIds[0], "COMMON", 225, core)), ...many(60, card(ASG.setIds[0], "UNCOMMON", 125, 1)), ...many(60, card(ASG.setIds[0], "RARE", 50, 5)),
  ...many(9, card(ASG.setIds[0], "EPIC", 10, 60)), ...many(5, card(ASG.setIds[0], "EPIC", 10, null)),
  ...many(30, card(ASG.setIds[0], "LEGENDARY", 15, 25, ["Insert (Rainbow - Blue)", "Rainbow (Blue)"])), ...many(7, card(ASG.setIds[0], null, 15, 50, ["Insert (Home Run Derby)"])),
]

describe("the pool adds up, or there is no number", () => {
  it("both packs: packs × slots is exactly the regular cards minted, and the odds Candy published fall out of it", () => {
    const p = candyPackPull(POST, postseason())
    if (p.status !== "ok") throw new Error(p.status)
    const per = Object.fromEntries(p.groups.map((g) => [g.label, perPackLabel(g.perPack)]))
    expect(per).toEqual({ Core: "5.4 a pack", Uncommon: "2.7 a pack", Rare: "1.3 a pack", Epic: "1 in 1.7 packs", "Award Winner insert": "1 in 6.7 packs", Legendary: "1 in 126 packs" })
    const a = candyPackPull(ASG, allStar())
    if (a.status !== "ok") throw new Error(a.status)
    const perA = Object.fromEntries(a.groups.map((g) => [g.label, perPackLabel(g.perPack)]))
    expect(perA).toMatchObject({ Epic: "1 in 17 packs", "Rainbow insert": "1 in 5.4 packs", "Home Run Derby insert": "1 in 23 packs" })
  })
  it("one uncatalogued card, or a wrong mint count, gives a mismatch and no value", () => {
    expect(candyPackPull(POST, postseason().slice(1))).toEqual({ status: "mismatch", regular: 9870, expected: 10050 })
    expect(candyPackPull(POST, postseason().map((c, i) => (i === 0 ? { ...c, supply: null } : c))).status).toBe("mismatch")
  })
})

describe("the value", () => {
  it("average = supply × price ÷ packs, by hand", () => {
    const p = candyPackPull(POST, postseason())
    if (p.status !== "ok") throw new Error(p.status)
    const byHand = (5400 * 1 + 2700 * 2 + 1350 * 6 + 600 * 30 + 8 * 500 + 150 * 50) / 1005
    expect(p.averageUsd).toBeCloseTo(byHand, 2)
    expect(p.groups.reduce((s, g) => s + g.value, 0)).toBeCloseTo(byHand, 6)
    // The simulated packs agree with the count, and the chase pulls the average above the typical pack.
    const mean = p.quantiles.slice(1, 100).reduce((s, q) => s + q, 0) / 99
    expect(Math.abs(mean - byHand)).toBeLessThan(6)
    expect(p.typicalUsd).toBeLessThan(p.averageUsd)
  })
  it("every pack holds the cards Candy guarantees: the cheapest pack is never below them", () => {
    const p = candyPackPull(POST, postseason())
    if (p.status !== "ok") throw new Error(p.status)
    // 5 Core + 2 Uncommon + 1 Rare + at best two more Core.
    expect(p.quantiles[0]).toBeGreaterThanOrEqual(5 * 1 + 2 * 2 + 6 + 2 * 1)
  })
  it("the same prices always give the same answer", () => {
    expect(candyPackPull(ASG, allStar())).toEqual(candyPackPull(ASG, allStar()))
  })
  it("an unpriced chase card counts $0 and is counted; the everyday cards must be priced first", () => {
    const a = candyPackPull(ASG, allStar())
    expect(a).toMatchObject({ status: "ok", unpricedCards: 5, unpricedCopies: 50 })
    expect(candyPackPull(POST, postseason({ core: null }))).toMatchObject({ status: "waiting", priced: 60, needed: 90 })
    expect(candyPackPull(POST, postseason({ core: null, unc: null, rare: null, epic: null, leg: null, award: null }))).toMatchObject({ status: "waiting", priced: 0, needed: 90 })
    // Epic, Legendary and inserts may lag without holding the pack back.
    expect(candyPackPull(POST, postseason({ epic: null, leg: null, award: null })).status).toBe("ok")
  })
  it("the share of packs worth a price reads off the simulated packs", () => {
    const q = Array.from({ length: 101 }, (_, i) => i)
    expect([shareWorthAtLeast(q, 30), shareWorthAtLeast(q, 1000), shareWorthAtLeast(q, null), shareWorthAtLeast(q, 0)]).toEqual([70, 0, null, null])
  })
  it("names an insert from its badge", () => {
    expect(insertLabel(["Insert (Rainbow - Yellow)", "Rainbow (Yellow)"])).toBe("Rainbow insert")
    expect(insertLabel(["Insert (2026 MLB Award Winners)"])).toBe("Award Winner insert")
    expect(insertLabel(["Rainbow (Blue)"])).toBeNull()
  })
})

const raw = (cards: CandyPackCard[]) => cards.map((c) => ({ set_id: c.setId, tier: c.tier, badges: c.badges, supply: c.supply, price_usd: c.price === null ? null : String(c.price) }))
const asksDb = (res: { data: unknown; error: unknown }, rpc: { data: unknown; error: unknown } = { data: null, error: null }) => {
  const b = { select: () => b, in: () => b, limit: async () => res }
  return { from: () => b, rpc: async () => rpc }
}

describe("the server read", () => {
  it("one read feeds both packs; a failed or shapeless read throws, so it is never cached as an answer", async () => {
    const out = await computeCandyPackPulls(asksDb({ data: [], error: null }, { data: raw([...postseason({ core: null }), ...allStar()]), error: null }))
    expect(out[POST.setSlug].status).toBe("waiting")
    expect(out[ASG.setSlug].status).toBe("ok")
    await expect(computeCandyPackPulls(asksDb({ data: [], error: null }, { data: null, error: { message: "boom" } }))).rejects.toThrow("boom")
    await expect(computeCandyPackPulls(asksDb({ data: [], error: null }, { data: [], error: null }))).rejects.toThrow()
    expect(toPackCards({})).toBeNull()
    expect(toPackCards([{ set_id: "x", tier: null, badges: null, supply: "5", price_usd: "0" }])).toEqual([{ setId: "x", tier: null, badges: [], supply: 5, price: null }])
  })
  it("asks fail on their own; a set with no modelled pack reads nothing", async () => {
    const pulls = async () => ({ [ASG.setSlug]: candyPackPull(ASG, allStar()), [POST.setSlug]: candyPackPull(POST, postseason({ core: null })) })
    const ok = await readCandyPackPulls({ setSlug: ASG.setSlug, db: asksDb({ data: [{ pack_collection: ASG.address, asks: "12", lowest_ask_usd: "23.18" }], error: null }), pulls })
    expect(ok.packs![0]).toMatchObject({ asks: 12, lowestAskUsd: 23.18, asksFailed: false })
    const bad = await readCandyPackPulls({ db: asksDb({ data: null, error: { message: "x" } }), pulls })
    expect(bad.packs!.map((p) => [p.asks, p.asksFailed])).toEqual([[null, true], [null, true]])
    expect(await readCandyPackPulls({ setSlug: "2021-all-star-icons", db: asksDb({ data: [], error: null }), pulls: async () => { throw new Error("must not run") } })).toEqual({ ok: true, packs: [] })
    expect((await readCandyPackPulls({ db: asksDb({ data: [], error: null }), pulls: async () => { throw new Error("down") } })).ok).toBe(false)
  })
})

const view = (over: Partial<CandyPackPullView> = {}): CandyPackPullView => ({
  line: "mlb", setSlug: ASG.setSlug, name: ASG.name, address: ASG.address, packs: ASG.packs, priceUsd: ASG.priceUsd, slots: ASG.slots, sourceUrl: ASG.sourceUrl,
  pull: candyPackPull(ASG, allStar()), asks: 12, lowestAskUsd: 23.18, asksFailed: false, ...over,
})

describe("the panel", () => {
  it("shows typical beside average, the ask, the odds and what is unpriced; no FMV tier, no advice", () => {
    const { container } = render(<CandyPackPull pack={view()} />)
    const t = container.textContent!
    for (const s of ["Typical pack", "Average pack", "$23.18", "12 confirmed", "Candy’s price", "$40.00", "1 in 17 packs", "5 cards have no price yet and count as $0"]) expect(t).toContain(s)
    expect(screen.getByTestId("candy-pack-pull-share").textContent).toMatch(/about \d+% of packs/)
    expect(t).not.toMatch(/confidence|good buy|worth buying|undervalued|MEDIUM|LOW\b/i)
  })
  it("three ask states, and no share without an ask", () => {
    const text = (o: Partial<CandyPackPullView>) => { const { container } = render(<CandyPackPull pack={view({ lowestAskUsd: null, ...o })} />); const t = container.textContent!; cleanup(); return t }
    expect(text({ asks: 0 })).toContain("none confirmed")
    expect(text({ asks: null })).toContain("asks not checked yet")
    expect(text({ asks: null, asksFailed: true })).toContain("asks couldn’t load")
    expect(text({ asks: 0 })).not.toContain("% of packs")
  })
  it("waiting says what it waits for and prints no value; a mismatch prints nothing", () => {
    render(<CandyPackPull pack={view({ priceUsd: 20, pull: candyPackPull(POST, postseason({ core: null, unc: null, rare: null })) })} />)
    expect(screen.getByTestId("candy-pack-pull-waiting").textContent).toContain("0 of the 90 regular cards")
    expect(screen.queryByText("Average pack")).toBeNull()
    cleanup()
    const { container } = render(<CandyPackPull pack={view({ pull: { status: "mismatch", regular: 1, expected: 2 } })} />)
    expect(container.textContent).toBe("")
  })
})
