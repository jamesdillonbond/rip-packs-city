// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup, fireEvent } from "@testing-library/react"
import CollectionFilterBar from "@/components/collection/CollectionFilterBar"

// Drives the wallet-collection filter bar (pure, dispatch-driven): each control
// dispatches SET with the right field/value, the "all" option relabelling, and
// the league filter's Top-Shot-only visibility.

vi.mock("@/components/filters/LeagueFilter", () => ({
  default: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid="league-filter" /> : null,
}))

afterEach(() => cleanup())

const view = {
  playerFilter: "all",
  setFilter: "all",
  seriesFilter: "all",
  rarityFilter: "all",
  lockedFilter: "all",
  searchWithin: "",
  leagueFilter: "all",
} as any

function renderBar(collectionSlug = "nba-top-shot") {
  const dispatchView = vi.fn()
  const utils = render(
    <CollectionFilterBar
      view={view}
      dispatchView={dispatchView}
      availablePlayers={["all", "Damian Lillard"]}
      availableSets={["all", "Base Set"]}
      availableSeries={["all", "Series 4"]}
      availableRarities={["all", "LEGENDARY"]}
      collectionSlug={collectionSlug}
    />,
  )
  return { ...utils, dispatchView }
}

describe("CollectionFilterBar", () => {
  it("relabels the 'all' option per control and lists the real options", () => {
    const { getByText } = renderBar()
    expect(getByText("All Players")).toBeTruthy()
    expect(getByText("All Sets")).toBeTruthy()
    expect(getByText("All Series")).toBeTruthy()
    expect(getByText("All Rarities")).toBeTruthy()
    expect(getByText("Damian Lillard")).toBeTruthy()
  })

  it("each select dispatches SET with its own field", () => {
    const { dispatchView, getByText } = renderBar()
    // player select currently shows "All Players" (value "all")
    fireEvent.change(getByText("All Players").closest("select")!, { target: { value: "Damian Lillard" } })
    expect(dispatchView).toHaveBeenCalledWith({ type: "SET", field: "playerFilter", value: "Damian Lillard" })

    fireEvent.change(getByText("Locked").closest("select")!, { target: { value: "locked" } })
    expect(dispatchView).toHaveBeenCalledWith({ type: "SET", field: "lockedFilter", value: "locked" })
  })

  it("the search input dispatches searchWithin", () => {
    const { getByPlaceholderText, dispatchView } = renderBar()
    fireEvent.change(getByPlaceholderText("Filter moments…"), { target: { value: "lebron" } })
    expect(dispatchView).toHaveBeenCalledWith({ type: "SET", field: "searchWithin", value: "lebron" })
  })

  it("names the unit the collection holds: cards on Candy and Panini, pins on Pinnacle, moments elsewhere", () => {
    expect(renderBar("candy-mlb").queryByPlaceholderText("Filter cards…")).toBeTruthy()
    cleanup()
    expect(renderBar("panini-blockchain").queryByPlaceholderText("Filter cards…")).toBeTruthy()
    cleanup()
    expect(renderBar("candy-mlb").queryByPlaceholderText("Filter moments…")).toBeNull()
    cleanup()
    expect(renderBar("nfl-all-day").queryByPlaceholderText("Filter moments…")).toBeTruthy()
  })

  it("shows the league filter only for Top Shot", () => {
    expect(renderBar("nba-top-shot").queryByTestId("league-filter")).toBeTruthy()
    cleanup()
    expect(renderBar("nfl-all-day").queryByTestId("league-filter")).toBeNull()
  })
})

// 2026-12-25 (phone design pass, third round): on a phone the five selects fold behind one
// button; the search box and the league chips stay. The rules are in app/rpc-tokens.css
// (.rpc-phone-fold); jsdom has no layout, so this pins the structure and the count.
describe("CollectionFilterBar — phone: the selects fold behind one button", () => {
  function renderWith(over: Record<string, string> = {}, collectionSlug = "nba-top-shot") {
    return render(
      <CollectionFilterBar
        view={{ ...view, ...over }}
        dispatchView={vi.fn()}
        availablePlayers={["all", "Damian Lillard"]}
        availableSets={["all", "Base Set"]}
        availableSeries={["all", "Series 4"]}
        availableRarities={["all", "LEGENDARY"]}
        collectionSlug={collectionSlug}
      />,
    )
  }

  it("the five selects are inside the fold; the search box and the league chips are not", () => {
    const { container, getByLabelText, getByTestId } = renderWith()
    const fold = container.querySelector(".rpc-phone-fold")!
    expect(fold.getAttribute("data-open")).toBe("false")
    for (const label of ["Filter by set", "Filter by series", "Filter by rarity", "Filter by lock state"]) {
      expect(fold.contains(getByLabelText(label)), label).toBe(true)
    }
    expect(fold.textContent).toContain("All Players")
    expect(fold.contains(getByLabelText("Filter moments"))).toBe(false)
    expect(fold.contains(getByTestId("league-filter"))).toBe(false)
    expect(getByLabelText("Filter moments").classList.contains("rpc-binder-filter-search")).toBe(true)
    // The fold is a direct child of the grid: display: contents keeps the selects as grid items.
    expect(fold.parentElement).toBe(container.firstElementChild)
  })

  it("the button opens and closes the fold and names it", () => {
    const { container, getByTestId } = renderWith()
    const btn = getByTestId("binder-filters-toggle")
    expect(btn.getAttribute("aria-expanded")).toBe("false")
    expect(container.querySelector("#" + btn.getAttribute("aria-controls"))).toBe(container.querySelector(".rpc-phone-fold"))
    expect(btn.classList.contains("rpc-phone-fold-toggle")).toBe(true)
    fireEvent.click(btn)
    expect(btn.getAttribute("aria-expanded")).toBe("true")
    expect(container.querySelector(".rpc-phone-fold")!.getAttribute("data-open")).toBe("true")
    fireEvent.click(btn)
    expect(container.querySelector(".rpc-phone-fold")!.getAttribute("data-open")).toBe("false")
  })

  it("the button counts the selects that are set, and not the search box or the league", () => {
    expect(renderWith().getByTestId("binder-filters-toggle").textContent).toMatch(/^Filters [▾▴]$/)
    cleanup()
    const set = renderWith({ setFilter: "Base Set", lockedFilter: "locked", searchWithin: "lillard", leagueFilter: "WNBA" })
    expect(set.getByTestId("binder-filters-toggle").textContent).toMatch(/^Filters · 2 /)
  })
})
