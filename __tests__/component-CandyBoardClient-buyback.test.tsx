// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, fireEvent, screen, within } from "@testing-library/react"
import React from "react"

import CandyBoardClient from "@/app/insights/candy-mlb/CandyBoardClient"

// 2026-12-11: the Scarcity tab carries the ICONs Candy still holds from its "Sell It Back"
// buybacks (candy_buyback_board — one row per (window, ICON set)). The client pivots those rows
// to one row per set with a column per window, windows in the order Candy ran them.

afterEach(cleanup)

const BUYBACK = [
  { window_label: "Nov–Dec 2026", identified_on: "2026-12-11", set_name: "2022 Leadoff ICONs", cards: 2636, editions: 200 },
  { window_label: "Oct 2026", identified_on: "2026-11-08", set_name: "2022 Leadoff ICONs", cards: 3, editions: 3 },
  { window_label: "Nov–Dec 2026", identified_on: "2026-12-11", set_name: "2026 MLB All-Star Game ICONs", cards: 4010, editions: 90 },
]

function renderScarcity(extra: Record<string, unknown>) {
  const props = { initialRows: [], fetchedAt: "2026-12-11T16:30:00Z", ...extra } as React.ComponentProps<
    typeof CandyBoardClient
  >
  render(<CandyBoardClient {...props} />)
  fireEvent.click(screen.getByText("Scarcity"))
}

describe("CandyBoardClient — ICON buyback table", () => {
  it("pivots per set, orders windows as Candy ran them, and totals across windows", () => {
    renderScarcity({ buyback: BUYBACK })
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent?.replace(/[▲▼]/g, "").trim())
    const oct = headers.indexOf("Oct 2026")
    const dec = headers.indexOf("Nov–Dec 2026")
    expect(oct).toBeGreaterThan(-1)
    expect(dec).toBeGreaterThan(oct)
    const leadoff = screen.getByText("2022 Leadoff ICONs").closest("tr")!
    // 3 (Oct) + 2,636 (Nov–Dec) = 2,639 Candy holds
    expect(within(leadoff).getByText("2,639")).toBeTruthy()
    // a set with no October row reads 0 there, not blank
    const asg = screen.getByText("2026 MLB All-Star Game ICONs").closest("tr")!
    expect(within(asg).getByText("0")).toBeTruthy()
    // the headline total is the sum of every row
    expect(document.body.textContent).toContain("6,649 today")
  })

  it("a FAILED buyback read is unknown, not 'none sold back'", () => {
    renderScarcity({ buyback: [], degraded: { failed: ["Buyback"], truncated: [], total: 12, headline: "x" } })
    expect(screen.queryByText("No bought-back ICONs found.")).toBeNull()
    expect(document.body.textContent).not.toContain("today")
  })
})
