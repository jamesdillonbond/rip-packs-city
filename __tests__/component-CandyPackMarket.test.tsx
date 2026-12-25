// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import type React from "react"
import { render, cleanup, waitFor } from "@testing-library/react"

vi.mock("@/components/MomentMedia", () => ({ default: () => null }))

import CandyPackMarket from "@/components/packs/CandyPackMarket"
import { GOLD_PACK_AUCTIONS } from "@/lib/candy/gold-pack-auctions"

function payload(over: Record<string, unknown> = {}) {
  return {
    product: { name: "2026 MLB Base Series ICONs", imageUrl: null, retailUsd: 10, declaredSupply: 2500 },
    supply: { indexed: 2501, duplicateSerials: 1, treasuryHeld: 2336, collectorHeld: 165, collectorWallets: 63, burnt: 0, refreshedAt: "2026-09-26T01:00:00Z" },
    market: {
      confirmedFloorUsd: 36.44, confirmedFloorSol: 0.3, confirmedAsks: 13, unconfirmedAsks: 10, confirmedWithinHours: 12,
      salesAll: 465, sales7d: 0, median7dUsd: null, lastSaleAt: "2026-09-14T19:52:44Z", lastSaleUsd: 51.78,
    },
    ev: { iconSlots: 10, rainbowChance: 0.15, packCostUsd: 10, typicalPullUsd: 11.6, actualEvUsd: 44.83, rainbowPriced: 25, rainbowTotal: 25, commonPriced: 100, commonTotal: 100, note: null },
    ev_error: false,
    asks: [
      { priceUsd: 36.44, priceSol: 0.3, lastSeenAt: "2026-09-26T00:36:00Z", confirmed: true },
      { priceUsd: 30.02, priceSol: 0.25, lastSeenAt: "2026-09-21T15:35:00Z", confirmed: false },
    ],
    asks_error: false,
    sales: [{ serial: 606, priceUsd: 51.78, priceSol: 0.4, marketplace: "magic_eden", soldAt: "2026-09-14T19:52:44Z" }],
    sales_error: false,
    owned: null,
    owned_error: null,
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
  const { container } = render(<CandyPackMarket />)
  await waitFor(() => expect(container.textContent).not.toBe(""))
  await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull())
  return container
}

