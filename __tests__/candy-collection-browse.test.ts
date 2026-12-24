import { describe, it, expect, vi } from "vitest"
import {
  CANDY_BROWSE_DEFAULT,
  browseEntries,
  candyBrowseHref,
  candyNeighbours,
  comicIssue,
  filterCollections,
  lineOptions,
  matchesQuery,
  readBrowseParams,
  toCandyCollectionIndex,
  writeBrowseParams,
  yearFamily,
  yearOptions,
  type CandyBrowseState,
} from "@/lib/candy/collection-browse"
import { readCandyCollectionIndex } from "@/lib/candy/collection-index"
import { CANDY_UPCOMING_DROPS, candyUpcomingDrop } from "@/lib/candy/upcoming-drops"

// 2026-12-24 — browsing Candy's ~390 collections. The names below are real ones from the catalogue that day.

const NOW = Date.parse("2026-12-24T16:00:00Z")
const slugOf = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-")
type Raw = Record<string, unknown>
const row = (name: string, brand: string | null, line: string | null, over: Raw = {}): Raw => ({
  name, set_slug: slugOf(name), brand, line, cards: 100, editions: 5, priced: 2, listed: 1, lowest_ask_usd: 5, sales_90d: 0,
  volume_90d_usd: null, last_sale_at: null, collector_held: 90, candy_held: 5, discovered_at: "2026-11-08T21:59:24Z", cover: "https://arweave.net/" + "a".repeat(43), ...over,
})
const RAW = {
  computed_at: "2026-12-24T15:50:00Z",
  without_cards: 11,
  brands: [
    { slug: "mlb", name: "MLB", heading: "leagues" },
    { slug: "nascar", name: "NASCAR", heading: "leagues" },
    { slug: "dc", name: "DC", heading: "entertainment" },
  ],
  collections: [
    row("2026 MLB Postseason ICONs", "mlb", "ICONs", { cards: 11063, collector_held: 0, candy_held: 10051, lowest_ask_usd: null, discovered_at: "2026-12-24T09:12:00Z" }),
    row("2026 MLB All-Star Game ICONs", "mlb", "ICONs", { sales_90d: 1722, lowest_ask_usd: 0.46 }),
    row("2026 MLB Gold Series ICONs - Candy Digital", "mlb", "ICONs", { sales_90d: 103, lowest_ask_usd: 30.59 }),
    row("2024 MLB All-Star ICONs", "mlb", "ICONs", { sales_90d: 12, lowest_ask_usd: 0.2 }),
    row("2021 All-Star ICONs", "mlb", "ICONs", { sales_90d: 3 }),
    row("2024 Hall of Fame Gems", "mlb", "Gems", { sales_90d: 41 }),
    row("2023 Tickets", "mlb", "Rewards and commemoratives"),
    row("2023 Tickets", "nascar", null),
    row("Absolute Batman (2024-) #1", "dc", "Comics", { sales_90d: 20, lowest_ask_usd: 9.25 }),
    row("Absolute Batman (2024-) #10", "dc", "Comics", { sales_90d: 9, lowest_ask_usd: null }),
    row("Absolute Batman (2024-) #2", "dc", "Comics", { sales_90d: 9, lowest_ask_usd: 12 }),
    row("Batman (2016-) #159: Ashcan Special Edition", "dc", "Comics"),
    row("Batman (2016-) #159", "dc", "Comics"),
    row("Batman (2025-) #1", "dc", "Comics", { lowest_ask_usd: null }),
    row("Aquaman #59 (Multiverse Edition)", "dc", "Comics"),
    row("The Bat Cowl Collection", "dc", "Bat Cowls", { lowest_ask_usd: 153 }),
  ],
}
const INDEX = toCandyCollectionIndex(RAW, NOW)!
const item = (name: string) => INDEX.items.find((i) => i.name === name)!
const view = (over: Partial<CandyBrowseState> = {}): CandyBrowseState => ({ ...CANDY_BROWSE_DEFAULT, ...over })
const names = (over: Partial<CandyBrowseState>, held: Set<string> | null = null) => filterCollections(INDEX, view(over), held).map((i) => i.name)

