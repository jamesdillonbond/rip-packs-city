// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, waitFor } from "@testing-library/react"
import React from "react"
import PackPageSniper, { pickOtherDeals, type PackPageSniperDeal } from "@/components/packs/PackPageSniper"

// 2026-12-21: the Pack Sniper folded into each pack page. Pins the three states
// (loading · failed · ok) and that a failed read concludes nothing — the honesty
// canon's opening example was this board saying "no +EV packs" out of a 503.

const deal = (o: Partial<PackPageSniperDeal> = {}): PackPageSniperDeal => ({
  distId: "100", title: "Base Pack", tier: "common", slots: 5,
  lowestAsk: 20, grossEV: 40, liveValueRatio: 2, discountPct: 0.5,
  highVariance: false, highVarianceReasons: [], buyUrl: "https://buy/100",
  detailHref: "/nba-top-shot/pack/dist/100", isNew: false, isPriceDrop: false, askDropPct: null,
  lowAsk24h: null, lowAsk7d: null, atLow24h: false, ...o,
})

function stubFetch(impl: () => Promise<unknown>) {
  vi.stubGlobal("fetch", vi.fn(impl))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("pickOtherDeals", () => {
  it("drops this pack, high-variance packs and packs above EV, best EV/ask first", () => {
    const rows = [
      deal({ distId: "1", liveValueRatio: 1.2 }),
      deal({ distId: "2", liveValueRatio: 3.5, highVariance: true }),
      deal({ distId: "3", liveValueRatio: 0.8 }),
      deal({ distId: "4", liveValueRatio: 1.9 }),
      deal({ distId: "5", liveValueRatio: 2.4 }),
    ]
    expect(pickOtherDeals(rows, "5").map((d) => d.distId)).toEqual(["4", "1"])
  })
  it("caps the list", () => {
    const rows = Array.from({ length: 9 }, (_, i) => deal({ distId: String(i), liveValueRatio: 1.1 + i / 10 }))
    expect(pickOtherDeals(rows, "x", 5)).toHaveLength(5)
  })
})

describe("PackPageSniper", () => {
  it("shows this pack's live row and the best other listed packs", async () => {
    stubFetch(async () => ({
      ok: true, status: 200,
      json: async () => ({
        meta: { fetched_at: "2026-12-21T03:00:00Z", book: { lastChangedAt: null, chainSalesSince: null, frozen: false } },
        deals: [deal({ distId: "100", lowestAsk: 25 }), deal({ distId: "200", title: "Rare Pack", liveValueRatio: 1.6 })],
      }),
    }))
    const { getByTestId } = render(<PackPageSniper collection="nba-top-shot" distId="100" />)
    await waitFor(() => expect(getByTestId("pack-page-sniper-this").textContent).toContain("$25.00"))
    expect(getByTestId("pack-page-sniper-this").textContent).toContain("listed below its EV")
    expect(getByTestId("pack-page-sniper-others").textContent).toContain("Rare Pack")
    expect(getByTestId("pack-page-sniper-others").textContent).not.toContain("Base Pack")
  })

  it("says the pack is not on the Sniper, with both reasons, when the read is ok but it is absent", async () => {
    stubFetch(async () => ({ ok: true, status: 200, json: async () => ({ meta: {}, deals: [deal({ distId: "200" })] }) }))
    const { getByTestId } = render(<PackPageSniper collection="nba-top-shot" distId="100" />)
    await waitFor(() => expect(getByTestId("pack-page-sniper-absent").textContent).toContain("no live listing"))
  })

  it("concludes NOTHING when the read fails — no 'not listed', no 'nothing below EV'", async () => {
    stubFetch(async () => ({ ok: false, status: 503, json: async () => ({ error: "x" }) }))
    const { getByTestId } = render(<PackPageSniper collection="nba-top-shot" distId="100" />)
    await waitFor(() => expect(getByTestId("pack-page-sniper").textContent).toContain("Couldn't load the live pack asks"))
    const text = getByTestId("pack-page-sniper").textContent ?? ""
    expect(text).not.toContain("isn't on the Sniper")
    expect(text).not.toContain("No other listed pack")
  })

  it("withdraws the 'below its EV' claim when the ask book is proven frozen", async () => {
    stubFetch(async () => ({
      ok: true, status: 200,
      json: async () => ({
        meta: { fetched_at: "2026-12-21T03:00:00Z", book: { lastChangedAt: "2026-12-20T03:00:00Z", chainSalesSince: 40, frozen: true } },
        deals: [deal({ distId: "100" })],
      }),
    }))
    const { getByTestId } = render(<PackPageSniper collection="nba-top-shot" distId="100" />)
    await waitFor(() => expect(getByTestId("pack-page-sniper").textContent).toContain("These asks may be out of date"))
    expect(getByTestId("pack-page-sniper-this").textContent).not.toContain("listed below its EV")
  })
})
