// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { buildCatalogue, type CatalogueBoard, type CatalogueRow } from "@/lib/panini/catalogue"
import { findPaniniLine, lineByLeague, lineSlug, paniniLineSlugsOf, paniniLines } from "@/lib/panini/lines"
import PaniniLineBody from "@/components/entity/PaniniLineBody"

/**
 * One Panini line across leagues (/panini-blockchain/line/<slug>, 2026-12-24). Held here: a line with one product has
 * no page; the sitemap lists exactly the lines that have one; a product with no league is listed, never placed; an
 * unknown dollar figure is not $0.
 */
const row = (slug: string, name: string, over: Partial<CatalogueRow> = {}): CatalogueRow => ({
  slug, name, sport: null, editions: 10, sets: 2, fmv_total_usd: 100, listed_editions: 5, sales_30d: 1, sales_30d_volume_usd: null, cover_path: null, product_set_ids: [], ...over,
})
const league = (slug: string, name: string, volume: number) => ({
  slug, name, heading: "leagues" as const, category: "Basketball", products: 1, editions: 10, sales_30d: 1, sales_30d_volume_usd: volume, first_season: "2021", last_season: "2025",
})
const board: CatalogueBoard = { properties: [league("nba", "NBA", 5), league("wnba", "WNBA", 9)], productProperty: { "nba-21": "nba", "nba-24": "nba", "wnba-24": "wnba", hoops: "nba" } }
const rows = [
  row("nba-21", "2021-22 Panini NFT Prizm Basketball", { sales_30d_volume_usd: 7 }),
  row("nba-24", "2024-25 Panini NFT Prizm Basketball"),
  row("wnba-24", "2024 Panini NFT Prizm WNBA"),
  row("odd", "2026 Panini NFT Prizm Cricket"),
  row("hoops", "2023-24 Panini NFT Hoops Basketball"),
]
const cat = buildCatalogue(rows, board)
afterEach(() => { cleanup() })

describe("Panini lines", () => {
  it("a line needs two products, and the sitemap rule is the page's rule", () => {
    expect(paniniLines(cat).map((l) => l.slug)).toEqual(["prizm"])
    expect(paniniLineSlugsOf(rows)).toEqual(["prizm"])
    expect(paniniLineSlugsOf([{ name: null }, {}])).toEqual([])
    expect(findPaniniLine(cat, "hoops")).toBeNull()
    expect(lineSlug("Donruss Optic")).toBe("donruss-optic")
  })
  it("adds up what is known, and names no dollars when none are", () => {
    expect(findPaniniLine(cat, "prizm")).toMatchObject({ editions: 40, sales30: 4, volume30: 7, seasons: "2021-22 to 2026" })
    expect(findPaniniLine(buildCatalogue(rows.slice(1, 4), board), "prizm")!.volume30).toBeNull()
  })
  it("groups by league, busiest first, newest season first; an unplaced product comes last on its own", () => {
    const g = lineByLeague(cat, findPaniniLine(cat, "prizm")!)
    expect(g.map((x) => [x.league?.slug ?? null, x.products.map((p) => p.slug)])).toEqual([["wnba", ["wnba-24"]], ["nba", ["nba-24", "nba-21"]], [null, ["odd"]]])
  })
  it("renders every product once, with its league linked", () => {
    const line = findPaniniLine(cat, "prizm")!
    const c = render(<PaniniLineBody collection="panini-blockchain" collectionLabel="Panini" line={line} groups={lineByLeague(cat, line)} lines={paniniLines(cat)} />).container
    expect(c.querySelector("h1")!.textContent).toBe("Panini Prizm cards")
    const products = [...c.querySelectorAll('a[href^="/panini-blockchain/product/"]')].map((a) => a.getAttribute("href")!.split("/").pop())
    expect(products.sort()).toEqual(["nba-21", "nba-24", "odd", "wnba-24"])
    expect(c.querySelector('[data-testid="panini-line-group-nba"] h2 a')!.getAttribute("href")).toBe("/panini-blockchain/property/nba")
    expect(c.querySelector('[data-testid="panini-line-strip"] [aria-current="page"]')!.textContent).toBe("Prizm · 4")
    expect(c.textContent).not.toMatch(/propert/i)
  })
})
