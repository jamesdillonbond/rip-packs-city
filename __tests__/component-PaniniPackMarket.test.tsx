// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup, waitFor, fireEvent } from "@testing-library/react"

vi.mock("@/components/MomentMedia", () => ({
  default: (p: { thumbnailUrl?: string | null }) => <span data-testid="pack-art" data-src={p.thumbnailUrl ?? ""} />,
}))

import PaniniPackMarket, { PANINI_PACKS_INITIAL, capPackCards, packIdFromHash } from "@/components/packs/PaniniPackMarket"

const RECENT = new Date(Date.now() - 2 * 3_600_000).toISOString()

function product(over: Record<string, unknown> = {}) {
  return {
    id: "1038", packType: "hobby", label: "Hobby", name: "2026 Panini NFT Prizm World Cup Soccer Packs",
    labels: [{ label: "GUARANTEED", lines: ["2 Base Silver cards (each #/259)"] }],
    cardsPerPack: 4, costUsd: 144, costBasis: "floor", floorUsd: 144, avgSaleUsd: 112.38, recentSaleUsd: 142,
    topSaleUsd: 265, listedCount: 498, packsTotal: 50480, packsRemaining: 5785, rippedPct: 88.5,
    typicalEvUsd: 30, actualEvUsd: 150, netRipEdgeUsd: 6,
    legs: { silver: 4, baseParallel: 65, insert: 91, fotlExclusive: null },
    modelNote: "panini-pack-ev-0.4 · REMAINING-BASIS", updatedAt: RECENT, stale: false,
    // Re-pinned 2026-09-28: EV renders only for a product the model prices (explicit true).
    productName: "2026 Panini NFT Prizm World Cup Soccer", sport: "SOCCER", evModeled: true,
    ...over,
  }
}

function payload(over: Record<string, unknown> = {}) {
  return {
    products: [product()],
    details_error: false,
    history: [{ packType: "hobby", observedAt: RECENT, floorUsd: 144, recentSaleUsd: 142, avgSaleUsd: 112.38, packsRemaining: 5785 }],
    history_error: false,
    history_days: 30,
    stale_after_hours: 24,
    coverage: { total_editions: 5100, pct_trustworthy: 35, listing_gated_editions: null, listing_gated_families: null, families: null, edition_age_p50_h: 30, edition_age_p90_h: 47, pct_editions_stale_45d: 0 },
    coverage_error: false,
    ...over,
  }
}

function mockFetch(status: number, json: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => json })))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function mount(): Promise<HTMLElement> {
  const { container } = render(<PaniniPackMarket />)
  await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull())
  return container
}

