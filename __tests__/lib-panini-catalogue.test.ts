import { describe, it, expect } from "vitest"
import {
  NO_FILTER, buildCatalogue, filterProducts, filterQuery, isFiltered, leagueMatches, locateInCatalogue, paniniSeasonOf,
  paniniShortName, parseFilter, productNeighbours, scopedTabHref, seasonRank, sortLeagues, sortProducts, toCatalogue,
  type CatalogueBoard, type CatalogueRow,
} from "@/lib/panini/catalogue"

/**
 * The Panini catalogue behind the browse sheet, the products gallery and the "more like this" links (2026-12-24).
 * Held here: a search for one league never returns another whose name contains it; an unplaced product is never given
 * a league; an unknown price is never ranked as $0; a page that spans products is not said to sit in one.
 */

const row = (slug: string, name: string, over: Partial<CatalogueRow> = {}): CatalogueRow => ({
  slug, name, sport: null, editions: 10, sets: 2, fmv_total_usd: 100, listed_editions: 5, sales_30d: 1, sales_30d_volume_usd: 5, cover_path: null, product_set_ids: [], ...over,
})
const league = (slug: string, name: string, category: string, volume: number | null, heading: "leagues" | "entertainment" = "leagues") => ({
  slug, name, heading, category, products: 1, editions: 10, sales_30d: 1, sales_30d_volume_usd: volume, first_season: "2021", last_season: "2024-25",
})
const board: CatalogueBoard = {
  properties: [league("nba", "NBA", "Basketball", 700), league("wnba", "WNBA", "Basketball", 900), league("bad-eggs", "Bad Eggs", "Entertainment", null, "entertainment"), league("golf", "Golf", "Golf", 9999)],
  productProperty: { "nba-21": "nba", "nba-24": "nba", "nba-hoops": "nba", "wnba-24": "wnba", eggs: "bad-eggs", ghost: "not-a-league" },
}
const rows = [
  row("nba-21", "2021 Panini Blockchain NBA Packs Prizm Entertainment", { editions: 50, product_set_ids: [155] }),
  row("nba-24", "2024-25 Panini NFT Prizm Basketball", { editions: 90, sales_30d: 40, product_set_ids: [2120, 2121], cover_path: "a/b.png" }),
  row("nba-hoops", "2023-24 Panini NFT Hoops Basketball", { fmv_total_usd: null }),
  row("wnba-24", "2024 Panini NFT Prizm WNBA"),
  row("eggs", "2026 Panini NFT Bad Eggs - The Teams of New Yolk City"),
  row("ghost", "Mystery drop"),
]
const cat = buildCatalogue(rows, board)
const slugs = (l: { slug: string }[]) => l.map((x) => x.slug)

describe("names and seasons", () => {
  it("shortens to what sets a product apart, and never to nothing", () => {
    expect(paniniShortName("2024-25 Panini NFT Prizm Basketball")).toBe("Prizm Basketball")
    expect(paniniShortName("2021 Panini Blockchain NBA Packs Prizm Entertainment")).toBe("NBA Packs Prizm")
    expect(paniniShortName("2021-22 Panini Foot FR Sticker NFT Packs")).toBe("Foot FR Sticker NFT Packs")
    expect(paniniShortName("Mystery drop")).toBe("Mystery drop")
    expect(paniniShortName("2021 Panini NFT")).not.toBe("")
  })
  it("reads and orders seasons", () => {
    expect(paniniSeasonOf("2024-25 Panini NFT Prizm")).toBe("2024-25")
    expect(paniniSeasonOf("Mystery drop")).toBeNull()
    expect(["2025", null, "2024-25", "2024"].sort((a, b) => seasonRank(a) - seasonRank(b))).toEqual([null, "2024", "2024-25", "2025"])
  })
})

describe("buildCatalogue", () => {
  it("places products by the board only, and drops a league with no product", () => {
    expect(cat.products.find((p) => p.slug === "ghost")!.league).toBeNull()
    expect(slugs(cat.leagues)).toEqual(["wnba", "nba", "bad-eggs"]) // 30-day dollars; golf has none
    expect(cat.leagues.find((l) => l.slug === "nba")!.products).toBe(3)
  })
  it("without the board every product survives, ungrouped", () => {
    const c = buildCatalogue(rows, null)
    expect(c.leagues).toEqual([])
    expect(c.products).toHaveLength(rows.length)
    expect(c.products.every((p) => p.league === null)).toBe(true)
  })
  it("league order: unknown dollars last, ties keep the registry's order", () => {
    expect(slugs(sortLeagues([{ slug: "a", volume30: null }, { slug: "b", volume30: 5 }, { slug: "c", volume30: null }]))).toEqual(["b", "a", "c"])
  })
})

