// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
const trackClick = vi.fn()
vi.mock("@/lib/sniper/helpers", async (orig) => ({
  ...(await orig<typeof import("@/lib/sniper/helpers")>()),
  trackClick: (...a: unknown[]) => trackClick(...a),
}))

import SniperPhoneTable, { type OwnState } from "@/components/sniper/SniperPhoneTable"
import type { SniperDeal } from "@/lib/sniper/types"

// 2027-01-02. The phone board is a table of two-line rows (it was a card about 150px tall a
// deal). Shorter rows drop words, so these pin what may not be dropped with them.
const deal = (o: Partial<SniperDeal> = {}) =>
  ({
    flowId: "111", momentId: "111", editionKey: "48:1652", playerName: "Damian Lillard", teamName: "Trail Blazers",
    setName: "Base Set", seriesName: "S1", tier: "COMMON", parallel: "Base", parallelId: 0, serial: 0, circulationCount: 500,
    askPrice: 0.75, baseFmv: 0.99, adjustedFmv: 0.99, aspUsd: null, discount: 24.2, hasBadge: false, badgeSlugs: [], badgeLabels: [],
    serialMult: 1, isSpecialSerial: false, isJersey: false, serialSignal: null, thumbnailUrl: null, updatedAt: null, buyUrl: "",
    listingResourceID: null, source: "topshot",
    netOfFees: { feePct: 0.05, netIfResold: 0.94, netMarginUsd: 0.19, netMarginPct: 25, flipsNegative: false },
    ...o,
  }) as unknown as SniperDeal

function mount(d: SniperDeal, o: { own?: OwnState; isPinnacle?: boolean; asksBoard?: boolean; collection?: string } = {}) {
  render(
    <SniperPhoneTable
      deals={[d]}
      collectionSlug={o.collection ?? "nba-top-shot"}
      feedCollection={o.collection ?? "nba-top-shot"}
      isPinnacle={o.isPinnacle ?? false}
      asksBoard={o.asksBoard ?? false}
      isAllDay={false}
      dealHref={() => "/edition"}
      ownState={() => o.own ?? { kind: "none" }}
      resaleAt={() => undefined}
    />,
  )
  return screen.getByTestId("sniper-cards").querySelector("tr") as HTMLElement
}

afterEach(() => { cleanup(); push.mockClear(); trackClick.mockClear() })

describe("SniperPhoneTable", () => {
  it("labels are column headings, not repeated on the row", () => {
    const row = mount(deal())
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Moment", "Ask", "Adj. FMV", "Off"])
    expect(row.textContent).not.toMatch(/Adj\. FMV|Listed|Not owned|after 5% fee|Floor/)
    expect(row.textContent).toContain("$0.75")
    expect(row.textContent).toContain("$0.99")
    expect(row.textContent).toContain("-24.2%")
  })

  it("a loss after the fee keeps its minus sign and the warning colour", () => {
    mount(deal({ netOfFees: { feePct: 0.05, netIfResold: 0.7, netMarginUsd: -0.05, netMarginPct: -6, flipsNegative: true } as never }))
    const el = screen.getByText("net −$0.05")
    expect(el.style.color).toContain("rpc-warning")
    expect(el.getAttribute("title")).toMatch(/5% seller fee/)
  })

  it("a Pinnacle price drop says its comparison is recent sales", () => {
    const row = mount(deal({ tier: "Golden", priceAnchor: "recent_sales" }), { isPinnacle: true, collection: "disney-pinnacle" })
    expect(row.textContent).toContain("recent sales")
    expect(screen.getAllByRole("columnheader")[2].textContent).not.toMatch(/FMV/)
  })

  it("a board of asks above FMV does not head the column 'Off'", () => {
    const row = mount(deal({ discount: -134.8, chain: "aptos", venue: "Rarible" }), { asksBoard: true })
    expect(screen.getAllByRole("columnheader")[3].textContent).toBe("vs FMV")
    expect(row.textContent).toContain("+134.8%")
    expect(row.querySelector('[data-testid="chain-tag"]')?.textContent).toContain("Aptos")
  })

  it("marks owned copies, and only when they are known", () => {
    expect(mount(deal(), { own: { kind: "owned", owned: 2, locked: 1 } }).textContent).toContain("✓2")
    expect(screen.getByRole("link", { name: "Damian Lillard, you own 2" })).toBeTruthy()
    cleanup()
    for (const own of [{ kind: "none" }, { kind: "unknown", why: "x" }, { kind: "off" }] as OwnState[]) {
      expect(mount(deal(), { own }).textContent).not.toContain("✓")
      cleanup()
    }
  })

  it("names a tier that is not Common, and keeps Common for screen readers", () => {
    mount(deal({ tier: "RARE" }))
    expect(screen.getByText("Rare").className).not.toContain("sr-only")
    cleanup()
    mount(deal())
    expect(screen.getByText("Common").className).toContain("sr-only")
  })

  it("shows the parallel, the serial and its multiplier, and names badges on one star", () => {
    const row = mount(deal({ parallel: "Hexwave", serial: 44, serialMult: 1.4, hasBadge: true, badgeSlugs: ["rookie_year", "rookie_year", "mvp_year"] }))
    expect(row.textContent).toContain("Hexwave")
    expect(row.textContent).toContain("#44")
    expect(row.textContent).toContain("×1.40")
    expect(screen.getByRole("img", { name: "Badges: rookie year, mvp year" })).toBeTruthy()
  })

  it("the ask opens the listing and does not also open the edition; the rest of the row does", () => {
    const row = mount(deal({ buyUrl: "https://nbatopshot.com/moment/111" }))
    const buy = screen.getByRole("link", { name: "$0.75, view listing for Damian Lillard" })
    fireEvent.click(buy)
    expect(trackClick).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
    fireEvent.click(row.lastElementChild!)
    expect(push).toHaveBeenCalledWith("/edition")
  })

  it("a price of $1,000 or more drops its cents to fit the column", () => {
    const row = mount(deal({ askPrice: 1234.5, adjustedFmv: 2400 }))
    expect(row.textContent).toContain("$1,235")
    expect(row.textContent).toContain("$2,400")
    expect(row.textContent).not.toContain(".50")
  })
})