describe("toCandyCollectionIndex", () => {
  it("a payload that is not the index is a failed read (null), never an empty catalogue", () => {
    for (const bad of [null, undefined, [], "x", {}, { collections: [] }, { brands: [], collections: [] }, { ...RAW, collections: [{ name: "no slug" }] }]) {
      expect(toCandyCollectionIndex(bad, NOW)).toBeNull()
    }
  })
  it("no confirmed ask is null, never 0", () => {
    expect(item("Absolute Batman (2024-) #10").ask).toBeNull()
    expect(toCandyCollectionIndex({ ...RAW, collections: [row("X", "mlb", null, { lowest_ask_usd: 0 })] }, NOW)!.items[0].ask).toBeNull()
  })
  it("counts cards, not the sealed packs the chain's collection size includes", () => {
    expect(item("2026 MLB Postseason ICONs").cards).toBe(10051)
    // before the first census walk the chain's own size stands in
    expect(toCandyCollectionIndex({ ...RAW, collections: [row("X", "mlb", null, { cards: 77, collector_held: null, candy_held: null })] }, NOW)!.items[0].cards).toBe(77)
  })
  it("unsold needs the census to say so: every card with Candy, and at least one", () => {
    expect(INDEX.items.filter((i) => i.unsold).map((i) => i.name)).toEqual(["2026 MLB Postseason ICONs"])
    const of = (c: unknown, h: unknown) => toCandyCollectionIndex({ ...RAW, collections: [row("X", "mlb", null, { collector_held: c, candy_held: h })] }, NOW)!.items[0].unsold
    expect(of(0, 5)).toBe(true)
    expect(of(1, 5)).toBe(false)
    expect(of(null, null)).toBe(false) // not walked yet is not "unsold"
    expect(of(0, 0)).toBe(false)
  })
  it("new means found on chain in the last 30 days, not loaded with the first catalogue", () => {
    expect(INDEX.items.filter((i) => i.fresh).map((i) => i.name)).toEqual(["2026 MLB Postseason ICONs"])
    expect(toCandyCollectionIndex(RAW, NOW + 40 * 86_400_000)!.items.some((i) => i.fresh)).toBe(false)
    expect(toCandyCollectionIndex(RAW, Date.parse("2026-11-12T00:00:00Z"))!.items.find((i) => i.name === "2021 All-Star ICONs")!.fresh).toBe(false)
  })
  it("drops the publisher's signature from a name, and two brands sharing a slug keep separate keys", () => {
    expect(INDEX.items.some((i) => i.name === "2026 MLB Gold Series ICONs")).toBe(true)
    const t = INDEX.items.filter((i) => i.slug === "2023-tickets")
    expect(t.map((i) => i.key)).toEqual(["mlb/2023-tickets", "nascar/2023-tickets"])
  })
})

describe("what the names say", () => {
  it("reads a comic's run, issue and variant; (2025) and (2025-) are one run", () => {
    expect(comicIssue("Batman (2011-2016) #3")).toMatchObject({ run: "batman|2011", issue: 3, variant: null })
    expect(comicIssue("Batman (2016-) #159: Ashcan Special Edition")).toMatchObject({ issue: 159, variant: "Ashcan Special Edition" })
    expect(comicIssue("Absolute Martian Manhunter (2025) #1")!.run).toBe(comicIssue("Absolute Martian Manhunter (2025-) #2")!.run)
    expect(comicIssue("Batman #428: Robin Lives! (2023) #1")!.title).toBe("Batman #428: Robin Lives!")
  })
  it("a name with no run stays on its own", () => {
    for (const n of ["Aquaman #59 (Multiverse Edition)", "Dark Crisis on Infinite Earths #1 (2022)", "All-Star Superman", "2024 MLB All-Star ICONs"]) expect(comicIssue(n)).toBeNull()
  })
  it("the same product in other seasons shares a family; different products do not", () => {
    const k = yearFamily("2021 All-Star ICONs")
    expect([yearFamily("2024 MLB All-Star ICONs"), yearFamily("2025 All-Star ICONS"), yearFamily("2026 MLB All-Star Game ICONs")]).toEqual([k, k, k])
    expect(yearFamily("2022 All-Star Tricons")).not.toBe(k)
    expect(yearFamily("The Bat Cowl Collection")).toBeNull()
  })
})

