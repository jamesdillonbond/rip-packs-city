// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react"

// /insights/gacha client. Pins: every figure is labelled as Courtyard's, never an RPC price or a confidence word;
// a failed SERVER read says it failed rather than "no packs"; sorting and category filters work locally; the
// odds drill-down renders the bands and the showcase cards from the API, and a failed drill-down read says it
// failed instead of rendering a pack with no odds; a null figure renders "—", never a number.

import GachaClient from "@/app/insights/gacha/GachaClient"
import type { GachaMachineDetail, GachaRow } from "@/lib/insights/gacha-board"

const row = (over: Partial<GachaRow> = {}): GachaRow => ({
  platform: "courtyard",
  machine_id: "dragon-pack-1000",
  title: "Dragon Pack 1000",
  category: "pokemon",
  category_title: "Pokémon",
  tier: "Legendary",
  price_usd: 1000,
  stated_ev_usd: 960,
  buyback_ratio: 0.846,
  stated_ev_pct: 0.96,
  sellback_return_pct: 0.8122,
  sellback_cost_per_pull: 187.84,
  ev_low: 700,
  ev_high: 1400,
  stated_ev_within_bands: true,
  chance_at_price_low: 20,
  chance_at_price_high: 20,
  typical_min: 500,
  typical_max: 900,
  pulls_24h: 1234,
  pulls_30d: 30000,
  spend_24h_usd: 1_234_000,
  spend_30d_usd: 30_000_000,
  out_of_stock: false,
  low_stock: false,
  source_url: "https://courtyard.io/vending-machine/dragon-pack-1000",
  top_card_fmv_usd: 25000,
  cards_shown: 12,
  cards_gone_7d: 1,
  terms_changes_7d: 2,
  last_seen_at: "2026-12-14T01:00:00Z",
  ...over,
} as GachaRow)

const cheap = row({
  machine_id: "starter-25",
  title: "Starter Pack 25",
  category: "sports",
  category_title: "Sports",
  tier: null,
  price_usd: 25,
  stated_ev_usd: 25,
  stated_ev_pct: 1,
  sellback_return_pct: 0.846,
  sellback_cost_per_pull: 3.85,
  chance_at_price_low: 30,
  chance_at_price_high: 50,
  typical_min: null,
  typical_max: null,
  pulls_24h: null,
  low_stock: true,
  source_url: "https://courtyard.io/vending-machine/starter-25",
})

const detail = (over: Partial<GachaMachineDetail> = {}): GachaMachineDetail => ({
  row: row(),
  bands: [
    { min: 100, max: 999, pct: 80 },
    { min: 1000, max: 5000, pct: 19.5 },
    { min: 5000, max: 50000, pct: 0.5 },
  ],
  cards: [
    { collectible_id: "CY_PSA_1", grader: "PSA", cert: "15234315", title: "Charizard 1999", platform_fmv_usd: 25000, listed: true, last_seen_at: null },
    { collectible_id: "CY_PSA_2", grader: null, cert: null, title: null, platform_fmv_usd: null, listed: true, last_seen_at: null },
  ],
  gone: [{ collectible_id: "CY_BGS_3", grader: "BGS", cert: "999", title: "Lugia", platform_fmv_usd: 4000, listed: false, last_seen_at: null }],
  ...over,
})

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0)
    return 0
  })
  window.history.replaceState(null, "", "/insights/gacha")
  // jsdom has no scrollIntoView; the drill-down scrolls to itself once it loads
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const rowTitles = (c: HTMLElement) => [...c.querySelectorAll("tbody tr td:first-child a")].map((a) => a.textContent)