describe("search, filters and sorts", () => {
  const find = (q: string) => slugs(filterProducts(cat, { ...NO_FILTER, q })).sort()
  it("nba never returns the WNBA; every word must match", () => {
    expect(find("nba")).toEqual(["nba-21", "nba-24", "nba-hoops"])
    expect(find("wnba")).toEqual(["wnba-24"])
    expect(find("NBA prizm 2024")).toEqual(["nba-24"])
    expect(find("prizm")).toEqual(["nba-21", "nba-24", "wnba-24"])
    expect(find("prizm hockey")).toEqual([])
    expect(leagueMatches(cat.leagues.find((l) => l.slug === "wnba")!, "nba")).toBe(false)
    expect(leagueMatches(cat.leagues.find((l) => l.slug === "nba")!, "nb")).toBe(true)
    expect(leagueMatches(cat.leagues[0], "  ")).toBe(false)
  })
  it("filters combine", () => {
    expect(slugs(filterProducts(cat, { ...NO_FILTER, league: "nba", line: "Prizm" }))).toEqual(["nba-24", "nba-21"])
    expect(slugs(filterProducts(cat, { ...NO_FILTER, season: "2024" }))).toEqual(["wnba-24"])
  })
  it("sorting by value puts an unpriced product last, never as $0 above a priced one", () => {
    const s = slugs(sortProducts(cat.products, "value"))
    expect(s[s.length - 1]).toBe("nba-hoops")
    expect(slugs(sortProducts(cat.products, "sales"))[0]).toBe("nba-24")
    expect(slugs(sortProducts(cat.products, "newest"))[0]).toBe("eggs")
  })
  it("the address carries the picks both ways; an unknown sort is the default", () => {
    const f = { q: "prizm", league: "nba", line: "Donruss Optic", season: "2024-25", sort: "sales" as const }
    expect(parseFilter(filterQuery(f))).toEqual(f)
    expect(filterQuery(NO_FILTER)).toBe("")
    expect(parseFilter("?sort=bogus").sort).toBe("newest")
    expect(isFiltered(NO_FILTER)).toBe(false)
    expect(isFiltered({ ...NO_FILTER, sort: "name" })).toBe(true)
  })
})

describe("neighbours and location", () => {
  it("a product links its line's seasons, oldest first, and the league's other products", () => {
    const n = productNeighbours(cat.products, "nba-24")
    expect(slugs(n.seasons)).toEqual(["nba-21", "nba-24"])
    expect(slugs(n.league)).toEqual(["nba-hoops", "nba-21"])
    expect(productNeighbours(cat.products, "wnba-24")).toEqual({ seasons: [], league: [], line: { name: "Prizm", products: 3 } })
    expect(productNeighbours(cat.products, "ghost")).toEqual({ seasons: [], league: [], line: null })
    expect(productNeighbours(cat.products, "nope")).toEqual({ seasons: [], league: [], line: null })
    expect(productNeighbours(cat.products, "nba-hoops").line).toBeNull() // the only Hoops product: no line page
  })
  it("names where a page sits, and says nothing for one that spans products", () => {
    const at = (p: string, s = "") => locateInCatalogue(p, s, cat)
    const nowhere = { league: null, product: null }
    expect(at("/panini-blockchain/product/nba-24")).toEqual({ league: "nba", product: "nba-24" })
    expect(at("/panini-blockchain/property/nba")).toEqual({ league: "nba", product: null })
    expect(at("/panini-blockchain/edition/packcard-2121_1_2_3")).toEqual({ league: "nba", product: "nba-24" })
    expect(at("/panini-blockchain/set/p2120-base-prizms-gold")).toEqual({ league: "nba", product: "nba-24" })
    expect(at("/panini-blockchain/market", "?property=wnba")).toEqual({ league: "wnba", product: null })
    expect(at("/panini-blockchain/market", "?property=made-up")).toEqual(nowhere)
    // The Market tab names a product by slug, the Sets tab by its set id.
    const first = cat.products.find((p) => p.setIds.length > 0)!
    expect(at("/panini-blockchain/market", `?product=${first.slug}`)).toEqual({ league: first.league, product: first.slug })
    expect(at("/panini-blockchain/sets", `?product=${first.setIds[0]}`)).toEqual({ league: first.league, product: first.slug })
    expect(at("/panini-blockchain/market", "?product=made-up")).toEqual(nowhere)
    expect(at("/panini-blockchain/set/base-prizms-gold")).toEqual(nowhere)
    expect(at("/panini-blockchain/player/lebron-james")).toEqual(nowhere)
    expect(at("/panini-blockchain/product/%E0%A4%A")).toEqual(nowhere)
    expect(locateInCatalogue("/panini-blockchain/product/nba-24", "", null)).toEqual(nowhere)
  })
  it("tab links carry the scope", () => {
    expect(scopedTabHref("panini-blockchain", "sniper", "nba")).toBe("/panini-blockchain/sniper?property=nba")
    expect(scopedTabHref("panini-blockchain", "market", "")).toBe("/panini-blockchain/market")
  })
})

describe("toCatalogue", () => {
  it("round-trips the route's answer; an error body, an empty list or a malformed row is a failed read", () => {
    expect(toCatalogue(JSON.parse(JSON.stringify(cat)))).toEqual(cat)
    for (const bad of [null, [], {}, { error: "x" }, { leagues: [], products: [] }, { leagues: [{}], products: cat.products }, { leagues: [], products: [{ slug: "a", name: "b" }] }]) {
      expect(toCatalogue(bad)).toBeNull()
    }
  })
})