describe("candyNeighbours", () => {
  it("walks a comic by issue number, not by text (#2 comes before #10)", () => {
    const n = candyNeighbours(INDEX, "absolute-batman-2024-2")!
    expect(n.hops.map((h) => h.label)).toEqual(["#1", "#2", "#10"])
    expect([n.prev!.name, n.next!.name]).toEqual(["Absolute Batman (2024-) #1", "Absolute Batman (2024-) #10"])
    expect([n.position, n.total, n.within, n.hopsLabel]).toEqual([2, 3, "Absolute Batman (2024)", "Issues"])
    expect(n.hops.filter((h) => h.current)).toHaveLength(1)
  })
  it("walks a line newest first and offers the other years", () => {
    const n = candyNeighbours(INDEX, "2024-mlb-all-star-icons")!
    expect([n.hopsLabel, n.hops.map((h) => h.label)]).toEqual(["Other years", ["2021", "2024", "2026"]])
    expect([n.prev!.name, n.next!.name]).toEqual(["2026 MLB Gold Series ICONs", "2021 All-Star ICONs"])
    expect(candyNeighbours(INDEX, "2026-mlb-postseason-icons")!.prev).toBeNull()
    expect(candyNeighbours(INDEX, "2021-all-star-icons")!.next).toBeNull()
  })
  it("the rail never repeats the page itself or a hop already offered", () => {
    const n = candyNeighbours(INDEX, "2024-mlb-all-star-icons")!
    expect(n.more.map((i) => i.name)).toEqual(["2026 MLB Gold Series ICONs", "2026 MLB Postseason ICONs"])
  })
  it("says nothing for an unknown slug or one two brands share", () => {
    expect(candyNeighbours(INDEX, "nope")).toBeNull()
    expect(candyNeighbours(INDEX, "2023-tickets")).toBeNull()
  })
})

describe("filter, group, sort", () => {
  it("search needs every word, reads brand and line, and #1 is not #10", () => {
    expect(names({ q: "absolute batman #1" })).toEqual(["Absolute Batman (2024-) #1"])
    expect(names({ q: "nascar tickets" })).toEqual(["2023 Tickets"])
    expect(names({ q: "ALL-STAR 2024" })).toEqual(["2024 MLB All-Star ICONs"])
    expect(names({ q: "zzz" })).toEqual([])
    expect(matchesQuery(INDEX.items[0], "MLB", "   ")).toBe(true)
  })
  it("for sale means a confirmed ask; yours means held, and an unknown wallet holds nothing", () => {
    expect(names({ sale: true })).not.toContain("Batman (2025-) #1")
    expect(names({ brand: "dc", mine: true }, new Set(["dc/the-bat-cowl-collection"]))).toEqual(["The Bat Cowl Collection"])
    expect(names({ mine: true }, null)).toEqual([])
  })
  it("folds a comic's issues into one entry with the lowest ask and the summed sales", () => {
    const e = browseEntries(INDEX.items.filter((i) => i.brand === "dc"), "active")
    const ab = e.find((x) => x.title === "Absolute Batman (2024)")!
    expect([ab.items.map((i) => comicIssue(i.name)!.issue), ab.ask, ab.sales]).toEqual([[1, 2, 10], 9.25, 38])
    expect(e[0]).toBe(ab)
    // Same title, different first year: two comics.
    expect(e.map((x) => x.title)).toContain("Batman (2016)")
    expect(e.map((x) => x.title)).toContain("Batman (2025-) #1")
    expect(e.reduce((n, x) => n + x.items.length, 0)).toBe(INDEX.items.filter((i) => i.brand === "dc").length)
  })
  it("no ask sorts last under Lowest ask, never first as if it were free", () => {
    const asks = browseEntries(INDEX.items, "cheap").map((e) => e.ask)
    const firstNull = asks.indexOf(null)
    expect(firstNull).toBeGreaterThan(0)
    expect(asks.slice(firstNull).every((a) => a === null)).toBe(true)
    expect(asks.slice(0, firstNull)).toEqual([...asks.slice(0, firstNull)].sort((a, b) => a! - b!))
  })
  it("newest leads with a set found this month", () => {
    expect(browseEntries(INDEX.items, "new")[0].title).toBe("2026 MLB Postseason ICONs")
  })
  it("lines and seasons are offered only where there is a choice", () => {
    expect(lineOptions(INDEX.items, "dc").map((l) => l.line)).toEqual(["Comics", "Bat Cowls"])
    expect(lineOptions(INDEX.items, "")).toEqual([])
    expect(lineOptions(INDEX.items, "nascar")).toEqual([])
    expect(yearOptions(INDEX.items, "mlb")).toEqual(["2026", "2024", "2023", "2021"])
    expect(yearOptions(INDEX.items, "dc")).toEqual([])
  })
})

