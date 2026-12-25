// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor, within } from "@testing-library/react"
import type React from "react"

/**
 * The browse bar and sheet on every Panini page (2026-12-24). Held: a failed list says so and is never "no products";
 * the bar names a place only when the page has one; leagues drill to products and back; the word "property" never
 * renders; the sheet closes on Escape and gives focus back.
 */

const nav = vi.hoisted(() => ({ path: "/panini-blockchain/overview", search: "" }))
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useSearchParams: () => new URLSearchParams(nav.search) }))
vi.mock("next/link", () => ({ default: ({ children, prefetch: _p, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...rest}>{children}</a> }))

import PaniniBrowse from "@/components/panini/PaniniBrowse"
import { PANINI_SCOPE_EVENT } from "@/lib/panini/scope"
import { resetCatalogueCache } from "@/lib/panini/catalogue-client"
import { buildCatalogue } from "@/lib/panini/catalogue"

const league = (slug: string, name: string, volume: number, heading: "leagues" | "entertainment") => ({ slug, name, heading, category: name, products: 1, editions: 10, sales_30d: 1, sales_30d_volume_usd: volume, first_season: "2021", last_season: "2024-25" })
const row = (slug: string, name: string, ids: number[]) => ({ slug, name, editions: 10, sets: 1, fmv_total_usd: 1, listed_editions: 1, sales_30d: 0, product_set_ids: ids, cover_path: "a/b.png" })
const cat = buildCatalogue(
  [row("nba-21", "2021 Panini NFT Prizm Basketball", [155]), row("nba-24", "2024-25 Panini NFT Prizm Basketball", [2120]), row("stones", "2026 Panini NFT Prizm The Rolling Stones", [2130])],
  { properties: [league("nba", "NBA", 5, "leagues"), league("rolling-stones", "The Rolling Stones", 9, "entertainment")], productProperty: { "nba-21": "nba", "nba-24": "nba", stones: "rolling-stones" } },
)

let answer: () => Response
const calls = () => (globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length
beforeEach(() => {
  resetCatalogueCache()
  nav.path = "/panini-blockchain/overview"
  window.history.replaceState(null, "", "/panini-blockchain/overview")
  answer = () => new Response(JSON.stringify(cat), { status: 200, headers: { "content-type": "application/json" } })
  vi.stubGlobal("fetch", vi.fn(async () => answer()))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const bar = () => screen.getByTestId("panini-browse-open")
const openSheet = () => { bar().focus(); fireEvent.click(bar()) }

describe("PaniniBrowse", () => {
  it("fetches nothing until opened on a page with no place, then lists leagues and brands under their headings", async () => {
    render(<PaniniBrowse collection="panini-blockchain" />)
    expect(calls()).toBe(0)
    openSheet()
    const nba = await screen.findByTestId("panini-browse-league-nba")
    expect(nba.textContent).toContain("2 products")
    const sheet = screen.getByTestId("panini-browse-sheet")
    expect(sheet.textContent).toContain("Leagues")
    expect(sheet.textContent).toContain("Entertainment")
    expect(screen.getByTestId("panini-browse-all").textContent).toContain("3 products")
    // 2026-12-24: a line with two or more products has its own page, in the sheet and in what you type.
    const lines = () => [...screen.getByTestId("panini-browse-lines").querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])
    expect(lines()).toEqual([["Prizm · 3", "/panini-blockchain/line/prizm"]])
    fireEvent.change(screen.getByTestId("panini-browse-search"), { target: { value: "priz" } })
    expect(lines()).toHaveLength(1)
    expect(sheet.textContent).not.toMatch(/propert/i)
  })

  it("on a line page the bar names the line", async () => {
    nav.path = "/panini-blockchain/line/prizm"
    render(<PaniniBrowse collection="panini-blockchain" />)
    await waitFor(() => expect(bar().textContent).toContain("Prizm · every league"))
  })

  it("a product no league places yet is listed under Other, not left out", async () => {
    const more = buildCatalogue([row("combat", "2026 Panini NFT Combat Anthology Fight", [2459]), row("nba-24", "2024-25 Panini NFT Prizm Basketball", [2120])], { properties: [league("nba", "NBA", 5, "leagues")], productProperty: { "nba-24": "nba" } })
    answer = () => new Response(JSON.stringify(more), { status: 200, headers: { "content-type": "application/json" } })
    render(<PaniniBrowse collection="panini-blockchain" />)
    openSheet()
    await screen.findByTestId("panini-browse-league-nba")
    expect(within(screen.getByTestId("panini-browse-products")).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/panini-blockchain/product/combat"])
  })

  it("drills into a league, newest first, with its filtered tabs, and back out", async () => {
    render(<PaniniBrowse collection="panini-blockchain" />)
    openSheet()
    fireEvent.click(await screen.findByTestId("panini-browse-league-nba"))
    const rows = within(screen.getByTestId("panini-browse-products")).getAllByRole("link")
    expect(rows.map((a) => a.getAttribute("href"))).toEqual(["/panini-blockchain/product/nba-24", "/panini-blockchain/product/nba-21"])
    expect(screen.getByRole("link", { name: "Sniper, NBA only" }).getAttribute("href")).toBe("/panini-blockchain/sniper?property=nba")
    expect(screen.getByTestId("panini-browse-sheet").textContent).not.toMatch(/propert/i)
    fireEvent.click(screen.getByTestId("panini-browse-back"))
    expect(screen.getByTestId("panini-browse-league-rolling-stones")).toBeTruthy()
  })

  it("names the place on a product page, opens at its league and marks the product you are on", async () => {
    nav.path = "/panini-blockchain/product/nba-24"
    render(<PaniniBrowse collection="panini-blockchain" />)
    await waitFor(() => expect(bar().textContent).toContain("NBA › 2024-25 Prizm Basketball"))
    openSheet()
    const here = within(screen.getByTestId("panini-browse-products")).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page")
    expect(here.map((a) => a.getAttribute("href"))).toEqual(["/panini-blockchain/product/nba-24"])
    expect(calls()).toBe(1) // one request a visit
  })

  it("typing searches everything, and a miss names what was typed", async () => {
    render(<PaniniBrowse collection="panini-blockchain" />)
    openSheet()
    await screen.findByTestId("panini-browse-league-nba")
    const box = screen.getByTestId("panini-browse-search")
    fireEvent.change(box, { target: { value: "stones" } })
    expect(within(screen.getByTestId("panini-browse-products")).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/panini-blockchain/product/stones"])
    fireEvent.change(box, { target: { value: "hockey" } })
    expect(screen.getByTestId("panini-browse-none").textContent).toContain("hockey")
  })

  it("a failed list says it couldn't load and links the products page — never 'no product'; reopening retries", async () => {
    answer = () => new Response(JSON.stringify({ error: "x" }), { status: 503, headers: { "content-type": "application/json" } })
    render(<PaniniBrowse collection="panini-blockchain" />)
    openSheet()
    const failed = await screen.findByTestId("panini-browse-failed")
    expect(failed.textContent).toMatch(/couldn.t load/)
    expect(failed.querySelector("a")!.getAttribute("href")).toBe("/panini-blockchain/product")
    expect(screen.queryByTestId("panini-browse-none")).toBeNull()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(screen.queryByTestId("panini-browse-sheet")).toBeNull()
    expect(document.activeElement).toBe(bar())
    answer = () => new Response(JSON.stringify(cat), { status: 200, headers: { "content-type": "application/json" } })
    openSheet()
    expect(await screen.findByTestId("panini-browse-league-nba")).toBeTruthy()
  })

  it("a same-tab link that changes the address is announced, so the bar and the tab's filters re-read it", async () => {
    answer = () => new Response(JSON.stringify(cat), { status: 200, headers: { "content-type": "application/json" } })
    nav.path = "/panini-blockchain/packs"
    window.history.replaceState(null, "", "/panini-blockchain/packs?property=nba")
    nav.search = "property=nba"
    const { rerender } = render(<PaniniBrowse collection="panini-blockchain" />)
    await waitFor(() => expect(bar().textContent).toContain("NBA"))
    // The router renders with the new parameters first; the address follows, with no popstate.
    nav.search = ""
    window.history.pushState(null, "", "/panini-blockchain/packs")
    const heard = vi.fn()
    window.addEventListener(PANINI_SCOPE_EVENT, heard)
    rerender(<PaniniBrowse collection="panini-blockchain" />)
    await waitFor(() => expect(heard).toHaveBeenCalled())
    window.removeEventListener(PANINI_SCOPE_EVENT, heard)
    await waitFor(() => expect(bar().textContent).not.toContain("NBA"))
    window.history.replaceState(null, "", "/")
  })

  it("a tap outside closes the sheet; a tap inside does not", async () => {
    answer = () => new Response(JSON.stringify(cat), { status: 200, headers: { "content-type": "application/json" } })
    render(<PaniniBrowse collection="panini-blockchain" />)
    openSheet()
    const sheet = screen.getByTestId("panini-browse-sheet")
    fireEvent.click(sheet)
    expect(screen.queryByTestId("panini-browse-sheet")).toBeTruthy()
    fireEvent.click(sheet.parentElement!)
    expect(screen.queryByTestId("panini-browse-sheet")).toBeNull()
  })

  it("is not drawn on the products page, which is the same list full size", () => {
    nav.path = "/panini-blockchain/product"
    const { container } = render(<PaniniBrowse collection="panini-blockchain" />)
    expect(container.innerHTML).toBe("")
  })
})
