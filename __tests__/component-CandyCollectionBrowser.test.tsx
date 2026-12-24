// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { renderToStaticMarkup } from "react-dom/server"
import CandyCollectionBrowser from "@/components/candy/CandyCollectionBrowser"
import CandyCollectionDirectory from "@/components/candy/CandyCollectionDirectory"
import { CandyBrowseStripView } from "@/components/candy/CandyBrowseStrip"
import { CandyCollectionNavView, CandyMoreInLineView, CandyNotOnSaleNote } from "@/components/candy/CandyCollectionNav"
import { ownerKeyStorageFor } from "@/lib/owner-key"
import { candyNeighbours, toCandyCollectionIndex } from "@/lib/candy/collection-browse"

const WALLET = "14tn1KqkqXK3TQWYuPAc3oYEcB5C2vyyUqFFpCoKTrzP"
const slugOf = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-")
const row = (name: string, brand: string, line: string | null, over: Record<string, unknown> = {}) => ({
  name, set_slug: slugOf(name), brand, line, cards: 100, editions: 5, listed: 3, lowest_ask_usd: 5, sales_90d: 2, collector_held: 90, candy_held: 5,
  discovered_at: "2026-11-08T00:00:00Z", cover: "https://arweave.net/" + "b".repeat(43), ...over,
})
const INDEX = toCandyCollectionIndex({
  computed_at: null,
  without_cards: 0,
  brands: [{ slug: "mlb", name: "MLB", heading: "leagues" }, { slug: "dc", name: "DC", heading: "entertainment" }, { slug: "wwe", name: "WWE", heading: "leagues" }],
  collections: [
    row("2026 MLB Postseason ICONs", "mlb", "ICONs", { collector_held: 0, candy_held: 40, lowest_ask_usd: null, sales_90d: 0, discovered_at: new Date(Date.now() - 86_400_000).toISOString() }),
    row("2026 MLB Award Winners", "mlb", "Rewards", { collector_held: 0, candy_held: 6, lowest_ask_usd: null, sales_90d: 0, cover: null }),
    ...Array.from({ length: 30 }, (_, i) => row(`${2021 + (i % 5)} Set ${i} ICONs`, "mlb", "ICONs", { sales_90d: 100 - i })),
    row("Absolute Batman (2024-) #1", "dc", "Comics"),
    row("Absolute Batman (2024-) #2", "dc", "Comics", { lowest_ask_usd: null }),
    row("2022 Undertaker Collection", "wwe", null),
  ],
})!

const fetchMock = vi.fn()
const progress = (rows: unknown[]) => new Response(JSON.stringify({ collections_total: 396, collections: rows }), { status: 200, headers: { "content-type": "application/json" } })
const show = (fixedBrand?: string) =>
  render(<CandyCollectionBrowser collection="candy-mlb" brands={INDEX.brands} items={fixedBrand ? INDEX.items.filter((i) => i.brand === fixedBrand) : INDEX.items} fixedBrand={fixedBrand} />)