describe("PaniniPackMarket", () => {
  it("renders the product with typical pull ahead of the mean, and the coverage disclosure", async () => {
    mockFetch(200, payload())
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Hobby pack · 4 cards")
    expect(text.indexOf("Typical pull")).toBeLessThan(text.indexOf("EV (mean)"))
    expect(text).toContain("$30.00")
    expect(text).toContain("+$6 vs cost")
    // The fixture's typical pull ($30) is under cost ($144): a positive mean edge never renders alone.
    expect(text).toContain("+$6 vs cost on the mean only · typical pull −$114")
    expect(c.querySelector('[data-testid="panini-coverage-note"]')).not.toBeNull()
    expect(text).toContain("5,100")
    // Fresh stats carry no stale warning.
    expect(text).not.toContain("may not be current")
  })

  it("a positive mean edge is never published without the typical pull beside it, and the note makes no 'not asks' claim", async () => {
    mockFetch(200, payload({ products: [product({ netRipEdgeUsd: 25, typicalEvUsd: 38, costUsd: 209 })] }))
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).not.toMatch(/\+\$25 vs cost(?! on the mean only)/)
    expect(text).toContain("typical pull −$171")
    expect(text).not.toContain("not asks")
  })

  it("a negative mean edge, or a typical pull at or above cost, keeps the plain edge line", async () => {
    mockFetch(200, payload({ products: [product({ netRipEdgeUsd: -10, typicalEvUsd: 7, costUsd: 27 })] }))
    let c = await mount()
    expect(c.textContent ?? "").toContain("−$10 vs cost")
    expect(c.textContent ?? "").not.toContain("on the mean only")
    cleanup()
    mockFetch(200, payload({ products: [product({ netRipEdgeUsd: 6, typicalEvUsd: 150, costUsd: 144 })] }))
    c = await mount()
    expect(c.textContent ?? "").toContain("+$6 vs cost")
    expect(c.textContent ?? "").not.toContain("on the mean only")
  })

  // 2026-11-25: net_rip_edge_usd is whole dollars (the view rounds ev − cost). New Yolk City Green (EV $14.12
  // on a $14 floor) read "$0.00 vs cost" — a rounded 0 stated as an exact break-even, at a precision it lacks.
  it("a whole-dollar edge prints without cents, and a rounded zero says 'about even', never '$0.00 vs cost'", async () => {
    mockFetch(200, payload({ products: [product({ netRipEdgeUsd: 0, actualEvUsd: 14.12, typicalEvUsd: 14, costUsd: 14 })] }))
    let c = await mount()
    let text = c.textContent ?? ""
    expect(text).not.toContain("$0.00 vs cost")
    expect(text).toContain("about even with cost (within $0.50)")
    cleanup()
    mockFetch(200, payload({ products: [product({ netRipEdgeUsd: 3, typicalEvUsd: 150, costUsd: 144 })] }))
    c = await mount()
    text = c.textContent ?? ""
    expect(text).toContain("+$3 vs cost")
    expect(text).not.toContain("+$3.00 vs cost")
  })

  // 2026-12-06: a tier-model EV prices cards nobody has listed yet, and the card says so. Only then.
  it("a tier-model EV says it includes an estimate for unlisted cards, and no other model's EV does", async () => {
    mockFetch(200, payload({ products: [product({ modelNote: "panini-pack-ev-tier-1.0 · Panini's published rarity mix · includes an estimate for cards nobody has listed yet (priced from …) · backtested 2026-12-06" })] }))
    let c = await mount()
    expect(c.textContent ?? "").toContain("includes an estimate for rarer cards nobody has listed yet")
    cleanup()
    mockFetch(200, payload())
    c = await mount()
    expect(c.textContent ?? "").not.toContain("nobody has listed yet")
    cleanup()
    // Not modeled: the note is never shown, whatever the model note says.
    mockFetch(200, payload({ products: [product({ evModeled: false, modelNote: "includes an estimate for cards nobody has listed yet" })] }))
    c = await mount()
    expect(c.textContent ?? "").not.toContain("nobody has listed yet")
  })

  // 2026-11-22 (P0.2): a floor EV reads "at least", and a negative edge on it is never printed as the pack's edge.
  it("a floor EV renders 'at least $X', says why, and never prints a negative edge as the pack's edge", async () => {
    mockFetch(200, payload({ products: [product({ evFloor: true, actualEvUsd: 6.75, netRipEdgeUsd: -2, typicalEvUsd: 5, costUsd: 9 })] }))
    let c = await mount()
    let text = c.textContent ?? ""
    expect(text).toContain("EV (mean, at least)")
    expect(text).toContain("at least $6.75")
    expect(text).not.toMatch(/−\$2(\.00)? vs cost/)
    expect(text).toContain("can't say if the mean beats cost")
    expect(text).toContain("EV is a floor")
    cleanup()
    mockFetch(200, payload({ products: [product({ evFloor: true, actualEvUsd: 57.22, netRipEdgeUsd: 14, typicalEvUsd: 17, costUsd: 43 })] }))
    c = await mount()
    text = c.textContent ?? ""
    expect(text).toContain("at least +$14 vs cost")
    cleanup()
    // The control: no floor flag, no floor wording.
    mockFetch(200, payload())
    c = await mount()
    text = c.textContent ?? ""
    expect(text).not.toContain("at least")
    expect(text).not.toContain("EV is a floor")
  })

  it("shows the simulated share of packs that beat the price beside the mean, and nothing when there is no sim", async () => {
    mockFetch(200, payload({ products: [product({ sim: { medianPullUsd: 18, pBeatCost: 0.1237, costUsd: 135, computedAt: RECENT } })] }))
    let c = await mount()
    expect(c.textContent ?? "").toContain("Packs that beat the price")
    expect(c.textContent ?? "").toContain("12%")
    expect(c.textContent ?? "").toContain("median pack $18.00 vs $135")
    cleanup()
    mockFetch(200, payload({ products: [product({ sim: null })] }))
    c = await mount()
    expect(c.textContent ?? "").not.toContain("Packs that beat the price")
  })

  it("a FOTL pack withheld for under-indexed exclusive supply says why, never that its cards are unpriced", async () => {
    mockFetch(200, payload({ products: [product({
      id: "1039", packType: "fotl", label: "FOTL", evModeled: false, actualEvUsd: null, typicalEvUsd: null, netRipEdgeUsd: null,
      modelNote: "not modeled · only 740 of the 1416 FOTL-exclusive cards still in these packs are indexed — Panini shows a card only once it has been listed for sale, so the exclusive slot would be priced from an unrepresentative part of its supply; EV is withheld, not zero",
    })] }))
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Not modeled")
    expect(text).toContain("only part of its exclusive-card supply is indexed")
    expect(text).not.toContain("doesn't price this product's cards")
    expect(text).not.toContain("vs cost")
  })

  it("an un-typed secondary-market pack heads with its own name, never 'Pack pack', and says EV is not modeled", async () => {
    // 2026-10-03: the secondary pack grid brought in ~40 packs of ~15 products; one product can carry
    // a dozen distinct packs, so the pack's own published name is what tells them apart.
    mockFetch(200, payload({ products: [product({
      id: "1", packType: "pack", label: "Pack", name: "2020-21 Panini NFT Blockchain Prizm NBA Red Mosaic Packs",
      productName: "2021 Panini Blockchain NBA Packs Entertainment", sport: "BASKETBALL", evModeled: false, cardsPerPack: 3,
      labels: [{ label: "GUARANTEED", lines: ["3 Red Mosaic Parallel NFTs"] }],
    })] }))
    const c = await mount()
    const h = c.querySelector('[data-testid="panini-pack-1"] h2')?.textContent ?? ""
    expect(h).toBe("2020-21 Panini NFT Blockchain Prizm NBA Red Mosaic Packs · 3 cards")
    const text = c.querySelector('[data-testid="panini-pack-1"]')?.textContent ?? ""
    expect(text).not.toMatch(/Pack pack/i)
    expect(text).not.toContain("Hobby")
    expect(text).toContain("2021 Panini Blockchain NBA Packs Entertainment")
    expect(text).toContain("Not modeled")
    expect(text).toContain("3 Red Mosaic Parallel NFTs")
  })

  it("the price trail names a secondary pack by its own name, even on a history row stamped 'hobby' before 10-03", async () => {
    mockFetch(200, payload({
      products: [product({ id: "1", packType: "pack", label: "Pack", name: "2020-21 Panini NFT Blockchain Prizm NBA Red Mosaic Packs", productName: "2021 Panini Blockchain NBA Packs Entertainment", evModeled: false })],
      history: [{ packId: "1", packType: "hobby", observedAt: RECENT, floorUsd: 19900, recentSaleUsd: 15500, avgSaleUsd: 4179, packsRemaining: 32 }],
    }))
    const c = await mount()
    const rows = [...c.querySelectorAll("tr")].map((r) => r.textContent ?? "")
    const trail = rows.find((r) => r.includes("$19,900"))
    expect(trail).toContain("Red Mosaic Packs")
    expect(trail).not.toContain("Hobby")
  })

  it("a sport filter narrows ~350 secondary packs to one sport, and 'All' restores them", async () => {
    mockFetch(200, payload({ products: [
      product(),
      product({ id: "1", packType: "pack", label: "Pack", name: "NBA Red Mosaic Packs", sport: "BASKETBALL", evModeled: false }),
      product({ id: "2", packType: "pack", label: "Pack", name: "NFL Gold Packs", sport: "FOOTBALL", evModeled: false }),
      product({ id: "3", packType: "pack", label: "Pack", name: "NFL Silver Packs", sport: "FOOTBALL", evModeled: false }),
    ] }))
    const c = await mount()
    const ids = () => [...c.querySelectorAll('[data-testid^="panini-pack-"]')].map((e) => e.getAttribute("data-testid"))
    expect(ids()).toHaveLength(4)
    const chips = [...c.querySelectorAll('[role="group"] button')]
    expect(chips.map((b) => b.textContent)).toEqual(["All · 4", "Football · 2", "Basketball · 1", "Soccer · 1"])
    fireEvent.click(chips[1])
    expect(ids()).toEqual(["panini-pack-2", "panini-pack-3"])
    expect(c.textContent).toContain("Showing 2 of 4 packs.")
    expect(chips[1].getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(chips[0])
    expect(ids()).toHaveLength(4)
  })

  it("no filter row when every pack is one sport (nothing to choose)", async () => {
    mockFetch(200, payload())
    const c = await mount()
    expect(c.querySelector('[role="group"]')).toBeNull()
  })

  it("renders pack art only when the product carries an image URL", async () => {
    mockFetch(200, payload({ products: [product({ imageUrl: "https://assets.paniniamerica.net/catalog/product/pack/pack_enh_bc_1038.png" }), product({ id: "1039", packType: "fotl", label: "FOTL", imageUrl: null })] }))
    const c = await mount()
    const art = c.querySelectorAll('[data-testid="pack-art"]')
    expect(art).toHaveLength(1)
    expect(art[0].getAttribute("data-src")).toBe("https://assets.paniniamerica.net/catalog/product/pack/pack_enh_bc_1038.png")
  })

  it("a stale product says its prices may not be current", async () => {
    mockFetch(200, payload({ products: [product({ stale: true, updatedAt: "2026-09-20T12:00:00Z" })] }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("may not be current")
    expect(text).toContain("more than 24 h ago")
  })

  // 2026-12-04: the board-level notice. One pack waiting its turn and the runner not running are
  // different facts; this is the second one.
  it("a runner that is behind says so once for the board, with the time of its last read", async () => {
    mockFetch(200, payload({ refresh_behind: true, refresh_behind_after_hours: 24, newest_updated_at: "2026-09-20T12:00:00Z" }))
    const c = await mount()
    const notice = c.querySelector('[data-testid="panini-packs-refresh-behind"]')
    expect(notice).not.toBeNull()
    expect(notice!.textContent).toContain("more than 24 h ago")
    expect(notice!.textContent).toContain("at least that old")
    // the fixture's pack is not individually overdue, so its own banner stays off
    expect(c.textContent).not.toContain("may not be current")
  })

  it("no board-level notice when the runner is on time, or when a cached payload has no such field", async () => {
    mockFetch(200, payload({ refresh_behind: false }))
    expect((await mount()).querySelector('[data-testid="panini-packs-refresh-behind"]')).toBeNull()
    mockFetch(200, payload())
    expect((await mount()).querySelector('[data-testid="panini-packs-refresh-behind"]')).toBeNull()
  })

  it("an average-sale cost is labelled as such, never as a floor", async () => {
    mockFetch(200, payload({ products: [product({ costBasis: "avg_sale", floorUsd: null, costUsd: 112.38 })] }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("Cost (avg sale — no floor)")
    expect(text).not.toMatch(/Floor\$/)
  })

  it("a failed read renders 'couldn't load', never an empty board", async () => {
    mockFetch(503, { error: "Pack market is unavailable right now." })
    const c = await mount()
    const text = c.textContent ?? ""
    expect(c.querySelector('[role="alert"]')).not.toBeNull()
    expect(text).toContain("Couldn't load packs")
    expect(text).not.toContain("No Panini pack products are tracked")
  })

  it("a failed history read is not 'no price changes'", async () => {
    mockFetch(200, payload({ history: null, history_error: true }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("Couldn't load the price trail")
    expect(text).not.toContain("No pack price changes")
  })

  it("an empty history is stated as empty (the control)", async () => {
    mockFetch(200, payload({ history: [] }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("No pack price changes were recorded in the last 30 days")
  })

  it("a failed coverage read keeps the disclosure and drops only the figures", async () => {
    mockFetch(200, payload({ coverage: null, coverage_error: true }))
    const c = await mount()
    expect(c.querySelector('[data-testid="panini-coverage-note"]')).not.toBeNull()
    expect(c.textContent).toContain("Coverage figures couldn")
  })
})

// Multi-product (2026-09-28): a pack whose product the model does not price must show its market
// stats and say "Not modeled" — never an EV number (a leaked WC figure) and never a bare "—" tile
// that reads as "worth nothing". The fixture deliberately carries EV figures, as a regressed payload
// would, to prove the component itself refuses to render them.
describe("PaniniPackMarket — unmodeled products", () => {
  const wnba = product({
    id: "PZM-WNBA-FOTL", packType: "fotl", label: "FOTL", name: "2026 Panini NFT Prizm WNBA FOTL Packs",
    productName: "2026 Panini NFT Prizm WNBA", sport: "BASKETBALL", evModeled: false,
    typicalEvUsd: 777, actualEvUsd: 888, netRipEdgeUsd: 99, costUsd: 199, floorUsd: 199,
    legs: { silver: 4, baseParallel: 65, insert: 91, fotlExclusive: 114 }, modelNote: "not modeled · x",
  })

  it("renders cost and supply, says Not modeled, and shows no EV figure or EV legs", async () => {
    mockFetch(200, payload({ products: [product(), wnba] }))
    const c = await mount()
    const card = c.querySelector('[data-testid="panini-pack-PZM-WNBA-FOTL"]')!
    expect(card.getAttribute("data-ev-modeled")).toBe("false")
    const t = card.textContent ?? ""
    expect(t).toContain("Not modeled")
    expect(t).toContain("$199")
    for (const leaked of ["$777", "$888", "+$99", "EV legs", "Typical pull"]) expect(t).not.toContain(leaked)
    const wc = c.querySelector('[data-testid="panini-pack-1038"]')!
    expect(wc.getAttribute("data-ev-modeled")).toBe("true")
    expect(wc.textContent).toContain("Typical pull")
  })

  it("a pack priced from its guaranteed contents shows EV but no Hobby/FOTL legs (no '—' legs that read as worthless)", async () => {
    const g = product({
      id: "6", packType: "pack", label: "Pack", name: "Silver Pack", productName: "2021 Panini Blockchain NBA Packs Entertainment", sport: "BASKETBALL",
      typicalEvUsd: 4, actualEvUsd: 18.12, netRipEdgeUsd: -67, costUsd: 85, floorUsd: 85,
      legs: { silver: null, baseParallel: null, insert: null, fotlExclusive: null },
      modelNote: "modeled from Panini's guaranteed contents · each slot valued at … · 1664 sales", evModeled: true,
    })
    mockFetch(200, payload({ products: [g] }))
    const c = await mount()
    const t = c.querySelector('[data-testid="panini-pack-6"]')!.textContent ?? ""
    expect(t).toContain("Typical pull")
    expect(t).toContain("$18.12")
    expect(t).not.toContain("EV legs")
    expect(t).toContain("· modeled from Panini's guaranteed contents")
  })

  it("the not-modeled reason comes from the board's note — never 'doesn't price this product' for a priced product", async () => {
    const choice = product({ id: "77", packType: "pack", name: "Kaboom Pack", evModeled: false, modelNote: "not modeled · this pack's guaranteed contents include a choice, a range or a mixed pool, which is not a fixed slot; EV is withheld, not zero" })
    const thin = product({ id: "78", packType: "pack", name: "Gold Pack", evModeled: false, modelNote: "not modeled · not enough recorded sales (or catalogued editions) for every guaranteed slot of this pack; EV is withheld, not zero" })
    mockFetch(200, payload({ products: [choice, thin] }))
    const c = await mount()
    const a = c.querySelector('[data-testid="panini-pack-77"]')!.textContent ?? ""
    const b = c.querySelector('[data-testid="panini-pack-78"]')!.textContent ?? ""
    expect(a).toContain("its contents aren't fixed slots")
    expect(b).toContain("not enough card sales for every slot yet")
    for (const t of [a, b]) expect(t).not.toContain("doesn't price this product")
  })

  it("names a MODELED pack too: a trail row never reads just \"Pack\" or \"Hobby\" (2026-12-28)", async () => {
    mockFetch(200, payload({
      products: [
        product({ id: "7", packType: "pack", label: "Pack", name: "Prizm NBA Base Packs Wave 3", productName: "NBA Packs Entertainment", evModeled: true }),
        product({ id: "8", packType: "hobby", label: "Hobby", productName: "2026 Panini NFT Prizm WNBA", evModeled: true }),
      ],
      history: ["7", "8"].map((packId) => ({ packId, packType: "hobby", observedAt: RECENT, floorUsd: 25, recentSaleUsd: 27, avgSaleUsd: 23, packsRemaining: 1142 })),
    }))
    const c = await mount()
    const cells = [...c.querySelectorAll("tbody tr")].filter((r) => (r.textContent ?? "").includes("PT")).map((r) => r.children[1]?.textContent)
    expect(cells).toEqual(["Prizm NBA Base Packs Wave 3", "2026 Panini NFT Prizm WNBA · Hobby"])
  })

  it("names the product in the price trail when two products' packs share a type", async () => {
    mockFetch(200, payload({
      products: [product({ id: "1039", packType: "fotl", label: "FOTL" }), wnba],
      history: [
        { packId: "PZM-WNBA-FOTL", packType: "fotl", observedAt: RECENT, floorUsd: 199, recentSaleUsd: 190, avgSaleUsd: 180, packsRemaining: 100 },
        { packId: "1039", packType: "fotl", observedAt: RECENT, floorUsd: 245, recentSaleUsd: 261, avgSaleUsd: 300, packsRemaining: 1480 },
      ],
    }))
    const c = await mount()
    const rows = [...c.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "").filter((t) => t.includes("PT"))
    expect(rows.some((r) => r.includes("2026 Panini NFT Prizm WNBA · FOTL"))).toBe(true)
    expect(rows.some((r) => r.includes("FOTL") && !r.includes("WNBA"))).toBe(true)
  })
})

// 2026-12-23 — the tab rendered every pack card: 394 on a 273,152 px phone page, the price trail under
// all of it (Trevor, 11-28: a long list may not bury what is under it).
describe("PaniniPackMarket — the card list is capped", () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => product({ id: String(100 + i), packType: "pack", label: "Pack", name: `Pack ${i}`, evModeled: false }))
  const cardIds = (c: HTMLElement) => [...c.querySelectorAll('section[data-testid^="panini-pack-"]')].map((e) => e.getAttribute("data-testid"))

  afterEach(() => {
    window.location.hash = ""
  })

  it("shows the first 8 of 12 cards with a Show all button that names the count, and the price trail still renders", async () => {
    mockFetch(200, payload({ products: many(12) }))
    const c = await mount()
    expect(PANINI_PACKS_INITIAL).toBe(8)
    expect(cardIds(c)).toHaveLength(8)
    expect(cardIds(c)[0]).toBe("panini-pack-100")
    const btn = c.querySelector('[data-testid="panini-packs-show-all"]')!
    expect(btn.textContent).toContain("Show all 12 packs")
    expect(btn.getAttribute("aria-expanded")).toBe("false")
    expect(c.textContent).toContain("Price trail")
    fireEvent.click(btn)
    expect(cardIds(c)).toHaveLength(12)
    expect(btn.textContent).toContain("Show fewer")
    fireEvent.click(btn)
    expect(cardIds(c)).toHaveLength(8)
  })

  it("no button when the list fits (the control)", async () => {
    mockFetch(200, payload({ products: many(8) }))
    const c = await mount()
    expect(cardIds(c)).toHaveLength(8)
    expect(c.querySelector('[data-testid="panini-packs-show-all"]')).toBeNull()
  })

  it("a link to a card past the cap opens the list, so the card it names is on the page", async () => {
    window.location.hash = "#panini-pack-111"
    mockFetch(200, payload({ products: many(12) }))
    const c = await mount()
    await waitFor(() => expect(c.querySelector('[data-testid="panini-pack-111"]')).not.toBeNull())
    expect(cardIds(c)).toHaveLength(12)
    // Show fewer lets go of the fragment's card too, instead of leaving the list stuck open.
    fireEvent.click(c.querySelector('[data-testid="panini-packs-show-all"]')!)
    expect(cardIds(c)).toHaveLength(8)
  })

  it("a link to a card inside the cap, or to anything else, leaves the cap alone", async () => {
    window.location.hash = "#panini-pack-103"
    mockFetch(200, payload({ products: many(12) }))
    const c = await mount()
    expect(cardIds(c)).toHaveLength(8)
  })

  it("changing the sport filter starts a new capped list with its own count", async () => {
    const products = [...many(12), ...Array.from({ length: 10 }, (_, i) => product({ id: String(500 + i), packType: "pack", label: "Pack", name: `NFL ${i}`, sport: "FOOTBALL", evModeled: false }))]
    mockFetch(200, payload({ products }))
    const c = await mount()
    fireEvent.click(c.querySelector('[data-testid="panini-packs-show-all"]')!)
    expect(cardIds(c)).toHaveLength(22)
    const football = [...c.querySelectorAll('[role="group"] button')].find((b) => (b.textContent ?? "").startsWith("Football"))!
    fireEvent.click(football)
    expect(cardIds(c)).toHaveLength(8)
    expect(c.querySelector('[data-testid="panini-packs-show-all"]')!.textContent).toContain("Show all 10 packs")
  })
})

describe("one Panini product on the Packs tab (?product=, 2026-12-24)", () => {
  it("keeps only that product's packs; a product with none says so instead of showing the rest", async () => {
    const { buildCatalogue } = await import("@/lib/panini/catalogue")
    const { resetCatalogueCache } = await import("@/lib/panini/catalogue-client")
    const row = (slug: string, id: number) => ({ name: slug, slug, editions: 1, sets: 1, fmv_total_usd: 1, listed_editions: 0, sales_30d: 0, product_set_ids: [id] })
    const cat = buildCatalogue([row("prizm-world-cup", 2332), row("no-packs-here", 77)], null)
    const packs = payload({ products: [product({ id: "a", productSetId: 2332 }), product({ id: "b", productSetId: 9 }), product({ id: "c", productSetId: null })] })
    vi.stubGlobal("fetch", vi.fn(async (u: string) => ({ ok: true, status: 200, json: async () => (String(u).includes("panini-catalogue") ? cat : packs) })))
    for (const [slug, ids] of [["prizm-world-cup", ["panini-pack-a"]], ["no-packs-here", []]] as const) {
      resetCatalogueCache()
      window.history.replaceState(null, "", `/panini-blockchain/packs?product=${slug}`)
      const c = await mount()
      await waitFor(() => expect([...c.querySelectorAll('[id^="panini-pack-"]')].map((e) => e.id)).toEqual(ids))
      expect(c.querySelector('[data-testid="panini-packs-filtered"]')!.textContent).toContain(`Showing ${ids.length} of 3`)
      if (ids.length === 0) expect(c.textContent).toContain("RPC tracks no pack of this product.")
      cleanup()
    }
    window.history.replaceState(null, "", "/")
  })
})

describe("capPackCards / packIdFromHash", () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}` }))
  it("holds back everything past the cap and counts it", () => {
    expect(capPackCards(rows, { open: false, hashId: null, initial: 2 })).toEqual({ cards: [{ id: "p0" }, { id: "p1" }], hidden: 3 })
  })
  it("an id the list does not hold changes nothing", () => {
    expect(capPackCards(rows, { open: false, hashId: "nope", initial: 2 }).hidden).toBe(3)
  })
  it("reads only a pack-card fragment", () => {
    expect(packIdFromHash("#panini-pack-PZM-WNBA-FOTL")).toBe("PZM-WNBA-FOTL")
    expect(packIdFromHash("#offers")).toBeNull()
    expect(packIdFromHash("")).toBeNull()
  })
})

