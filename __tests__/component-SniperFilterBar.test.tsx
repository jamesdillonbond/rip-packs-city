// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

vi.mock("@/components/filters/LeagueFilter", () => ({ default: () => null }))

import SniperFilterBar, { TIER_TABS_AS_SELECT_OVER } from "@/components/sniper/SniperFilterBar"

// Pins the sniper filter bar's control-to-callback WIRING and its per-collection
// visibility rules. The component holds no state — every input reports through a
// callback prop — so a mis-wired handler silently applies the wrong filter (e.g.
// the max-price box driving discount). It also HIDES controls per collection
// (All Day has no owned-filter; Pinnacle relabels Player →
// Character and hides badges), which is real branching, not decoration.

afterEach(cleanup)

function makeProps(over: Record<string, any> = {}) {
  const cb = {
    onToggleFilters: vi.fn(),
    onPlayerChange: vi.fn(),
    onTierChange: vi.fn(),
    onMinDiscountChange: vi.fn(),
    onMaxPriceChange: vi.fn(),
    onSearchChange: vi.fn(),
    onSerialChange: vi.fn(),
    onSortChange: vi.fn(),
    onBadgeOnlyChange: vi.fn(),
    onVerifiedChange: vi.fn(),
    onAfterFeesChange: vi.fn(),
    onOwnedFilterChange: vi.fn(),
    onLeagueChange: vi.fn(),
    onCopyLink: vi.fn(),
  }
  const props: any = {
    isMobile: false, isPinnacle: false, isAllDay: false, isGolazos: false,
    accent: "#E03A2F", collectionSlug: "nba-top-shot",
    showFilters: true, playerInput: "", tierTab: "all", tabs: ["all", "rare", "legendary"],
    minDiscount: 0, maxPrice: 0, search: "", serialFilter: "all",
    sortBy: "discount", sortOptions: [{ value: "discount", label: "Best Discount" }, { value: "price", label: "Price" }],
    badgeOnly: false, showVerifiedOnly: false, afterFeesOnly: false, ownedFilter: "all", ownedCount: 0,
    leagueFilter: "all", copyLinkMsg: null,
    ...cb, ...over,
  }
  return { props, cb }
}

describe("SniperFilterBar — wiring (Top Shot desktop)", () => {
  it("routes each control to its own callback", () => {
    const { props, cb } = makeProps()
    render(<SniperFilterBar {...props} />)

    fireEvent.change(screen.getByPlaceholderText("e.g. LeBron"), { target: { value: "Curry" } })
    expect(cb.onPlayerChange).toHaveBeenCalledWith("Curry")

    fireEvent.change(screen.getByPlaceholderText("Search player, set, team…"), { target: { value: "finals" } })
    expect(cb.onSearchChange).toHaveBeenCalledWith("finals")

    fireEvent.click(screen.getByRole("button", { name: "legendary" }))
    expect(cb.onTierChange).toHaveBeenCalledWith("legendary")

    fireEvent.click(screen.getByRole("button", { name: /COPY LINK/i }))
    expect(cb.onCopyLink).toHaveBeenCalledTimes(1)
    // The control that could never save is gone, not relabelled somewhere else.
    expect(screen.queryByRole("button", { name: /SAVE SEARCH/i })).toBeNull()

    // sort select -> onSortChange with the SortOption value
    fireEvent.change(screen.getByDisplayValue("Best Discount"), { target: { value: "price" } })
    expect(cb.onSortChange).toHaveBeenCalledWith("price")

  })

  // REGRESSION GUARD (2026-08-01). The special-serial select used to live here
  // and was wired to onSerialChange, but it could not be satisfied on any
  // collection: Top Shot is served by the EDITION-level
  // get_topshot_sniper_deals (serial_number NULL on 200/200 rows live), and
  // All Day / Pinnacle / Golazos / UFC never had `serialFilter` passed to their
  // compute functions at all. It was removed rather than left lying to users.
  // If a real per-listing serial source is ever wired up, delete this test and
  // restore the select + its onSerialChange assertion.
  it("does NOT render the special-serial control (unsatisfiable — see route)", () => {
    const { props } = makeProps()
    render(<SniperFilterBar {...props} />)
    expect(screen.queryByDisplayValue("All serials")).toBeNull()
    expect(screen.queryByText("Special only")).toBeNull()
    expect(screen.queryByText("Jersey match")).toBeNull()
  })

  it("min-discount and badges-only are present for Top Shot and wired", () => {
    const { props, cb } = makeProps()
    render(<SniperFilterBar {...props} />)
    expect(screen.getByText("MIN DISC.")).toBeTruthy()
    const badges = screen.getByLabelText(/BADGES ONLY/i) ?? screen.getByText(/BADGES ONLY/i)
    fireEvent.click(badges as Element)
    expect(cb.onBadgeOnlyChange).toHaveBeenCalledWith(true)
  })
})

