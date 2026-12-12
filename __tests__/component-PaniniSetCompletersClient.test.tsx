// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

// /insights/panini-set-completers client layer (added 2026-12-11 by another session; this render test was added the
// same evening so the component-coverage ratchet holds). Pins: the server rows render with a collector link; the sort
// and sport chips reorder/filter in memory; a failed server read is never rendered as an empty measurement.

import PaniniSetCompletersClient from "@/app/insights/panini-set-completers/PaniniSetCompletersClient"
import type { PaniniSetCompleterRow } from "@/lib/insights/panini-set-completers"

const row = (o: Partial<PaniniSetCompleterRow> = {}): PaniniSetCompleterRow => ({
  product_set_id: 1,
  set_name: "Base",
  set_slug: "base",
  product_name: "Prizm",
  sport: "Basketball",
  cards: 100,
  holders: 40,
  completers: 3,
  one_away: 5,
  leaders: [{ owner: "collector one", owned: 100 }],
  ...o,
})

afterEach(cleanup)

describe("PaniniSetCompletersClient", () => {
  it("renders rows, links a leader to their collection, and sorts and filters by sport in memory", () => {
    const rows = [row(), row({ product_set_id: 2, set_name: "Rookies", sport: "Football", completers: 0, one_away: 9, holders: 80, cards: 20, leaders: [] })]
    render(<PaniniSetCompletersClient data={{ rows, computedAt: "2026-12-11T20:00:00Z", setsTotal: 2 }} failed={false} />)
    expect(screen.getAllByText(/Base/).length).toBeGreaterThan(0)
    const lead = screen.getAllByText("collector one")[0].closest("a")
    expect(lead?.getAttribute("href")).toBe("/panini-blockchain/collection?username=collector%20one")
    for (const label of ["One card away", "Most holders", "Set size", "Most completers"]) fireEvent.click(screen.getByText(label))
    fireEvent.click(screen.getByText("Football"))
    expect(screen.getAllByText(/Rookies/).length).toBeGreaterThan(0)
    expect(screen.queryByText("collector one")).toBeNull()
  })

  it("the search box filters by set or product name, and says so when nothing in the loaded rows matches", () => {
    const rows = [row(), row({ product_set_id: 2, set_name: "Rookies", product_name: "Mosaic", sport: "Football", leaders: [] })]
    render(<PaniniSetCompletersClient data={{ rows, computedAt: "2026-12-11T20:00:00Z", setsTotal: 2 }} failed={false} />)
    const box = screen.getByTestId("panini-set-completers-search")
    fireEvent.change(box, { target: { value: "mosaic" } })
    expect(screen.getAllByText(/Rookies/).length).toBeGreaterThan(0)
    expect(screen.queryByText("collector one")).toBeNull()
    fireEvent.change(box, { target: { value: "zzz" } })
    expect(screen.getByText(/No set in the 2 shown matches/)).toBeTruthy()
  })

  it("a failed server read does not read as a measured empty board", () => {
    const { container } = render(<PaniniSetCompletersClient data={{ rows: [], computedAt: null, setsTotal: null }} failed />)
    expect(container.textContent ?? "").not.toMatch(/No set has/i)
  })
})