describe("CandyPackMarket", () => {
  it("leads with the CONFIRMED floor and labels the unconfirmed ask", async () => {
    mockFetch(200, payload())
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Lowest confirmed ask")
    expect(text).toContain("$36.44")
    expect(text).toContain("unconfirmed")
    // The median tile does not invent a 7-day price out of zero sales.
    expect(text).toContain("no pack sales in 7 days")
  })

  it("2026-11-26: names the one league this tab covers and links its page; the heading is the section's name", async () => {
    mockFetch(200, payload())
    const c = await mount()
    const brand = c.querySelector('[data-testid="candy-pack-brand"]')!
    expect(brand.textContent).toContain("League: MLB")
    expect(brand.querySelector("a")?.getAttribute("href")).toBe("/candy-mlb/property/mlb")
    expect(c.querySelector("h2")?.textContent?.trim()).toBe("Candy — Pack Market")
    expect((c.textContent ?? "").toLowerCase()).not.toContain("property")
  })

  it("a failed asks read says it failed, never 'no asks'", async () => {
    mockFetch(200, payload({ asks: null, asks_error: true, market: { ...payload().market, confirmedAsks: null, unconfirmedAsks: null, confirmedFloorUsd: null } }))
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Asks couldn't load")
    expect(text).not.toContain("No active pack asks")
  })

  it("a failed route renders an error, never a zeroed board", async () => {
    mockFetch(503, { error: "Pack market is unavailable right now." })
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Couldn't load packs")
    expect(text).not.toContain("$0.00")
  })

  // 2026-12-24: packs whose contents Candy published, and Candy's own Gold pack auctions.
  it("modelled packs: a failed read says so, a waiting pack says what it waits for, a mismatch is left out", async () => {
    const base = { setSlug: "2026-mlb-postseason-icons", name: "2026 MLB Postseason ICONs", address: "x", packs: 1005, priceUsd: 20, slots: 10, sourceUrl: "https://blog.candy.io/x", asks: null, lowestAskUsd: null, asksFailed: false }
    mockFetch(200, payload({ pack_pulls: [{ ...base, pull: { status: "waiting", priced: 0, needed: 90, groups: [] } }, { ...base, setSlug: "z", name: "Mismatched", pull: { status: "mismatch", regular: 1, expected: 2 } }] }))
    const c = await mount()
    expect(c.textContent).toContain("2026 MLB Postseason ICONs pack")
    expect(c.textContent).toContain("0 of the 90 regular cards")
    expect(c.textContent).not.toContain("Mismatched")
    cleanup()
    mockFetch(200, payload({ pack_pulls: null }))
    expect((await mount()).textContent).toContain("couldn't load right now")
  })
  it("Gold Series auctions carry their source, the day they were read, and no pull value", async () => {
    mockFetch(200, payload())
    const c = await mount()
    const t = c.querySelector('[data-testid="candy-gold-auctions"]')!
    expect(t.querySelectorAll("tbody tr").length).toBe(GOLD_PACK_AUCTIONS.length)
    expect(t.textContent).toContain("Power 36/36$625.0021")
    expect(c.textContent).toContain("read Dec 24, 2026")
    expect([...GOLD_PACK_AUCTIONS].map((a) => a.closed)).toEqual([...GOLD_PACK_AUCTIONS].map((a) => a.closed).sort().reverse())
  })

  // 2026-12-06: recorded sales of Candy's other sealed packs, by product.
  describe("other sealed Candy packs", () => {
    const prod = { name: "Batman (1940-2011) #181", brandSlug: "dc", salesAll: 12, sales30d: 3, median30dUsd: 19.54, lastSaleAt: "2026-12-05T02:25:37Z", lastSaleUsd: 19.54 }

    it("lists each product with its brand link, last sale and 30-day median; says why most have no pull value", async () => {
      mockFetch(200, payload({ other_products: [prod, { ...prod, name: "Old Pack", brandSlug: "getty-images", sales30d: 0, median30dUsd: null }], other_products_pending: 7 }))
      const c = await mount()
      const table = c.querySelector('[data-testid="candy-other-packs"]')!
      expect(table.textContent).toContain("Batman (1940-2011) #181")
      expect(table.textContent).toContain("$19.54 · 3 sales")
      expect(table.textContent).toContain("no sale in 30 days")
      expect([...table.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["DC", "/candy-mlb/property/dc"], ["Getty Images", "/candy-mlb/property/getty-images"]])
      expect(c.textContent).toContain("Most have no pull value because Candy has not published what is in them")
      expect(c.textContent).toContain("7 more recorded pack sales are still being matched")
    })

    it("the Lowest ask cell has three states: a confirmed ask, checked with none, and not checked — never a 0 for the last", async () => {
      mockFetch(200, payload({ other_products: [
        { ...prod, asks: 2, lowestAskUsd: 58.1, asksCheckedAt: "2026-12-07T01:00:00Z" },
        { ...prod, name: "Zero", asks: 0, lowestAskUsd: null, asksCheckedAt: "2026-12-07T01:00:00Z" },
        { ...prod, name: "Unchecked", asks: null, lowestAskUsd: null, asksCheckedAt: null },
      ], other_products_pending: 0, other_products_asks_error: false }))
      const c = await mount()
      const cells = [...c.querySelectorAll('[data-testid="candy-other-pack-ask"]')].map((n) => n.textContent)
      expect(cells).toEqual(["$58.10 · 2 listed", "none confirmed", "—"])
      expect(c.textContent).toContain("An ask counts only while Magic Eden or OpenSea holds the pack for sale")
    })

    it("a failed asks read says asks couldn't load and shows no 'none confirmed'", async () => {
      mockFetch(200, payload({ other_products: [{ ...prod, asks: null, lowestAskUsd: null, asksCheckedAt: null }], other_products_pending: 0, other_products_asks_error: true }))
      const c = await mount()
      expect(c.textContent).toContain("Asks couldn't load right now")
      expect(c.textContent).not.toContain("none confirmed")
    })

    it("a failed read says so — never 'no sales recorded'", async () => {
      mockFetch(200, payload({ other_products: null, other_products_pending: null }))
      const c = await mount()
      expect(c.textContent).toContain("Sales of other Candy packs couldn't load")
      expect(c.textContent).not.toContain("No sales of other sealed Candy packs are recorded")
    })

    it("an empty list with sales still unmatched says they are being matched, not that there are none", async () => {
      mockFetch(200, payload({ other_products: [], other_products_pending: 488 }))
      const c = await mount()
      expect(c.textContent).toContain("488 recorded pack sales are still being matched")
      expect(c.textContent).not.toContain("No sales of other sealed Candy packs are recorded")
    })

    it("an empty list with nothing pending says none are recorded; an older payload without the field renders no section body", async () => {
      mockFetch(200, payload({ other_products: [], other_products_pending: 0 }))
      expect((await mount()).textContent).toContain("No sales of other sealed Candy packs are recorded")
      cleanup()
      mockFetch(200, payload())
      expect((await mount()).querySelector('[data-testid="candy-other-packs"]')).toBeNull()
    })
  })
})