describe("SniperFilterBar — per-collection visibility", () => {
  // INVERTED 2026-10-15 (R127): All Day now has real FMV and the feed applies
  // minDiscount on its path, so MIN DISC. shows.
  // RE-PINNED 2026-10-26 (premise changed): All Day deals carry their edition's
  // badges (get_allday_listing_badges over badge_editions.set_play_tags), so
  // BADGES ONLY shows. "Hides badges" stays exercised by Pinnacle below, which
  // genuinely has none.
  it("All Day shows MIN DISC. and BADGES ONLY", () => {
    const { props } = makeProps({ isAllDay: true, collectionSlug: "nfl-all-day" })
    render(<SniperFilterBar {...props} />)
    expect(screen.getByText("MIN DISC.")).toBeTruthy()
    expect(screen.getByText(/BADGES ONLY/i)).toBeTruthy()
  })

  it("Pinnacle relabels Player -> Character (and placeholder) and hides badges", () => {
    const { props } = makeProps({ isPinnacle: true, collectionSlug: "disney-pinnacle" })
    render(<SniperFilterBar {...props} />)
    expect(screen.getByText("CHARACTER")).toBeTruthy()
    expect(screen.getByPlaceholderText("e.g. Grogu")).toBeTruthy()
    expect(screen.queryByText(/BADGES ONLY/i)).toBeNull()
  })

  it("shows the owned-filter select only when ownedCount>0 and not All Day", () => {
    const { props, cb } = makeProps({ ownedCount: 12 })
    render(<SniperFilterBar {...props} />)
    const owned = screen.getByDisplayValue("ALL")
    fireEvent.change(owned, { target: { value: "owned" } })
    expect(cb.onOwnedFilterChange).toHaveBeenCalledWith("owned")
  })
})

describe("SniperFilterBar — mobile", () => {
  it("collapses the primary filter row until showFilters, and the gear shows the active-filter count", () => {
    const { props } = makeProps({ isMobile: true, showFilters: false, minDiscount: 10, search: "x", maxPrice: 5 })
    render(<SniperFilterBar {...props} />)
    // primary row hidden -> no player input
    expect(screen.queryByPlaceholderText("e.g. LeBron")).toBeNull()
    // gear button shows the count of active filters (minDiscount, maxPrice, search = 3)
    expect(screen.getByText(/FILTERS \(3\)/)).toBeTruthy()
  })
})