const tiles = () => screen.getByTestId("candy-browser-grid").querySelectorAll("[data-entry]")

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }))
  vi.stubGlobal("fetch", fetchMock)
  localStorage.clear()
  window.history.replaceState(null, "", "/candy-mlb/browse")
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("CandyCollectionBrowser", () => {
  it("the server render carries real links before any script runs", () => {
    const html = renderToStaticMarkup(<CandyCollectionBrowser collection="candy-mlb" brands={INDEX.brands} items={INDEX.items} />)
    expect(html.match(/href="\/candy-mlb\/set\//g)!.length).toBeGreaterThanOrEqual(24)
  })
  it("shows 24 tiles, then more on request", () => {
    show()
    expect(tiles()).toHaveLength(24)
    fireEvent.click(screen.getByTestId("candy-browser-more"))
    expect(tiles()).toHaveLength(34)
    expect(screen.queryByTestId("candy-browser-more")).toBeNull()
  })
  it("search narrows, writes the address, and Clear restores both", () => {
    show()
    fireEvent.change(screen.getByTestId("candy-browser-search"), { target: { value: "undertaker" } })
    expect(tiles()).toHaveLength(1)
    expect(window.location.search).toBe("?q=undertaker")
    fireEvent.click(screen.getByTestId("candy-browser-clear"))
    expect(window.location.search).toBe("")
    expect(tiles()).toHaveLength(24)
    fireEvent.change(screen.getByTestId("candy-browser-search"), { target: { value: "qqq" } })
    expect(screen.getByTestId("candy-browser-empty").textContent).toContain("qqq")
  })
  it("arrives on the view in the address", () => {
    window.history.replaceState(null, "", "/candy-mlb/browse?brand=dc")
    show()
    expect(screen.getByRole("button", { name: "DC 2" }).getAttribute("aria-pressed")).toBe("true")
    expect(tiles()).toHaveLength(1)
  })
  it("a comic opens in place to its issues, each a link; an issue with no ask says so", () => {
    window.history.replaceState(null, "", "/candy-mlb/browse?brand=dc")
    show()
    const run = screen.getByTestId("candy-browser-run")
    expect(run.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(run)
    const issues = screen.getByTestId("candy-browser-issues")
    expect(within(issues).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/candy-mlb/set/absolute-batman-2024-1", "/candy-mlb/set/absolute-batman-2024-2"])
    expect(issues.textContent).toContain("No ask")
    expect(issues.textContent).not.toContain("$0")
    fireEvent.click(within(issues).getByRole("button", { name: "Close" }))
    expect(screen.queryByTestId("candy-browser-issues")).toBeNull()
  })
  it("picking a brand drops the other brand's line", () => {
    window.history.replaceState(null, "", "/candy-mlb/browse?brand=mlb&line=ICONs")
    show()
    fireEvent.click(screen.getByRole("button", { name: "WWE 1" }))
    expect(window.location.search).toBe("?brand=wwe")
    expect(tiles()).toHaveLength(1)
  })
  it("Back restores how many tiles were open", () => {
    window.history.replaceState({ rpcCandyBrowse: { shown: 48, key: "mlb/2021-set-25-icons" } }, "", "/candy-mlb/browse")
    show()
    expect(tiles()).toHaveLength(34)
  })
  it("a new, unsold set leads the page and never shows a price", () => {
    show()
    const n = screen.getByTestId("candy-browser-new")
    expect(n.textContent).toContain("2026 MLB Postseason ICONs")
    expect(n.textContent).toContain("Not on sale yet")
    expect(n.textContent).not.toContain("$")
  })
  it("with a Candy wallet: what is held, and the Yours filter", async () => {
    localStorage.setItem(ownerKeyStorageFor("solana"), WALLET)
    fetchMock.mockImplementation(async () => progress([{ name: "x", set_slug: "2022-undertaker-collection", brand: "wwe", brand_name: "WWE", editions: 5, owned_editions: 3, cards: 4 }]))
    show()
    const mine = await screen.findByTestId("candy-browser-mine")
    expect(String(fetchMock.mock.calls[0][0])).toContain(encodeURIComponent(WALLET))
    fireEvent.click(mine)
    expect(tiles()).toHaveLength(1)
    expect(tiles()[0].textContent).toContain("You hold 3 of 5")
  })
  it("a failed holdings read says so and never reads as holding nothing", async () => {
    localStorage.setItem(ownerKeyStorageFor("solana"), WALLET)
    window.history.replaceState(null, "", "/candy-mlb/browse?mine=1")
    fetchMock.mockImplementation(async () => new Response("{}", { status: 503 }))
    show()
    await waitFor(() => expect(screen.getByTestId("candy-browser-count").textContent).toContain("Couldn’t load which of these you hold"))
    expect(tiles()).toHaveLength(24)
    expect(document.body.textContent).not.toContain("You hold")
  })
  it("a Flow wallet on the device is never sent to a Candy read", async () => {
    localStorage.setItem("rpc_owner_key", "0xbd94cade097e50ac")
    show()
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("candy-collections-progress"))).toBe(false)
  })
  it("a brand page has no brand row, and a small brand has no search box", () => {
    show("dc")
    expect(screen.queryByTestId("candy-browser-brands")).toBeNull()
    expect(screen.queryByTestId("candy-browser-search")).toBeNull()
    cleanup()
    show("mlb")
    expect(screen.getByTestId("candy-browser-search")).toBeTruthy()
  })
  it("a cover that fails, or is missing, says No image", () => {
    show()
    const img = tiles()[0].querySelector("img")!
    fireEvent.error(img)
    expect(tiles()[0].textContent).toContain("No image")
  })
})

describe("the pieces around it", () => {
  it("the directory links every collection once", () => {
    const { container } = render(<CandyCollectionDirectory collection="candy-mlb" brands={INDEX.brands} items={INDEX.items} />)
    expect(container.querySelectorAll("a")).toHaveLength(INDEX.items.length)
    expect(container.querySelector("details")!.hasAttribute("open")).toBe(false)
  })
  it("the strip keeps the link on a failed read and claims no count", () => {
    const { container } = render(<CandyBrowseStripView collection="candy-mlb" index={null} />)
    expect(container.querySelector('a[href="/candy-mlb/browse"]')).toBeTruthy()
    expect(container.textContent).not.toMatch(/\d/)
    cleanup()
    render(<CandyBrowseStripView collection="candy-mlb" index={INDEX} />)
    expect(screen.getByTestId("candy-browse-strip").textContent).toContain(`Browse ${INDEX.items.length} Candy collections`)
  })
  it("a set page steps, hops, and goes back to its own line", () => {
    render(<CandyCollectionNavView collection="candy-mlb" n={candyNeighbours(INDEX, "absolute-batman-2024-1")!} />)
    expect(screen.queryByTestId("candy-nav-prev")).toBeNull()
    expect(screen.getByTestId("candy-nav-next").getAttribute("href")).toBe("/candy-mlb/set/absolute-batman-2024-2")
    expect(screen.getByTestId("candy-nav-hops").querySelector('[aria-current="page"]')!.textContent).toBe("#1")
    expect(screen.getByTestId("candy-nav-browse").getAttribute("href")).toBe("/candy-mlb/browse?brand=dc&line=Comics")
  })
  it("links the set's live asks by the name its cards carry, and only when there are any", () => {
    render(<CandyCollectionNavView collection="candy-mlb" n={candyNeighbours(INDEX, "absolute-batman-2024-1")!} setName="Absolute Batman (2024-) #1" />)
    expect(screen.getByTestId("candy-nav-asks").getAttribute("href")).toBe("/candy-mlb/market?set=Absolute%20Batman%20(2024-)%20%231")
    cleanup()
    const n = candyNeighbours(INDEX, "2026-mlb-postseason-icons")!
    render(<CandyCollectionNavView collection="candy-mlb" n={{ ...n, item: { ...n.item, listed: 0 } }} setName="x" />)
    expect(screen.queryByTestId("candy-nav-asks")).toBeNull()
  })
  it("the not-on-sale note shows only while Candy holds every card, with its source", () => {
    const { container, rerender } = render(<CandyNotOnSaleNote n={candyNeighbours(INDEX, "2026-mlb-postseason-icons")!} />)
    expect(container.textContent).toContain("in the new year")
    expect(container.querySelector("a")!.getAttribute("href")).toContain("blog.candy.io")
    rerender(<CandyNotOnSaleNote n={candyNeighbours(INDEX, "2026-mlb-award-winners")!} />)
    expect(container.textContent).toContain("Not on sale yet")
    expect(container.querySelector("a")).toBeNull()
    const n = candyNeighbours(INDEX, "2026-mlb-postseason-icons")!
    rerender(<CandyNotOnSaleNote n={{ ...n, item: { ...n.item, unsold: false } }} />)
    expect(container.innerHTML).toBe("")
  })
  it("the rail renders nothing when the line has no one else", () => {
    const { container } = render(<CandyMoreInLineView collection="candy-mlb" n={candyNeighbours(INDEX, "2022-undertaker-collection")!} />)
    expect(container.innerHTML).toBe("")
  })
})
