// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import React from "react"
import PaniniPackSniper, { pickPaniniSniperRows } from "@/components/packs/PaniniPackSniper"
import CandyPackSniper, { candySniperVerdict, type CandySniperInput } from "@/components/packs/CandyPackSniper"
import type { PaniniPackProduct } from "@/components/packs/PaniniPackMarket"

// 2026-12-21: the Pack Sniper on Panini's and Candy's pack pages. Pins what counts
// as a live ask, and that a failed or stale read concludes nothing.

afterEach(() => cleanup())

const pp = (o: Partial<PaniniPackProduct> = {}): PaniniPackProduct => ({
  id: "p1", packType: "pack", label: "Pack", name: "Red Mosaic", labels: [], cardsPerPack: 5,
  costUsd: 10, costBasis: "floor", floorUsd: 10, avgSaleUsd: null, recentSaleUsd: null, topSaleUsd: null,
  listedCount: 3, packsTotal: null, packsRemaining: null, rippedPct: null, typicalEvUsd: 12, actualEvUsd: 15,
  netRipEdgeUsd: 5, evModeled: true, legs: { silver: null, baseParallel: null, insert: null, fotlExclusive: null },
  modelNote: null, updatedAt: null, stale: false, ...o,
})

describe("pickPaniniSniperRows", () => {
  it("keeps only modeled, fresh, floor-priced packs listed below EV, best EV/floor first", () => {
    const rows = pickPaniniSniperRows([
      pp({ id: "a", actualEvUsd: 12 }),
      pp({ id: "b", actualEvUsd: 30 }),
      pp({ id: "c", actualEvUsd: 8 }),
      pp({ id: "d", actualEvUsd: 40, costBasis: "avg_sale" }),
      pp({ id: "e", actualEvUsd: 40, stale: true }),
      pp({ id: "f", actualEvUsd: 40, evModeled: false }),
      pp({ id: "g", actualEvUsd: 40, floorUsd: null }),
    ])
    expect(rows.map((r) => r.id)).toEqual(["b", "a"])
  })
  it("marks a pack that beats its floor only through chase cards", () => {
    expect(pickPaniniSniperRows([pp({ typicalEvUsd: 4 })])[0].chaseDriven).toBe(true)
  })
  it("names the product beside a bare pack type, and an un-typed pack by its own name", () => {
    const hobby = pp({ packType: "hobby", label: "Hobby", name: "Soccer Packs", productName: "2026 Panini NFT Prizm WNBA" })
    expect(pickPaniniSniperRows([hobby])[0].title).toBe("2026 Panini NFT Prizm WNBA · Hobby")
    expect(pickPaniniSniperRows([pp()])[0].title).toBe("Red Mosaic")
  })
  it("claims nothing when the board's refresh is behind", () => {
    const { getByTestId } = render(<PaniniPackSniper products={[pp({ actualEvUsd: 30 })]} refreshBehind />)
    expect(getByTestId("pack-sniper-panini").textContent).toContain("behind")
    expect(getByTestId("pack-sniper-panini").textContent).not.toContain("Red Mosaic")
  })
})

const ci = (o: Partial<CandySniperInput> = {}): CandySniperInput => ({
  confirmedFloorUsd: 20, confirmedWithinHours: 12,
  asks: [{ priceUsd: 20, confirmed: true }, { priceUsd: 40, confirmed: true }, { priceUsd: 5, confirmed: false }],
  asksError: false, ev: { actualEvUsd: 30, typicalPullUsd: 15 }, evError: false, ...o,
})

describe("candySniperVerdict", () => {
  it("compares the confirmed floor to EV and counts only confirmed asks", () => {
    const v = candySniperVerdict(ci())
    expect(v).toMatchObject({ kind: "ok", floorUsd: 20, evUsd: 30, belowEv: 1, confirmed: 2 })
  })
  it("concludes nothing on a failed asks or EV read", () => {
    expect(candySniperVerdict(ci({ asksError: true, asks: null })).kind).toBe("asks_failed")
    expect(candySniperVerdict(ci({ evError: true, ev: null })).kind).toBe("ev_failed")
  })
  it("says there is no live ask when none is confirmed", () => {
    expect(candySniperVerdict(ci({ confirmedFloorUsd: null, asks: [{ priceUsd: 5, confirmed: false }] })).kind).toBe("no_confirmed_ask")
  })
  it("renders the verdict and the chase caveat", () => {
    const { getByTestId } = render(<CandyPackSniper {...ci()} />)
    const t = getByTestId("candy-pack-sniper").textContent ?? ""
    expect(t).toContain("1 of 2 confirmed asks are below the pack's EV")
    expect(t).toContain("Most packs pull less than the lowest ask")
  })
})
