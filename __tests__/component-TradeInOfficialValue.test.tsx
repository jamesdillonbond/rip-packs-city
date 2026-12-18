// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"

// 2026-12-18: the Top Shot edition page's "Top Shot counts this at …" block — Top Shot's OWN bid value in a
// trade-in auction. Pins: the wording is anchored to the closing TIME, never "open now" (the page is cached); the value shows its cents (a published figure is never rounded), the closing
// time is in PT, the attribution line is present, and a missing title / time is left out rather than invented.

import TradeInOfficialValue from "@/components/entity/TradeInOfficialValue"

afterEach(cleanup)

describe("TradeInOfficialValue", () => {
  it("shows Top Shot's value to the cent, the auction, its closing time in PT and when the value was read", () => {
    render(<TradeInOfficialValue value={952.5} auctionTitle="Trade in: Earn a Moment" closesAt="2026-12-21T20:00:00Z" valuesReadAt="2026-12-18T10:56:00Z" href="/insights/trade-in-auctions?player=Jayson%20Tatum" />)
    const chip = screen.getByTestId("trade-in-official-chip")
    expect(chip.textContent).toBe("Top Shot counts this at $952.50 per Moment →")
    expect(chip.getAttribute("href")).toBe("/insights/trade-in-auctions?player=Jayson%20Tatum")
    const text = screen.getByTestId("trade-in-official").textContent ?? ""
    expect(text).toContain("Trade-in auction: Trade in: Earn a Moment. Closes Mon, Dec 21, 12:00 PM PT.")
    expect(text).toContain("Top Shot's own bid value for this edition, read Fri, Dec 18, 2:56 AM PT.")
    expect(text).not.toMatch(/open now/i)
    // Re-pinned 2026-12-18: Top Shot publishes the rule ("decided in the Top Shot app" said less than it does).
    expect(text).toContain("a locked Moment can be bid if its edition qualifies")
    expect(text).toContain("listed for sale has to be delisted first")
    expect(text).not.toContain("decided in the Top Shot app")
    expect(text).toContain("Data from NBA Top Shot")
    expect(text).not.toContain("est.")
  })

  it("a whole-dollar value still shows .00; a missing title, closing time or read time is left out, never invented", () => {
    render(<TradeInOfficialValue value={1756} auctionTitle={null} closesAt={null} valuesReadAt={null} href="/insights/trade-in-auctions" />)
    expect(screen.getByTestId("trade-in-official-chip").textContent).toContain("$1,756.00")
    const text = screen.getByTestId("trade-in-official").textContent ?? ""
    expect(text).toContain("A Top Shot trade-in auction. Open when this was read. Top Shot's own bid value for this edition. Per Top Shot's auction rules")
    expect(text).not.toContain("Closes")
    expect(text).not.toContain("read ")
  })

  it("an unparsable time is left out rather than printed as Invalid Date", () => {
    render(<TradeInOfficialValue value={10} auctionTitle="T" closesAt="not-a-date" valuesReadAt="nope" href="/x" />)
    const text = screen.getByTestId("trade-in-official").textContent ?? ""
    expect(text).not.toContain("Invalid")
    expect(text).not.toContain("Closes")
  })

  it("a title that already ends its own sentence gets no second full stop", () => {
    render(<TradeInOfficialValue value={10} auctionTitle="Trade in: Earn Jayson Tatum's NBA Cup MVP Moment!" closesAt="2026-12-21T20:00:00Z" valuesReadAt={null} href="/x" />)
    const text = screen.getByTestId("trade-in-official").textContent ?? ""
    expect(text).toContain("Trade-in auction: Trade in: Earn Jayson Tatum's NBA Cup MVP Moment! Closes Mon, Dec 21, 12:00 PM PT.")
    expect(text).not.toContain("!.")
  })
})
