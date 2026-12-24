// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderToString } from "react-dom/server"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"
import type React from "react"

/** The products index gallery (2026-12-24): links in the served HTML, picks in the address, an honest miss. */

vi.mock("next/link", () => ({ default: ({ children, prefetch: _p, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...rest}>{children}</a> }))

import PaniniProductGallery from "@/components/panini/PaniniProductGallery"
import Shelf from "@/components/ui/Shelf"
import { galleryGroups } from "@/components/entity/PaniniProductIndex"
import { buildCatalogue } from "@/lib/panini/catalogue"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

const league = (slug: string, name: string, volume: number) => ({ slug, name, heading: "leagues" as const, category: name, products: 1, editions: 10, sales_30d: 1, sales_30d_volume_usd: volume, first_season: "2021", last_season: "2024-25" })
const row = (slug: string, name: string) => ({ slug, name, sport: "Basketball", editions: 10, sets: 1, fmv_total_usd: null, listed_editions: 1, sales_30d: 0 })
const rows = [row("nba-21", "2021 Panini NFT Prizm Basketball"), row("nba-24", "2024-25 Panini NFT Select Basketball"), row("wnba-24", "2024 Panini NFT Prizm WNBA")]
const cat = buildCatalogue(rows, { properties: [league("nba", "NBA", 5), league("wnba", "WNBA", 9)], productProperty: { "nba-21": "nba", "nba-24": "nba", "wnba-24": "wnba" } })
const ui = <PaniniProductGallery collection="panini-blockchain" catalogue={cat} groups={galleryGroups(cat, rows)}><div data-testid="above">newest</div></PaniniProductGallery>
const tiles = (el: ParentNode) => [...el.querySelectorAll('a[href*="/product/"]')].map((a) => a.getAttribute("href")!.split("/").pop())

beforeEach(() => { window.history.replaceState(null, "", "/panini-blockchain/product"); vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe("PaniniProductGallery", () => {
  it("serves every product link in the HTML, whatever the address asks for", () => {
    window.history.replaceState(null, "", "/panini-blockchain/product?property=wnba")
    const html = renderToString(ui)
    for (const r of rows) expect(html).toContain(`/panini-blockchain/product/${r.slug}`)
  })
  it("shows no $0 for a product with no FMV", () => {
    render(ui)
    fireEvent.click(screen.getByRole("button", { name: "NBA · 2" }))
    expect(screen.getByTestId("panini-gallery-results").textContent).not.toContain("$")
  })
  it("a league pick leaves only that league, reaches the address, and clears", () => {
    const { container } = render(ui)
    expect(screen.getByTestId("above")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "NBA · 2" }))
    expect(tiles(screen.getByTestId("panini-gallery-results"))).toEqual(["nba-24", "nba-21"])
    expect(screen.queryByTestId("above")).toBeNull()
    vi.advanceTimersByTime(300)
    expect(window.location.search).toBe("?property=nba")
    // Only lines that exist inside the league are offered.
    expect([...container.querySelectorAll('select[aria-label="Line"] option')].map((o) => o.getAttribute("value"))).toEqual(["", "Prizm", "Select"])
    fireEvent.click(screen.getByRole("button", { name: "Clear" }))
    vi.advanceTimersByTime(300)
    expect(window.location.search).toBe("")
    expect(screen.queryByTestId("panini-gallery-results")).toBeNull()
  })
  it("switching league drops a line that league does not have, instead of showing nothing", () => {
    render(ui)
    fireEvent.change(screen.getByRole("combobox", { name: "Line" }), { target: { value: "Select" } })
    fireEvent.click(screen.getByRole("button", { name: "WNBA · 1" }))
    expect(tiles(screen.getByTestId("panini-gallery-results"))).toEqual(["wnba-24"])
  })
  it("opens on the picks in the address; an unknown league is ignored, not an empty page", () => {
    window.history.replaceState(null, "", "/panini-blockchain/product?property=wnba")
    const a = render(ui)
    expect(tiles(screen.getByTestId("panini-gallery-results"))).toEqual(["wnba-24"])
    a.unmount()
    window.history.replaceState(null, "", "/panini-blockchain/product?property=cricket")
    render(ui)
    expect(screen.queryByTestId("panini-gallery-results")).toBeNull()
    expect(screen.queryByTestId("panini-gallery-none")).toBeNull()
  })
  it("a search with no match says which list it looked in", () => {
    render(ui)
    fireEvent.change(screen.getByTestId("panini-gallery-search"), { target: { value: "hockey" } })
    expect(screen.getByTestId("panini-gallery-none").textContent).toContain("None of the 3 products")
  })
})

describe("Shelf", () => {
  it("is a focusable, named region and offers arrows only when it scrolls, dead at each end", () => {
    const { container } = render(<Shelf label="NBA products"><a href="#a">a</a></Shelf>)
    const region = screen.getByRole("region", { name: "NBA products" })
    expect(region.getAttribute("tabindex")).toBe("0")
    expect(container.querySelector("button")).toBeNull()
    Object.defineProperty(region, "scrollWidth", { value: 900, configurable: true })
    Object.defineProperty(region, "clientWidth", { value: 300, configurable: true })
    fireEvent.scroll(region)
    expect((screen.getByRole("button", { name: /back/, hidden: true }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: /forward/ }))
    region.scrollLeft = 600
    fireEvent.scroll(region)
    expect((screen.getByRole("button", { name: /forward/, hidden: true }) as HTMLButtonElement).disabled).toBe(true)
  })
})
