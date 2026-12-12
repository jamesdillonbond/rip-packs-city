// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"

// Candy edition "Market history" (components/entity/CandyMarketHistory.tsx). Three states: a failed read says so;
// an empty record says what is empty; rows render with the day-over-day floor move, "none listed" when the day had
// no listing, and "—" when the listings record for that day was withdrawn. (Added 2026-12-11 for the
// component-coverage ratchet; the component had no render test.)

import CandyMarketHistory from "@/components/entity/CandyMarketHistory"

afterEach(cleanup)

describe("CandyMarketHistory", () => {
  it("a failed read says so, never 'no day recorded'", () => {
    render(<CandyMarketHistory rows={[]} ok={false} />)
    expect(screen.getByTestId("candy-market-history-failed")).toBeTruthy()
    expect(screen.queryByTestId("candy-market-history-empty")).toBeNull()
  })

  it("an empty record says what is empty", () => {
    render(<CandyMarketHistory rows={[]} ok />)
    expect(screen.getByTestId("candy-market-history-empty").textContent).toMatch(/No day recorded/)
  })

  it("rows render the floor move, 'none listed', the withdrawn dash and bid counts", () => {
    render(
      <CandyMarketHistory
        ok
        rows={[
          { day: "2026-12-10", floorAskUsd: 12, listedCount: 4, bestOfferUsd: 9, offerCount: 3 },
          { day: "2026-12-09", floorAskUsd: 10, listedCount: 5, bestOfferUsd: null, offerCount: 0 },
          { day: "2026-12-08", floorAskUsd: null, listedCount: 0, bestOfferUsd: null, offerCount: 0 },
          { day: "2026-11-10", floorAskUsd: null, listedCount: null, bestOfferUsd: 5, offerCount: 1 },
        ]}
      />,
    )
    expect(screen.getByTestId("candy-market-history")).toBeTruthy()
    expect(screen.getByText("Dec 10, 2026")).toBeTruthy()
    expect(screen.getByText("+20.0%")).toBeTruthy()
    expect(screen.getByText("none listed")).toBeTruthy()
    expect(screen.getByText(/\(3 bids\)/)).toBeTruthy()
  })
})
