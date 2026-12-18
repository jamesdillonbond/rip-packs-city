// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"

// 2026-12-18: the "Open on Top Shot now" panel of /insights/trade-in-auctions. It renders NOTHING when no auction
// is open (it never claims "no auctions open"), a missing ask or estimate renders "—" (never $0), values that have
// not been read yet say so (never "no eligible editions"), the table is collapsed by default so it cannot bury the
// board, and the panel sits inside the board's client component under the heading.

import OpenAuctionsPanel from "@/app/insights/trade-in-auctions/OpenAuctionsPanel"
import TradeInAuctionsClient from "@/app/insights/trade-in-auctions/TradeInAuctionsClient"
import type { OpenAuction } from "@/lib/insights/trade-in-open-auctions"

const auction = (o: Partial<OpenAuction> = {}): OpenAuction => ({
  auction_id: "a1",
  title: "Trade in: Earn a Moment",
  opens_at: "2026-12-14T21:00:00Z",
  closes_at: "2026-12-21T20:00:00Z",
  eligible_editions: 99,
  values_read_at: "2026-12-18T10:56:00Z",
  values_read: 99,
  editions: [
    { external_id: "90:3169", player_name: "Jayson Tatum", set_name: "Metallic Gold LE", printing: "Standard", tier: "RARE", official_value: 1756, rpc_estimate: 1700.5, low_ask: 2100 },
    { external_id: "26:690::3", player_name: "Jayson Tatum", set_name: "Base Set", printing: "Vortex", tier: "COMMON", official_value: 59.5, rpc_estimate: null, low_ask: null },
  ],
  ...o,
})

afterEach(cleanup)

describe("OpenAuctionsPanel", () => {
  it("renders nothing at all when no auction is open", () => {
    const { container } = render(<OpenAuctionsPanel auctions={[]} />)
    expect(container.innerHTML).toBe("")
  })

  it("names the auction, when it closes in PT, the eligible count and Top Shot as the source", () => {
    render(<OpenAuctionsPanel auctions={[auction()]} />)
    const panel = screen.getByTestId("open-auctions")
    expect(panel.textContent).toContain("Trade in: Earn a Moment")
    expect(panel.textContent).toContain("Closes Mon, Dec 21, 12:00 PM PT")
    expect(panel.textContent).toContain("99 eligible editions")
    expect(panel.textContent).toContain("Data from NBA Top Shot")
    expect(panel.textContent).toContain("97 more eligible editions are not listed here")
  })

  it("shows the official value, and a dash for a missing estimate or ask — never $0", () => {
    render(<OpenAuctionsPanel auctions={[auction()]} />)
    const rows = screen.getByTestId("open-auctions").querySelectorAll("tbody tr")
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain("$1,756.00")
    expect(rows[0].textContent).toContain("$2,100")
    expect(rows[1].textContent).toContain("$59.50")
    expect(rows[1].textContent).toContain("Vortex")
    expect(rows[1].querySelectorAll("td")[3].textContent).toBe("—")
    expect(rows[1].querySelectorAll("td")[4].textContent).toBe("—")
    expect(screen.getByTestId("open-auctions").textContent).not.toMatch(/\$0(\.00)?(?!\d)/)
  })

  it("links each edition to its RPC edition page", () => {
    render(<OpenAuctionsPanel auctions={[auction()]} />)
    const hrefs = Array.from(screen.getByTestId("open-auctions").querySelectorAll("tbody a")).map((a) => a.getAttribute("href"))
    expect(hrefs).toEqual(["/nba-top-shot/edition/90%3A3169", "/nba-top-shot/edition/26%3A690%3A%3A3"])
  })

  it("keeps the table collapsed by default so the board below is not buried", () => {
    render(<OpenAuctionsPanel auctions={[auction()]} />)
    const details = screen.getByTestId("open-auctions").querySelector("details")
    expect(details).not.toBeNull()
    expect(details!.hasAttribute("open")).toBe(false)
  })

  it("says the values have not been read yet instead of showing an empty table", () => {
    render(<OpenAuctionsPanel auctions={[auction({ values_read_at: null, values_read: 0, editions: [] })]} />)
    const panel = screen.getByTestId("open-auctions")
    expect(panel.textContent).toContain("have not been read yet")
    expect(panel.querySelector("table")).toBeNull()
    expect(panel.textContent).not.toMatch(/no eligible/i)
  })

  it("is rendered by the board under the heading and before the search form", () => {
    const { container } = render(
      <TradeInAuctionsClient initialRows={[]} initialFetchedAt={null} openAuctionsSlot={<OpenAuctionsPanel auctions={[auction()]} />} />,
    )
    const panel = container.querySelector('[data-testid="open-auctions"]')
    const form = container.querySelector("form")
    const h1 = container.querySelector("h1")
    expect(panel && form && h1).toBeTruthy()
    expect(h1!.compareDocumentPosition(panel!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(panel!.compareDocumentPosition(form!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("the board renders no panel when the slot is absent", () => {
    const { container } = render(<TradeInAuctionsClient initialRows={[]} initialFetchedAt={null} />)
    expect(container.querySelector('[data-testid="open-auctions"]')).toBeNull()
  })
})