describe("GachaClient", () => {
  it("renders every pack with Courtyard's own figures and the summary", () => {
    const { container } = render(<GachaClient initialRows={[row(), cheap]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    const text = container.textContent ?? ""
    expect(text).toContain("Dragon Pack 1000")
    expect(text).toContain("$1,000")
    expect(text).toContain("81.2%")
    expect(text).toContain("−$188 a pull")
    expect(text).toContain("30–50%")
    expect(text).toContain("low stock")
    expect(text).toContain("Packs tracked")
    expect(text).toContain("a 90% offer less its 6% fee")
    expect(text).toContain("PT.")
    const links = [...container.querySelectorAll('a[href^="https://courtyard.io"]')]
    expect(links.length).toBe(2)
    for (const a of links) expect(a.getAttribute("rel")).toContain("nofollow")
    // no RPC price and no confidence vocabulary on the board
    expect(text).not.toMatch(/\bFMV\b|confidence|HIGH|MEDIUM/)
  })

  it("renders a null figure as a dash, never a number", () => {
    const { container } = render(<GachaClient initialRows={[cheap]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    const cells = [...container.querySelectorAll("tbody tr td")].map((td) => td.textContent)
    expect(cells).toContain("—")
  })

  it("says a failed server read failed — never 'no pack' — and shows no clock", () => {
    const { container } = render(<GachaClient initialRows={[]} initialFailed initialFetchedAt={null} />)
    const text = container.textContent ?? ""
    expect(text).toContain("Couldn't load the machines just now")
    expect(text).not.toContain("No Courtyard pack")
    expect(text).not.toContain("Packs tracked")
    expect(text).toContain("the read did not complete")
  })

  it("sorts locally and filters by category", () => {
    const { container, getByRole } = render(<GachaClient initialRows={[row(), cheap]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    expect(rowTitles(container)[0]).toBe("Starter Pack 25") // best sell-back first
    fireEvent.click(getByRole("tab", { name: "Cheapest" }))
    expect(rowTitles(container)).toEqual(["Starter Pack 25", "Dragon Pack 1000"])
    fireEvent.click(getByRole("tab", { name: "Most ripped today" }))
    expect(rowTitles(container)[0]).toBe("Dragon Pack 1000")
    fireEvent.click(getByRole("button", { name: "Pokémon" }))
    expect(rowTitles(container)).toEqual(["Dragon Pack 1000"])
    fireEvent.click(getByRole("button", { name: "All" }))
    expect(rowTitles(container).length).toBe(2)
  })

  it("opens a pack's odds bands and showcase cards from the API", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ machine: detail() }))
    const { container, getAllByRole } = render(<GachaClient initialRows={[row()]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    fireEvent.click(getAllByRole("button", { name: "Odds" })[0])
    expect(container.textContent).toContain("Reading the odds")
    await waitFor(() => expect(container.textContent).toContain("Courtyard's odds bands"))
    expect(String(fetchMock.mock.calls[0][0])).toContain("machine=dragon-pack-1000")
    const text = container.textContent ?? ""
    expect(text).toContain("above price")
    expect(text).toContain("0.50%")
    expect(text).toContain("Charizard 1999")
    expect(text).toContain("PSA 15234315")
    expect(text).toContain("CY_PSA_2")
    expect(text).toContain("Left the showcase")
    expect(text).toContain("changed this pack's odds or values 2 times")
  })

  it("a pack with no published bands says so instead of drawing an empty table", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ machine: detail({ bands: [], cards: [], gone: [], row: row({ terms_changes_7d: 1, ev_low: null }) }) }))
    const { container, getAllByRole } = render(<GachaClient initialRows={[row()]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    fireEvent.click(getAllByRole("button", { name: "Odds" })[0])
    await waitFor(() => expect(container.textContent).toContain("Courtyard publishes no odds for this pack"))
    expect(container.textContent).toContain("1 time in the last 7 days")
  })

  it("a failed odds read says it failed, never renders a pack without odds", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "unavailable" }, 503))
    const { container, getAllByRole } = render(<GachaClient initialRows={[row()]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    fireEvent.click(getAllByRole("button", { name: "Odds" })[0])
    await waitFor(() => expect(container.textContent).toContain("Couldn't read that pack's odds just now"))
    expect(container.textContent).not.toContain("publishes no odds")
  })

  it("pre-selects a category and opens a machine from the page URL", async () => {
    window.history.replaceState(null, "", "/insights/gacha?category=SPORTS&machine=dragon-pack-1000")
    fetchMock.mockResolvedValue(jsonResponse({ machine: detail() }))
    const { container } = render(<GachaClient initialRows={[row(), cheap]} initialFetchedAt="2026-12-14T01:30:00Z" />)
    await waitFor(() => expect(container.textContent).toContain("Courtyard's odds bands"))
    await waitFor(() => expect(rowTitles(container)).toEqual(["Starter Pack 25"]))
    expect(container.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Sports")
  })
})