// 2026-12-26 (phone design pass): wrapped, Top Shot's six tier tabs took two 44px rows on a
// phone and Pinnacle's fourteen variants 284px. The tabs are one sideways-scrolling group with
// FILTERS outside it (so it can never scroll off the screen); a long list is one select.
describe("SniperFilterBar — tier tabs on a phone (2026-12-26)", () => {
  const VARIANTS = ["all", "Standard", "Digital Display", "Golden", "Silver Sparkle", "Brushed Silver", "Luxe Marble", "Colored Enamel", "Apex"]

  it("a short list is one group of tabs, each saying whether it is pressed, with FILTERS outside the group", () => {
    const { props, cb } = makeProps({ isMobile: true, showFilters: false, tierTab: "rare" })
    render(<SniperFilterBar {...props} />)
    const group = screen.getByTestId("sniper-tier-tabs")
    expect(group.className).toBe("rpc-sn-tiers")
    expect(group.getAttribute("role")).toBe("group")
    expect(group.getAttribute("aria-label")).toBe("Tier")
    const tabs = Array.from(group.querySelectorAll("button"))
    expect(tabs.map((b) => b.textContent)).toEqual(["all", "rare", "legendary"])
    expect(tabs.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"])
    const toggle = screen.getByTestId("sniper-filters-toggle")
    expect(group.contains(toggle)).toBe(false)
    expect(toggle.parentElement).toBe(group.parentElement)
    expect(group.parentElement!.className).toContain("rpc-sn-tier-row")
    expect(toggle.className).toContain("rpc-sn-filters-toggle")
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByTestId("sniper-tier-select")).toBeNull()
    fireEvent.click(tabs[2])
    expect(cb.onTierChange).toHaveBeenCalledWith("legendary")
  })

  it("a long list is one select on a phone: every choice in it, and a pick reaches the same callback", () => {
    expect(VARIANTS.length).toBe(TIER_TABS_AS_SELECT_OVER + 1)
    const { props, cb } = makeProps({ isMobile: true, isPinnacle: true, collectionSlug: "disney-pinnacle", showFilters: false, tabs: VARIANTS, tierTab: "Golden" })
    render(<SniperFilterBar {...props} />)
    const select = screen.getByTestId("sniper-tier-select") as HTMLSelectElement
    expect(select.getAttribute("aria-label")).toBe("Variant")
    expect(select.value).toBe("Golden")
    expect(Array.from(select.options).map((o) => o.value)).toEqual(VARIANTS)
    expect(select.options[0].textContent).toBe("All variants")
    expect(screen.queryByTestId("sniper-tier-tabs")).toBeNull()
    expect(screen.queryByRole("button", { name: "Apex" })).toBeNull()
    // FILTERS still sits beside it.
    expect(screen.getByTestId("sniper-filters-toggle").parentElement).toBe(select.parentElement)
    fireEvent.change(select, { target: { value: "Apex" } })
    expect(cb.onTierChange).toHaveBeenCalledWith("Apex")
  })

  it("a list at the limit stays tabs on a phone, and a long list stays tabs on a desktop", () => {
    const atLimit = makeProps({ isMobile: true, showFilters: false, tabs: VARIANTS.slice(0, TIER_TABS_AS_SELECT_OVER) })
    const first = render(<SniperFilterBar {...atLimit.props} />)
    expect(first.queryByTestId("sniper-tier-select")).toBeNull()
    expect(first.getByTestId("sniper-tier-tabs").querySelectorAll("button").length).toBe(TIER_TABS_AS_SELECT_OVER)
    first.unmount()
    const desktop = makeProps({ isMobile: false, isPinnacle: true, collectionSlug: "disney-pinnacle", tabs: VARIANTS })
    const second = render(<SniperFilterBar {...desktop.props} />)
    expect(second.queryByTestId("sniper-tier-select")).toBeNull()
    expect(second.getByTestId("sniper-tier-tabs").querySelectorAll("button").length).toBe(VARIANTS.length)
    expect(second.queryByTestId("sniper-filters-toggle")).toBeNull()
  })
})

describe("DEALS AFTER FEES toggle (2026-10-03)", () => {
  it("renders checked when afterFeesOnly is on and reports the change", () => {
    const { props, cb } = makeProps({ afterFeesOnly: true })
    render(<SniperFilterBar {...props} />)
    const box = screen.getByLabelText(/DEALS AFTER FEES/i) as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)
    expect(cb.onAfterFeesChange).toHaveBeenCalledWith(false)
  })
})