describe("the address keeps the view", () => {
  it("round-trips, and the default view has a clean address", () => {
    const s = view({ brand: "dc", line: "Comics", q: "batman", sort: "cheap", sale: true, mine: true })
    expect(readBrowseParams(writeBrowseParams(s), INDEX)).toEqual(s)
    expect(writeBrowseParams(CANDY_BROWSE_DEFAULT)).toBe("")
    expect(candyBrowseHref("candy-mlb", { brand: "mlb", line: "ICONs" })).toBe("/candy-mlb/browse?brand=mlb&line=ICONs")
  })
  it("a value the catalogue does not have falls back instead of emptying the page", () => {
    expect(readBrowseParams("?brand=nfl&line=Comics&year=1999&sort=x", INDEX)).toEqual(CANDY_BROWSE_DEFAULT)
    expect(readBrowseParams("?brand=mlb&line=Comics", INDEX)).toEqual(view({ brand: "mlb" }))
  })
  it("a brand page cannot be steered to another brand, and does not repeat its own in the address", () => {
    expect(readBrowseParams("?brand=mlb", INDEX, "dc").brand).toBe("dc")
    expect(writeBrowseParams(view({ brand: "dc", q: "x" }), "dc")).toBe("?q=x")
  })
})

describe("the read and the drop notes", () => {
  it("an error, a throw or a strange payload is ok:false", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const db = (r: unknown) => ({ rpc: () => Promise.resolve(r) })
      expect(await readCandyCollectionIndex(db({ data: null, error: { message: "timeout" } }))).toEqual({ ok: false, index: null })
      expect(await readCandyCollectionIndex(db({ data: { nope: 1 }, error: null }))).toEqual({ ok: false, index: null })
      expect(await readCandyCollectionIndex({ rpc: () => Promise.reject(new Error("net")) })).toEqual({ ok: false, index: null })
      const good = await readCandyCollectionIndex(db({ data: RAW, error: null }))
      expect(good.ok && good.index.items.length).toBe(RAW.collections.length)
    } finally {
      quiet.mockRestore()
    }
  })
  it("every drop note names a Candy source and the day it was read", () => {
    for (const d of Object.values(CANDY_UPCOMING_DROPS)) {
      expect(d.sourceUrl).toMatch(/^https:\/\/([a-z]+\.)?candy\.io\//)
      expect(d.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(d.facts.length).toBeGreaterThan(0)
    }
    expect(candyUpcomingDrop("constructor")).toBeNull()
  })
})
