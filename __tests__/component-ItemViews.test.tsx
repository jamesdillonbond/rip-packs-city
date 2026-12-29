import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { ReactElement } from "react"

// 2026-11-28: item-grain views (MFL, BALLERZ). Pinned: a failed read says it failed and shows
// no number; an empty read says what empty means; a Player is priced only with ≥ 3 comparable
// sales; units are Players / Clubs / Packs / Ballerz, never Moments.

const reads = {
  overview: vi.fn(),
  sales: vi.fn(),
  ladder: vi.fn(),
  item: vi.fn(),
  ballerz: vi.fn(),
  facets: vi.fn(),
  summary: vi.fn(),
  board: vi.fn(),
  team: vi.fn(),
  held: vi.fn(),
  clubs: vi.fn(),
  opening: vi.fn(),
  packReturns: vi.fn(),
  fresh: vi.fn(),
  resale: vi.fn(),
  published: true,
  freshRows: [] as unknown[],
  pulls: vi.fn(),
  search: vi.fn(),
  listStatus: vi.fn(),
  listQuery: vi.fn(),
  listReadAt: null as string | null,
  squads: vi.fn(),
  listBoard: vi.fn(),
  age: vi.fn(),
  holder: vi.fn(),
  pool: vi.fn(),
  catalog: vi.fn(),
  risers: vi.fn(),
  change: vi.fn(),
  mult: vi.fn(),
  freshByAge: [] as unknown[],
  rarity: vi.fn(),
  similar: vi.fn(),
  owner: vi.fn(),
  buyers: vi.fn(),
  turn: vi.fn(),
}
// Streetball reads the chain (lib/flow-items/streetball.ts); no network in a unit test.
const streetball = vi.hoisted(() => ({ summary: vi.fn() }))
vi.mock("@/lib/flow-items/streetball", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/streetball")>()
  return { ...actual, readStreetballSummary: (...a: unknown[]) => streetball.summary(...a) }
})
// 2026-12-24: the Clubs / Pack type readers have their own suite (component-MflBrowse).
const browse = vi.hoisted(() => ({ types: vi.fn(), packType: vi.fn(), clubs: vi.fn(), clubSales: vi.fn(), move: vi.fn() }))
vi.mock("@/lib/flow-items/mfl-browse", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/mfl-browse")>()
  return {
    ...actual,
    readMflPackTypes: (...a: unknown[]) => browse.types(...a),
    readMflPackTypeForPack: (...a: unknown[]) => browse.packType(...a),
    readMflClubs: (...a: unknown[]) => browse.clubs(...a),
    readLastClubSales: (...a: unknown[]) => browse.clubSales(...a),
    readClubMove: (...a: unknown[]) => browse.move(...a),
  }
})
// 2026-12-26: the Market's team filter reads its header through the kept reader.
vi.mock("@/lib/flow-items/ballerz-team", () => ({ readBallerzTeamKept: (...a: unknown[]) => reads.team(...a) }))
// 2026-12-26: the Market's listings panel reads through lib/flow-items/mfl-listings-kept.ts, which
// keeps the answer for the panel's two unfiltered views. The keep has its own suite
// (lib-flow-items-mfl-listings-kept); here the panel's two reads run for every render, so each
// test below sets what the database answers and nothing carries over from the test before it.
// `reads.listReadAt` stands for a kept answer's time.
vi.mock("@/lib/flow-items/mfl-listings-kept", () => ({
  readMflListings: async (q: { minOverall: number | null; maxOverall: number | null; maxAge: number | null }) => {
    reads.listQuery(q)
    const status = await reads.listStatus()
    const board = status.ok && status.value.walkIsRecent ? await reads.listBoard({ minOverall: q.minOverall, maxOverall: q.maxOverall, maxAge: q.maxAge, limit: 50 }) : null
    return { status, board, readAt: reads.listReadAt }
  },
}))
vi.mock("@/lib/flow-items/read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/read")>()
  return {
    ...actual,
    readItemOverview: (...a: unknown[]) => reads.overview(...a),
    readSales: (...a: unknown[]) => reads.sales(...a),
    readCompLadder: (...a: unknown[]) => reads.ladder(...a),
    readPlayerComps: async (...a: unknown[]) => {
      const r = await reads.ladder(...a)
      return r?.ok ? { ok: true, value: { all: r.value, fresh: reads.freshRows, nonFresh: r.value, freshByAge: reads.freshByAge } } : r
    },
    readFreshPlayers: (...a: unknown[]) => reads.fresh(...a),
    readPackResale: (...a: unknown[]) => reads.resale(...a),
    readRecentPulls: (...a: unknown[]) => reads.pulls(...a),
    searchItems: (...a: unknown[]) => reads.search(...a),
    readListingsStatus: (...a: unknown[]) => reads.listStatus(...a),
    readMflSquadBoard: (...a: unknown[]) => reads.squads(...a),
    readListingBoard: (...a: unknown[]) => reads.listBoard(...a),
    readPlayerAge: (...a: unknown[]) => reads.age(...a),
    readMflPlayerHolder: (...a: unknown[]) => reads.holder(...a),
    readMflUnpulledPool: (...a: unknown[]) => reads.pool(...a),
    readMflPlayerCatalog: (...a: unknown[]) => reads.catalog(...a),
    readMflRatingRisers: (...a: unknown[]) => reads.risers(...a),
    readMflPlayerRatingChange: (...a: unknown[]) => reads.change(...a),
    readMflAgeMultipliers: (...a: unknown[]) => reads.mult(...a),
    readMflRatingRarity: (...a: unknown[]) => reads.rarity(...a),
    readMflSimilarListings: (...a: unknown[]) => reads.similar(...a),
    readMflClubOwner: (...a: unknown[]) => reads.owner(...a),
    readMflTopBuyers: (...a: unknown[]) => reads.buyers(...a),
    readMflLastAgeTurn: (...a: unknown[]) => reads.turn(...a),
    readItem: (...a: unknown[]) => reads.item(...a),
    readBallerz: (...a: unknown[]) => reads.ballerz(...a),
    readBallerzFacets: (...a: unknown[]) => reads.facets(...a),
    readBallerzSummary: (...a: unknown[]) => reads.summary(...a),
    readHeldBallerTemplates: (...a: unknown[]) => reads.held(...a),
    readBallerzHolderBoard: (...a: unknown[]) => reads.board(...a),
    readBallerAsks: async () => ({ ok: true, value: [] }),
    readClubLadder: (...a: unknown[]) => reads.clubs(...a),
    readPackOpening: (...a: unknown[]) => reads.opening(...a),
    readPackReturns: (...a: unknown[]) => reads.packReturns(...a),
    get PACK_RETURNS_PUBLISHED() { return reads.published },
  }
})

import { ItemDetail, ItemMarket, ItemOverview } from "@/components/item-collection/ItemViews"
import { getCollection } from "@/lib/collections"

const mfl = getCollection("mfl")!
const ballerz = getCollection("ballerz")!
const sale = { kind: "player", nft_id: 93952, price_usd: 29, venue: "dapper_storefront_v1", is_primary: false, sold_at: new Date().toISOString(), overall_at_sale: 81, positions_at_sale: ["CB", "LB"], division_at_sale: null, buyer_address: "0x1", seller_address: "0x2", transaction_hash: "abc", name: "Satoshi Miyoshi", image_url: null }
const ladderRow = { overall: 81, position_group: "DEF", sales: 4, median_usd: 29, p25_usd: 25, p75_usd: 35, last_sale_at: "2026-11-28", mean_usd: 31, p10_usd: 20, p90_usd: 40 }

async function html(el: Promise<ReactElement | null>) {
  const e = await el
  return e ? renderToStaticMarkup(e) : ""
}

beforeEach(() => {
  streetball.summary.mockReset()
  streetball.summary.mockResolvedValue({ ok: false, error: "no chain in tests" })
  reads.overview.mockResolvedValue({ ok: true, value: { days: 30, byKind: { player: { sales: 10, volume_usd: 200, buyers: 7, primary_sales: 0, primary_volume_usd: 0, last_sale_at: "2026-11-28", mean_usd: 31, p10_usd: 20, p90_usd: 40 } }, buyers: 7, lastSaleAt: "2026-11-28", firstSaleAt: "2025-12-29" } })
  reads.sales.mockResolvedValue({ ok: true, value: { rows: [sale], total: 1 } })
  reads.ladder.mockResolvedValue({ ok: true, value: [ladderRow] })
  reads.item.mockResolvedValue({ ok: true, value: { kind: "player", nft_id: 93952, name: "Satoshi Miyoshi", image_url: null, traits: { overall: "81", positions: "CB, LB" }, overall: 81, positions: ["CB", "LB"], division: null, holder_address: "0x1", holder_checked_at: null, traits_read_at: null } })
  reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
  reads.summary.mockResolvedValue({ ok: true, value: { sales: { n: 0, transfers: 0, first_at: null, last_at: null, median_usd: null, max_usd: null, volume_usd: null }, top_rated: [] } })
  reads.team.mockReset().mockResolvedValue({ ok: true, value: null })
  reads.held.mockReset().mockResolvedValue({ ok: true, value: new Set<number>() })
  reads.board.mockResolvedValue({ ok: true, value: { total: 9902, located: 0, holders: 0, system_held: 0, evm_held: 0, evm_wallets: 0, oldest_check: null, newest_check: null, top: [] } })
  reads.clubs.mockResolvedValue({ ok: true, value: [] })
  reads.opening.mockResolvedValue({ ok: true, value: null })
  reads.packReturns.mockResolvedValue({ ok: true, value: [] })
  reads.published = true
  reads.freshRows = []
  reads.fresh.mockResolvedValue({ ok: true, value: new Set<number>() })
  reads.resale.mockResolvedValue({ ok: true, value: [] })
  reads.pulls.mockResolvedValue({ ok: true, value: { pulls: [], openings: 0 } })
  reads.listStatus.mockResolvedValue({ ok: true, value: { walkFinishedAt: null, walkIsRecent: false, open: null, openWithAge: null } })
  reads.listBoard.mockReset()
  reads.listBoard.mockResolvedValue({ ok: true, value: { rows: [], matched: 0 } })
  reads.listQuery.mockReset()
  reads.listReadAt = null
  reads.age.mockResolvedValue({ ok: true, value: null })
  reads.holder.mockResolvedValue({ ok: false, error: "not mocked" })
  reads.pool.mockResolvedValue({ ok: true, value: null })
  reads.catalog.mockResolvedValue({ ok: true, value: { rows: [], hasMore: false, page: 1 } })
  reads.risers.mockResolvedValue({ ok: true, value: { playersRisen: 0, playersFallen: 0, windowFrom: null, windowTo: null, rows: [] } })
  reads.change.mockResolvedValue({ ok: true, value: null })
  reads.mult.mockResolvedValue({ ok: true, value: [] })
  reads.freshByAge = []
  reads.rarity.mockResolvedValue({ ok: false, error: "not mocked" })
  reads.similar.mockReset()
  reads.similar.mockResolvedValue({ ok: true, value: null })
  reads.owner.mockReset()
  reads.owner.mockResolvedValue({ ok: true, value: null })
  reads.buyers.mockReset()
  reads.buyers.mockResolvedValue({ ok: false, error: "not mocked" })
  reads.turn.mockReset()
  reads.turn.mockResolvedValue({ ok: true, value: null })
  browse.types.mockReset().mockResolvedValue({ ok: true, value: [] })
  browse.packType.mockReset().mockResolvedValue({ ok: true, value: null })
  browse.clubs.mockReset().mockResolvedValue({ ok: true, value: [] })
  browse.clubSales.mockReset().mockResolvedValue({ ok: true, value: new Map() })
  reads.squads.mockReset()
  reads.squads.mockResolvedValue({ ok: true, value: { holders: 0, playerHolders: 0, players: 0, clubs: 0, packs: 0, systemPlayers: 0, unrankedPlayers: 0, unrankedAccounts: 0, oldestCheck: null, newestCheck: null, top: [], strongest: [] } })
  reads.search.mockReset()
  reads.search.mockResolvedValue({ ok: true, value: [] })
  reads.facets.mockResolvedValue({ ok: true, value: { teams: [{ team: "Anaheim Yachts", n: 230 }], total: 10024, bodies: [{ v: "Human III", n: 1793 }], roles: [{ v: "Captain", n: 371 }] } })
})

describe("ItemOverview", () => {
  it("renders the 30-day totals, the price ladder and recent sales", async () => {
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain("Players sold")
    expect(out).toContain("Player prices by rating")
    expect(out).toContain("Satoshi Miyoshi")
    expect(out).not.toMatch(/moment/i)
  })

  it("a failed totals read says so and shows no count", async () => {
    reads.overview.mockResolvedValue({ ok: false, error: "timeout" })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain('data-state="read-failed"')
    expect(out).not.toContain("Players sold")
  })

  it("BALLERZ with no sale says why, not just an empty table", async () => {
    reads.overview.mockResolvedValue({ ok: true, value: { days: 30, byKind: {}, buyers: 0, lastSaleAt: null, firstSaleAt: null } })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    const out = await html(ItemOverview({ collection: ballerz }))
    expect(out).toContain('data-state="no-sales"')
    expect(out).toContain("10,024")
  })
})

describe("ItemDetail", () => {
  it("shows a Player's comparable sales as a RANGE with its basis — never a single price (backtest 2026-11-28)", async () => {
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain("Similar Players sold for")
    expect(out).toContain("$25.00–$35.00")
    expect(out).toContain("Middle half of 4 sales of DEF Players rated 81")
    // 2026-12-06: with 3–5 comparables p10–p90 caught ~45 % of later sales, not 80 % — no 8-in-10 claim under 20.
    expect(out).not.toContain("8 in 10")
    expect(out).toContain("not a forecast")
    reads.ladder.mockResolvedValue({ ok: true, value: [{ ...ladderRow, sales: 20 }] })
    const many = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(many).toContain("8 in 10 sold between $20.00 and $40.00")
    expect(many).not.toContain("not a forecast")
    // The stat is the range; the $29.00 sale appears only in the sales-history table.
    expect(out).not.toContain('rpc-stat-value">$29.00')
  })

  it("does not price a Player with too few comparable sales", async () => {
    reads.ladder.mockResolvedValue({ ok: true, value: [{ ...ladderRow, sales: 2 }] })
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).not.toContain("Similar Players sold for")
    expect(out).toContain("Fewer than 3 sales of Players rated 81")
  })

  it("a FRESH pull is priced from recently pulled Players and says so; a failed freshness read is unavailable, never an old-Player price", async () => {
    reads.freshRows = [{ ...ladderRow, sales: 6, p25_usd: 70, p75_usd: 95, p10_usd: 55, p90_usd: 130, mean_usd: 88 }]
    reads.fresh.mockResolvedValue({ ok: true, value: new Set([93952]) })
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain("Recently pulled Players like this sold for")
    expect(out).toContain("$70.00–$95.00")
    expect(out).not.toContain("$25.00–$35.00")
    expect(out).toContain("came out of a Pack in the last 90 days")
    reads.fresh.mockResolvedValue({ ok: false, error: "down" })
    const bad = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(bad).toContain("comparable sales right now")
    expect(bad).not.toContain("$25.00–$35.00")
    expect(bad).not.toContain("$70.00–$95.00")
  })

  it("a failed comps read is reported, not rendered as no price", async () => {
    reads.ladder.mockResolvedValue({ ok: false, error: "timeout" })
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain("comparable sales right now")
    expect(out).not.toContain("Fewer than 3")
  })
})

describe("ItemMarket", () => {
  it("BALLERZ catalog: an empty filter result says no match", async () => {
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { team: "Nobody" } }))
    expect(out).toContain('data-state="empty"')
  })

  it("MFL sales: a failed read says so", async () => {
    reads.sales.mockResolvedValue({ ok: false, error: "timeout" })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { view: "sales" } }))
    expect(out).toContain('data-state="read-failed"')
    // No list was read, so there is no filtered list to qualify.
    expect(out).not.toContain('data-fact="rating-filter-coverage"')
  })

  it("MFL sales: the open list never counts every sale, and still offers the next page (2026-12-29)", async () => {
    const full = Array.from({ length: 50 }, (_, i) => ({ ...sale, nft_id: i + 1, transaction_hash: `t${i}` }))
    reads.sales.mockResolvedValue({ ok: true, value: { rows: full, total: null } })
    for (const searchParams of [{ view: "sales" }, { view: "sales", kind: "club" }]) {
      reads.sales.mockClear()
      const out = await html(ItemMarket({ collection: mfl, searchParams }))
      expect(reads.sales.mock.calls[0][1]).toMatchObject({ count: false })
      expect(out).toContain("Older →")
      expect(out).not.toContain(" total<")
    }
    // CONTROL: a filtered list reads few rows, so it keeps its total.
    reads.sales.mockClear()
    await html(ItemMarket({ collection: mfl, searchParams: { view: "sales", kind: "player", min: "85" } }))
    expect(reads.sales.mock.calls[0][1]).toMatchObject({ count: true })
  })

  it("MFL sales: a rating filter says older sales without a recorded rating are left out (2026-12-18); no filter, no note", async () => {
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    const filtered = await html(ItemMarket({ collection: mfl, searchParams: { kind: "player", min: "85" } }))
    expect(filtered).toContain('data-fact="rating-filter-coverage"')
    expect(filtered).toContain("older sales are under-listed")
    // The empty result still says no match — with the note beside it, so it cannot read as "none ever sold".
    expect(filtered).toContain('data-state="empty"')
    const unfiltered = await html(ItemMarket({ collection: mfl, searchParams: { kind: "player" } }))
    expect(unfiltered).not.toContain('data-fact="rating-filter-coverage"')
  })
})

describe("ItemMarket / ItemDetail — populated paths", () => {
  it("MFL sales: filters are echoed and a full page offers the next one", async () => {
    reads.sales.mockResolvedValue({ ok: true, value: { rows: Array.from({ length: 50 }, (_, i) => ({ ...sale, nft_id: i + 1, transaction_hash: `t${i}` })), total: 120 } })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { kind: "player", min: "80", max: "90", sort: "price", page: "2" } }))
    expect(out).toContain("Page 2 · 120 total")
    expect(out).toContain("← Newer")
    expect(out).toContain("Older →")
    expect(out).toContain("/mfl/market?view=sales&amp;kind=player&amp;min=80&amp;max=90&amp;sort=price&amp;page=3")
    const call = reads.sales.mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(call).toMatchObject({ kind: "player", minOverall: 80, maxOverall: 90, sort: "price", offset: 50 })
  })

  it("BALLERZ catalog: renders Ballerz with their ratings and the team filter", async () => {
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [{ template_id: 1, set_id: 1, baller_number: 1, title: "BALLER #1", team: "Anaheim Yachts", body: "Human III", hair: null, jersey: null, accessories: null, jersey_number: "57", shooting: 91, playmaking: 73, defense: 76, dunks: 73, image_url: "https://ipfs.io/ipfs/x/1.png" }], total: 1 } })
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { sort: "shooting" } }))
    expect(out).toContain("Baller #1")
    expect(out).toContain("SHT 91")
    expect(out).toContain("Anaheim Yachts (230)")
    expect(out).toContain("Page 1 · 1 total")
    // Numbers repeat across Gaia sets, so a Baller outside the main set names its set.
    expect(out).toContain("Gaia set 1")
  })

  // 2026-12-06 (re-pin): every minted Baller has a page keyed by its Gaia TEMPLATE ("t<id>"), so
  // every card links. The property that survives: a card never links to the NFT-id URL using a
  // template number (a template number is not an NFT id).
  it("BALLERZ catalog: every card links to its Baller page by template, never as an NFT id", async () => {
    const row = { set_id: 2, baller_number: 1, title: null, team: "T", role: "Player", body: null, hair: null, jersey: null, accessories: null, jersey_number: null, shooting: 1, playmaking: 1, defense: 1, dunks: 1, overall: 1, image_url: null }
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [{ ...row, template_id: 3383 }, { ...row, template_id: 3384 }], total: 2 } })
    const out = await html(ItemMarket({ collection: ballerz, searchParams: {} }))
    expect(out).toContain('href="/ballerz/item/baller/t3383"')
    expect(out).toContain('href="/ballerz/item/baller/t3384"')
    expect(out).not.toMatch(/href="\/ballerz\/item\/baller\/\d/)
  })

  it("BALLERZ catalog: filters by number, body and role, and a failed filter read says so while the catalog still renders", async () => {
    reads.facets.mockResolvedValue({ ok: false, error: "down" })
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [{ template_id: 1741, set_id: 2, baller_number: 1769, title: "BALLER #1769", team: "Seattle Scream", role: "Player", body: "Human IV", hair: null, jersey: null, accessories: null, jersey_number: "26", shooting: 84, playmaking: 85, defense: 82, dunks: 88, overall: 84.8, image_url: null }], total: 1 } })
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { number: "1769", body: "Human IV", role: "Player", sort: "overall" } }))
    expect(reads.ballerz).toHaveBeenLastCalledWith(expect.objectContaining({ number: 1769, body: "Human IV", role: "Player", sort: "overall" }))
    expect(out).toContain("84.8 OVR")
    expect(out).toContain('data-state="read-failed"')
    expect(out).toContain("Baller #1769")
  })

  // 2026-12-06: a team's catalog page marks the Ballerz a wallet holds (binder → team links carry ?wallet=).
  it("BALLERZ catalog: ?wallet= marks the Ballerz that wallet holds and keeps the wallet in paging and filters", async () => {
    const row = { set_id: 2, baller_number: 1, title: null, team: "Portland Bats", role: "Player", body: null, hair: null, jersey: null, accessories: null, jersey_number: null, shooting: 1, playmaking: 1, defense: 1, dunks: 1, overall: 1, image_url: null }
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [{ ...row, template_id: 10 }, { ...row, template_id: 11 }], total: 200 } })
    reads.held.mockResolvedValue({ ok: true, value: new Set([11]) })
    const W = "0xfe32d8f1fa34367c"
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { team: "Portland Bats", wallet: W.toUpperCase().replace("0X", "0x") } }))
    expect(reads.held).toHaveBeenCalledWith(W, [10, 11])
    expect(out.match(/data-held="true"/g)?.length).toBe(1)
    expect(out).toContain("In this wallet")
    expect(out).toContain("1 of 2 shown")
    expect(out).toContain(`wallet=${W}&amp;page=2`)
    expect(out).toContain(`name="wallet" value="${W}"`)
    expect(reads.team).toHaveBeenCalledWith("Portland Bats")
  })

  it("BALLERZ catalog: a failed held read marks nothing and says so; a malformed wallet is ignored", async () => {
    const row = { set_id: 2, baller_number: 1, title: null, team: "T", role: "Player", body: null, hair: null, jersey: null, accessories: null, jersey_number: null, shooting: 1, playmaking: 1, defense: 1, dunks: 1, overall: 1, image_url: null, template_id: 10 }
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [row], total: 1 } })
    reads.held.mockResolvedValue({ ok: false, error: "down" })
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { wallet: "0xfe32d8f1fa34367c" } }))
    expect(out).not.toContain('data-held="true"')
    expect(out).toContain("none are marked")
    reads.held.mockClear()
    const bad = await html(ItemMarket({ collection: ballerz, searchParams: { wallet: "tdillonbond" } }))
    expect(reads.held).not.toHaveBeenCalled()
    expect(bad).not.toContain("wallet=")
  })

  it("BALLERZ catalog: a number no Baller has says so", async () => {
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { number: "99999" } }))
    expect(out).toContain("No minted Baller has the number 99999.")
  })

  // 2026-12-25: an EMPTY page other than the first (a typed or stale ?page=) borrowed the list's empty copy:
  // `?number=5&page=2` read "No minted Baller has the number 5." about a Baller that exists on page 1.
  it("BALLERZ catalog: an empty page past the first says the PAGE is empty, keeps the filters in the way back, and claims nothing about the list", async () => {
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [], total: 1 } })
    const out = await html(ItemMarket({ collection: ballerz, searchParams: { number: "5", page: "2" } }))
    expect(out).toContain('data-state="past-the-end"')
    expect(out).toContain("Nothing on page 2.")
    expect(out).toContain('href="/ballerz/market?number=5"')
    expect(out).not.toContain("No minted Baller has the number")
    expect(out).not.toContain("No Ballerz match these filters")
    const bare = await html(ItemMarket({ collection: ballerz, searchParams: { page: "9999" } }))
    expect(bare).toContain("Nothing on page 9,999.")
    expect(bare).toContain('href="/ballerz/market"')
    expect(bare).not.toContain("No Ballerz match these filters")
  })

  it("MFL: an empty catalog page or sales page past the first says the PAGE is empty; page 1 keeps the list's own empty copy", async () => {
    // reads.catalog and reads.sales are empty by default / here.
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 3 } })
    const cat = await html(ItemMarket({ collection: mfl, searchParams: { cmin: "80", cpage: "7" } }))
    expect(cat).toContain("Nothing on page 7.")
    expect(cat).toContain('href="/mfl/market?cmin=80#catalog"')
    expect(cat).not.toContain("No Player matches these filters")
    const sales = await html(ItemMarket({ collection: mfl, searchParams: { view: "sales", kind: "club", page: "4" } }))
    expect(sales).toContain("Nothing on page 4.")
    expect(sales).toContain('href="/mfl/market?view=sales&amp;kind=club"')
    expect(sales).not.toContain("No sales match these filters")
    // CONTROL: the first page still owns the empty state.
    expect(await html(ItemMarket({ collection: mfl, searchParams: { cmin: "80" } }))).toContain("No Player matches these filters")
    const first = await html(ItemMarket({ collection: mfl, searchParams: { view: "sales", kind: "club" } }))
    expect(first).toContain("No sales match these filters")
    expect(first).not.toContain('data-state="past-the-end"')
  })

  it("an item RPC has never seen says so instead of inventing details", async () => {
    reads.item.mockResolvedValue({ ok: true, value: null })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 5 }))
    expect(out).toContain("Player #5")
    // 12-06: Players are read from the contract with no holder, so "appears once it trades" is no longer true of them.
    expect(out).toContain("has not read this Player from the chain yet")
    expect(out).not.toContain("once it trades")
    expect(out).toContain('data-state="empty"')
    // A Club is still read only from its holder: the original sentence stays exercised there.
    expect(await html(ItemDetail({ collection: mfl, kind: "club", nftId: 5 }))).toContain("has not read this item")
  })

  it("a Club shows its division and traits; with too few division sales it is not priced", async () => {
    reads.item.mockResolvedValue({ ok: true, value: { kind: "club", nft_id: 3108, name: "Vitoria Setubal", image_url: "https://x/logo.webp", traits: { city: "Setúbal", division: "9" }, overall: null, positions: null, division: 9, holder_address: "0x1", holder_checked_at: null, traits_read_at: new Date().toISOString() } })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [{ ...sale, kind: "club", nft_id: 3108, overall_at_sale: null, positions_at_sale: null, division_at_sale: 9, is_primary: false, venue: "dapper_offers_v2" }], total: 1 } })
    const out = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 3108 }))
    expect(out).toContain("Division 9")
    expect(out).toContain("Setúbal")
    expect(out).toContain("Offer")
    expect(out).not.toContain("Similar Players sold for")
    // The club ladder (default mock) has no Division 9 row: no price, and it says why.
    expect(out).toContain("Fewer than 3 Division 9 Club sales")
    expect(out).not.toMatch(/typically sell for/)
  })

  it("a Club in a division with ≥ 20 sales shows its TYPICAL price; 3–19 shows only the range (backtest 2026-11-28)", async () => {
    const clubItem = { kind: "club", nft_id: 3108, name: "Vitoria Setubal", image_url: null, traits: {}, overall: null, positions: null, division: 9, holder_address: "0x1", holder_checked_at: null, traits_read_at: null }
    reads.item.mockResolvedValue({ ok: true, value: clubItem })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    reads.clubs.mockResolvedValue({ ok: true, value: [{ division: 9, sales: 56, median_usd: 35, p25_usd: 35, p75_usd: 37, mean_usd: 37.2, last_sale_at: "2026-11-28" }] })
    browse.move.mockResolvedValueOnce({ ok: true, value: { from: 10, to: 9, oldReadAt: "2026-11-29T20:00:00Z", seenAt: "2026-12-24T18:57:00Z" } })
    const typical = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 3108 }))
    expect(typical).toContain("Promoted from Division 10 to Division 9 between Nov 29, 2026 and Dec 24, 2026.")
    browse.move.mockResolvedValue({ ok: true, value: null })
    expect(typical).toContain("Division 9 Clubs typically sell for")
    expect(typical).toContain("$35.00")
    expect(typical).toContain("Median of 56")
    reads.clubs.mockResolvedValue({ ok: true, value: [{ division: 9, sales: 11, median_usd: 49, p25_usd: 42.5, p75_usd: 53.5, mean_usd: 48, last_sale_at: "2026-11-28" }] })
    const range = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 3108 }))
    expect(range).not.toMatch(/typically sell for/)
    expect(range).toContain("$42.50–$53.50")
    expect(range).toContain("too few for a typical price")
    reads.clubs.mockResolvedValue({ ok: false, error: "down" })
    const failed = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 3108 }))
    expect(failed).not.toMatch(/typically sell for|Fewer than 3/)
  })

  it("while PACK_RETURNS_PUBLISHED is off (opening values 2–4× low, 11-29) the section is absent and its table is never read", async () => {
    reads.published = false
    reads.packReturns.mockClear()
    reads.packReturns.mockResolvedValue({ ok: true, value: [{ template_id: 1, template_name: "Kickoff Pack", players_per_pack: 2, openings: 60, attributed: 50, valued: 45, median_usd: 3.15, p25_usd: 2.1, p75_usd: 4.4, mean_usd: 3.6, pack_price_usd: 4.99, computed_at: new Date().toISOString() }] })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(out).not.toContain("What MFL Packs returned")
    expect(out).not.toContain("$3.15")
    expect(reads.packReturns).not.toHaveBeenCalled()
  })

  it("pack returns show sealed resale at ≥ 5 resales (else —); a failed resale read drops the column and says so; Club Packs point to the Club table", async () => {
    const row = (o: Record<string, unknown>) => ({ template_id: 1, template_name: "Kickoff Pack", players_per_pack: 2, openings: 70, attributed: 65, valued: 60, median_usd: 3.15, p25_usd: 2.1, p75_usd: 4.4, mean_usd: 3.6, pack_price_usd: 4.99, computed_at: new Date().toISOString(), stale: false, ...o })
    reads.packReturns.mockResolvedValue({ ok: true, value: [row({}), row({ template_id: 2, template_name: "Rare Player", pack_price_usd: null, median_usd: 73.25 })] })
    reads.resale.mockResolvedValue({ ok: true, value: [{ template_id: 1, resales: 4, median_usd: 9.5, last_sale_at: "x" }, { template_id: 2, resales: 47, median_usd: 109, last_sale_at: "x" }] })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(out).toContain("Sealed resells for")
    expect(out).toContain("$109.00")
    expect(out).not.toContain("$9.50")
    expect(out).toContain("one Division 10 Club")
    expect(out).not.toContain("Club Packs aren")
    reads.resale.mockResolvedValue({ ok: false, error: "down" })
    const bad = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(bad).not.toContain("Sealed resells for")
    expect(bad).toContain("resale prices are unavailable")
    expect(bad).toContain("$73.25")
  })

  it("What MFL Packs returned: only pack types with enough VALUED openings; price and counts shown; a failed read says unavailable", async () => {
    const row = (o: Record<string, unknown>) => ({ template_id: 1, template_name: "Kickoff Pack", players_per_pack: 2, openings: 70, attributed: 65, valued: 60, median_usd: 3.15, p25_usd: 2.1, p75_usd: 4.4, mean_usd: 3.6, pack_price_usd: 4.99, computed_at: new Date().toISOString(), stale: false, ...o })
    reads.packReturns.mockResolvedValue({ ok: true, value: [row({}), row({ template_id: 2, template_name: "Rare Pack", valued: 5, median_usd: 45.14 })] })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(out).toContain("What MFL Packs returned")
    expect(out).toContain("Kickoff Pack")
    expect(out).toContain("$4.99")
    expect(out).toContain("$3.15")
    expect(out).toContain("60 of 70")
    expect(out).toContain("recently pulled Players")
    // Too few valued openings → not shown at all.
    expect(out).not.toContain("Rare Pack")
    expect(out).not.toContain("$45.14")
    expect(out).not.toMatch(/\bEV\b|expected value/i)
    // Under the 50-opening minimum (11-29 re-run on fresh values) → not shown.
    reads.packReturns.mockResolvedValue({ ok: true, value: [row({ valued: 49 })] })
    expect(await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))).toContain("Not enough openings matched")
    // A table the hourly refresh stopped updating is "out of date", never shown as current.
    reads.packReturns.mockResolvedValue({ ok: true, value: [row({ computed_at: new Date(Date.now() - 4 * 3_600_000).toISOString(), stale: true })] })
    const stale = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(stale).toContain("out of date")
    expect(stale).not.toContain("$3.15")
    reads.packReturns.mockResolvedValue({ ok: false, error: "x" })
    const failed = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(failed).not.toContain("Not enough openings matched")
    expect(failed).toContain("Pack returns")
  })

  it("the Clubs section's price table shows a typical price only for a division with ≥ 20 sales", async () => {
    reads.clubs.mockResolvedValue({ ok: true, value: [
      { division: 9, sales: 56, median_usd: 35, p25_usd: 35, p75_usd: 37, mean_usd: 37.2, last_sale_at: "2026-11-28" },
      { division: 6, sales: 11, median_usd: 49, p25_usd: 42.5, p75_usd: 53.5, mean_usd: 48, last_sale_at: "2026-11-28" },
      { division: 3, sales: 2, median_usd: 1152.5, p25_usd: 728.75, p75_usd: 1576.25, mean_usd: 1152.5, last_sale_at: "2026-11-01" },
    ] })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { view: "clubs" } }))
    expect(out).toContain("Club prices by division")
    expect(out).toContain("$35.00")
    expect(out).not.toContain("$49.00")
    expect(out).toContain("$42.50–$53.50")
    // A division under 3 sales is not shown at all.
    expect(out).not.toContain("$1,152.50")
  })

  it("an opened Pack says it was opened and lists the Players it produced — not 'appears once it trades'", async () => {
    reads.item.mockResolvedValue({ ok: true, value: null })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    reads.opening.mockResolvedValue({ ok: true, value: { opened_at: new Date().toISOString(), opener: "0x1", open_tx: "t", template_name: "Kickoff Pack", expected_players: 2, yields_club: false, attribution: "exact", players: [
      { nft_id: 255040, name: "Kelvin Dale", overall: 70, positions: ["RW", "CAM"] },
      { nft_id: 336398, name: null, overall: null, positions: null },
    ] } })
    const out = await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 251758 }))
    expect(out).toContain("This Kickoff Pack was opened")
    expect(out).not.toContain("appears here once it trades")
    expect(out).toContain("What this Pack produced")
    expect(out).toContain('href="/mfl/item/player/255040"')
    expect(out).toContain("Kelvin Dale")
    expect(out).toContain("Player #336398")
    expect(out).toContain("rating not read")
  })

  it("an opening without a recorded delivery says so; a failed opening read says unavailable", async () => {
    reads.item.mockResolvedValue({ ok: true, value: null })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    const op = { opened_at: new Date().toISOString(), opener: "0x1", open_tx: "t", template_name: null, expected_players: null, yields_club: false, players: null }
    reads.opening.mockResolvedValue({ ok: true, value: { ...op, attribution: "none_yet" } })
    expect(await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 1 }))).toMatch(/not yet MFL(?:&#x27;|')s delivery/)
    // Deliveries that don't match the Pack's type: no list, and it says why (never a partial list).
    reads.opening.mockResolvedValue({ ok: true, value: { ...op, template_name: "Standard Pack", expected_players: 3, attribution: "unattributable" } })
    const un = await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 1 }))
    expect(un).toContain("yields 3 Players")
    expect(un).not.toContain("/mfl/item/player/")
    reads.opening.mockResolvedValue({ ok: true, value: { ...op, template_name: "Club Pack", expected_players: 0, yields_club: true, attribution: "club_only" } })
    expect(await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 1 }))).toContain("yields a Club")
    reads.opening.mockResolvedValue({ ok: false, error: "x" })
    const failed = await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 1 }))
    expect(failed).not.toContain("This Pack was opened")
    expect(failed).toMatch(/this Pack(?:&#x27;|')s opening/)
  })

  it("failed item and sales reads both say so", async () => {
    reads.item.mockResolvedValue({ ok: false, error: "x" })
    reads.sales.mockResolvedValue({ ok: false, error: "x" })
    const out = await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 9 }))
    expect(out.match(/data-state="read-failed"/g)?.length).toBe(2)
  })

  it("the overview names MFL's own primary Pack sales and the top-sales table", async () => {
    reads.overview.mockResolvedValue({ ok: true, value: { days: 30, byKind: { pack: { sales: 20, volume_usd: 300, buyers: 9, primary_sales: 8, primary_volume_usd: 160, last_sale_at: "2026-11-28", mean_usd: 31, p10_usd: 20, p90_usd: 40 } }, buyers: 9, lastSaleAt: "2026-11-28", firstSaleAt: "2025-12-29" } })
    reads.ladder.mockResolvedValue({ ok: true, value: [] })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain("8 of the Pack sales ($160.00) were sold by MFL itself.")
    expect(out).toContain("Top sales · 30 days")
    expect(out).toContain("Not enough Player sales")
  })
})

describe("2026-12-06 — transfers, best pulls, name search, pack type names", () => {
  it("a one-cent sale is labelled Transfer, and the overview says how many were left out of the totals", async () => {
    reads.overview.mockResolvedValue({ ok: true, value: { days: 30, byKind: { player: { sales: 10, volume_usd: 200, buyers: 7, primary_sales: 0, primary_volume_usd: 0, transfers: 552, last_sale_at: "2026-12-06" }, club: { sales: 2, volume_usd: 70, buyers: 2, primary_sales: 0, primary_volume_usd: 0, transfers: 49, last_sale_at: "2026-12-06" } }, buyers: 9, lastSaleAt: "2026-12-06", firstSaleAt: "2025-12-29" } })
    reads.sales.mockResolvedValue({ ok: true, value: { rows: [{ ...sale, price_usd: 0.01, venue: "dapper_offers_v2", transfer: true }, { ...sale, transaction_hash: "def", transfer: false }], total: 2 } })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain("601 more changed wallets for a cent or two")
    expect(out).toMatch(/>Transfer<\/span>/)
    // The real sale keeps its venue label; only the transfer row is relabelled.
    expect(out.match(/>Transfer</g)?.length).toBe(2) // recent + top tables each render the mocked rows
    expect(out).toContain(">Listing<")
  })

  it("no transfers → no transfers note (and a pre-12-06 overview without the field renders the same)", async () => {
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).not.toContain("changed wallets")
  })

  it("Best pulls lists the Players with rating and a link; empty and failed reads say which", async () => {
    reads.pulls.mockResolvedValue({ ok: true, value: { pulls: [{ player_id: 5, name: "Domingos Barros", overall: 93, positions: ["CM", "CDM"], image_url: null, delivered_at: new Date().toISOString(), to_address: "0x1" }], openings: 7578 } })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain("Best pulls")
    expect(out).toContain('href="/mfl/item/player/5"')
    expect(out).toContain("93 OVR · CM/CDM")
    expect(out).toContain("7,578 Packs opened in the last 7 days")
    reads.pulls.mockResolvedValue({ ok: true, value: { pulls: [], openings: null } })
    expect(await html(ItemOverview({ collection: mfl }))).toContain("RPC recorded no Player coming out of a Pack in the last 7 days")
    reads.pulls.mockResolvedValue({ ok: false, error: "timeout" })
    const failed = await html(ItemOverview({ collection: mfl }))
    expect(failed).toContain("Couldn&#x27;t load recent pulls")
    expect(failed).not.toContain("recorded no Player")
    // BALLERZ has no packs: the section is absent and never read.
    reads.pulls.mockClear()
    expect(await html(ItemOverview({ collection: ballerz }))).not.toContain("Best pulls")
    expect(reads.pulls).not.toHaveBeenCalled()
  })

  it("name search: results link to the item; no match and a failed search are different answers; no q runs no search", async () => {
    await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(reads.search).not.toHaveBeenCalled()
    reads.search.mockResolvedValue({ ok: true, value: [{ kind: "player", nft_id: 257943, name: "Philipp Hoffmann", image_url: null, overall: 83, positions: ["ST"], division: null }] })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { q: " Hoffmann% " } }))
    expect(reads.search.mock.calls[0][1]).toBe("Hoffmann")
    expect(out).toContain('href="/mfl/item/player/257943"')
    expect(out).toContain("83 OVR · ST")
    reads.search.mockResolvedValue({ ok: true, value: [] })
    expect(await html(ItemMarket({ collection: mfl, searchParams: { q: "zzzz" } }))).toContain("is named like")
    reads.search.mockResolvedValue({ ok: false, error: "timeout" })
    const failed = await html(ItemMarket({ collection: mfl, searchParams: { q: "zzzz" } }))
    expect(failed).toContain("Couldn&#x27;t load the search")
    expect(failed).not.toContain("is named like")
    reads.search.mockClear()
    expect(await html(ItemMarket({ collection: mfl, searchParams: { q: "a" } }))).toContain("at least 2 letters")
    expect(reads.search).not.toHaveBeenCalled()
  })
})

describe("2026-12-06 — MFL listings board and current age (read in a browser from MFL's API)", () => {
  const recent = { ok: true, value: { walkFinishedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), walkIsRecent: true, open: 4120, openWithAge: 4120 } }
  const row = { listing_id: 9, player_id: 257943, name: "Philipp Hoffmann", image_url: null, overall: 83, positions: ["ST"], position_group: "FWD", age: 24, fresh: true, price_usd: 90, listed_at: null, comp_sales: 12, comp_p25_usd: 150, comp_p75_usd: 260 }

  it("no complete walk yet: says RPC can't say what is listed — never 'nothing listed' — and reads no board", async () => {
    const out = await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(out).toContain('data-state="no-walk"')
    expect(out).not.toContain("None of the listings")
    expect(reads.listBoard).not.toHaveBeenCalled()
  })

  it("a walk that is too old is called too old, and the board is not read", async () => {
    reads.listStatus.mockResolvedValue({ ok: true, value: { walkFinishedAt: new Date(Date.now() - 50 * 3_600_000).toISOString(), walkIsRecent: false, open: null, openWithAge: null } })
    const out = await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(out).toContain('data-state="stale"')
    expect(out).toContain("too old to show")
    expect(reads.listBoard).not.toHaveBeenCalled()
  })

  it("a failed status read and a failed board read both say unavailable", async () => {
    reads.listStatus.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await html(ItemMarket({ collection: mfl, searchParams: {} }))).toContain("Couldn&#x27;t load MFL listings")
    reads.listStatus.mockResolvedValue(recent)
    reads.listBoard.mockResolvedValue({ ok: false, error: "timeout" })
    const out = await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(out).toContain("Couldn&#x27;t load MFL listings")
    expect(out).not.toContain("None of the listings")
  })

  it("rows: price beside the comparable range and its sale count, age shown, links to RPC's page and to MFL; default age ceiling 28", async () => {
    reads.listStatus.mockResolvedValue(recent)
    reads.listBoard.mockResolvedValue({ ok: true, value: { rows: [row], matched: 73 } })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { lmin: "80" } }))
    expect(reads.listBoard.mock.calls[0][0]).toMatchObject({ minOverall: 80, maxOverall: null, maxAge: 28 })
    expect(out).toContain("$90.00")
    expect(out).toContain("$150.00–$260.00")
    expect(out).toContain("(12)")
    expect(out).toContain(">24<")
    expect(out).toContain("recent pull")
    expect(out).toContain('href="/mfl/item/player/257943"')
    expect(out).toContain('href="https://app.playmfl.com/players/257943"')
    expect(out).toContain("4,120 Players listed in the last 3 days")
    expect(out).toContain("Older listings are not read")
    expect(out).toContain("Showing the 1 furthest under, of 73")
    expect(out).toContain("showing age 28 and under")
    // Never a verdict word the comparison cannot back.
    expect(out).not.toMatch(/undervalued|bargain|steal|good deal/i)
  })

  it("lage=all lifts the age ceiling and says so; an empty current board says none match, with the read time", async () => {
    reads.listStatus.mockResolvedValue(recent)
    const out = await html(ItemMarket({ collection: mfl, searchParams: { lage: "all" } }))
    expect(reads.listBoard.mock.calls[0][0]).toMatchObject({ maxAge: null })
    expect(out).toContain('data-state="empty"')
    expect(out).toContain("every age")
    expect(out).toContain("Read from MFL&#x27;s marketplace 3 h ago")
  })

  // 2026-12-26: the panel's reads go through one reader that keeps the unfiltered views.
  it("the page asks the listings reader with the panel's own filters, and none of the Player list's", async () => {
    await html(ItemMarket({ collection: mfl, searchParams: { cmin: "55", cmax: "55", cpos: "cb" } }))
    expect(reads.listQuery.mock.calls).toEqual([[{ minOverall: null, maxOverall: null, maxAge: 28 }]])
    reads.listQuery.mockClear()
    await html(ItemMarket({ collection: mfl, searchParams: { lmin: "80", lmax: "84", lage: "all" } }))
    expect(reads.listQuery.mock.calls).toEqual([[{ minOverall: 80, maxOverall: 84, maxAge: null }]])
  })

  it("a kept answer's read time is printed under the rows and under an empty board; an answer read for this request prints none", async () => {
    reads.listStatus.mockResolvedValue(recent)
    reads.listBoard.mockResolvedValue({ ok: true, value: { rows: [row], matched: 1 } })
    reads.listReadAt = new Date(Date.now() - 7 * 60_000).toISOString()
    const kept = await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(kept).toContain("List read 7 min ago.")
    expect(kept).toContain(`data-listings-read-at="${reads.listReadAt}"`)
    // The marketplace read's own time is still there, beside it: two different times.
    expect(kept).toContain("Read from MFL&#x27;s marketplace 3 h ago")

    reads.listBoard.mockResolvedValue({ ok: true, value: { rows: [], matched: 0 } })
    const empty = await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(empty).toContain('data-state="empty"')
    expect(empty).toContain("List read 7 min ago.")

    reads.listReadAt = null
    const direct = await html(ItemMarket({ collection: mfl, searchParams: { lmin: "80" } }))
    expect(direct).not.toContain("List read")
    expect(direct).not.toContain("data-listings-read-at")
  })

  it("no read time is printed where no list is shown: no marketplace read, one too old, a failed read", async () => {
    reads.listReadAt = new Date(Date.now() - 7 * 60_000).toISOString()
    expect(await html(ItemMarket({ collection: mfl, searchParams: {} }))).not.toContain("List read")
    reads.listStatus.mockResolvedValue({ ok: true, value: { walkFinishedAt: new Date(Date.now() - 50 * 3_600_000).toISOString(), walkIsRecent: false, open: null, openWithAge: null } })
    expect(await html(ItemMarket({ collection: mfl, searchParams: {} }))).not.toContain("List read")
    reads.listStatus.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await html(ItemMarket({ collection: mfl, searchParams: {} }))).not.toContain("List read")
  })

  it("the listings panel is asked WITH the Player list, not after it: a list that never answers does not hold it back", async () => {
    let answerList: (v: unknown) => void = () => {}
    reads.catalog.mockClear()
    reads.listStatus.mockClear()
    reads.catalog.mockImplementation(() => new Promise((res) => { answerList = res }))
    const page = html(ItemMarket({ collection: mfl, searchParams: {} }))
    // Let everything that can run without the list's answer run.
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(reads.catalog).toHaveBeenCalledTimes(1)
    expect(reads.listQuery).toHaveBeenCalledTimes(1)
    expect(reads.listStatus).toHaveBeenCalledTimes(1)
    answerList({ ok: true, value: { rows: [], hasMore: false, page: 1 } })
    expect(await page).toContain('data-state="no-walk"')
  })

  it("a Player list that fails is logged once with the filters it was asked with; one that answers logs nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const said = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("[flow-items/mfl-player-catalog] list not shown for"))
      await html(ItemMarket({ collection: mfl, searchParams: { cmin: "55", cmax: "55", cpos: "cb", cpage: "3" } }))
      expect(said()).toEqual([])
      reads.catalog.mockResolvedValue({ ok: false, error: "[flow-items/mfl-player-catalog] read exceeded 8000ms" })
      await html(ItemMarket({ collection: mfl, searchParams: { cmin: "55", cmax: "55", cpos: "cb", cpage: "3" } }))
      expect(said()).toEqual(['[flow-items/mfl-player-catalog] list not shown for {"min":55,"max":55,"pos":"CB","age":null,"page":3}'])
    } finally {
      warn.mockRestore()
    }
  })

  it("a Player's current age shows when RPC has read it; unread or a failed read shows no age at all", async () => {
    reads.age.mockResolvedValue({ ok: true, value: { age: 24, read_at: new Date().toISOString() } })
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).toContain("· Age 24")
    reads.age.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).not.toContain("Age ")
    reads.age.mockClear()
    await html(ItemDetail({ collection: mfl, kind: "club", nftId: 460 }))
    expect(reads.age).not.toHaveBeenCalled()
  })
})

describe("2026-12-06 — biggest MFL squads RPC found", () => {
  const board = { holders: 5120, playerHolders: 4800, players: 301234, clubs: 9100, packs: 21000, systemPlayers: 91669, unrankedPlayers: 14163, unrankedAccounts: 1, oldestCheck: new Date().toISOString(), newestCheck: new Date().toISOString(), top: [
    { address: "0xa03b3b2459971e5b", username: "TheVein", players: 588, clubs: 17, packs: 27, bestOverall: 91, top11Avg: 86.45, rated85Plus: 9 },
    { address: "0x134afb685dcb97f8", username: null, players: 476, clubs: 16, packs: 6, bestOverall: null, top11Avg: null, rated85Plus: null },
  ], strongest: [
    { address: "0x7777777777777777", username: "ElevenStars", players: 31, bestOverall: 93, top11Avg: 88.2, rated85Plus: 14 },
  ] }

  it("before the first census: 'not counted yet' — never an empty board or 'nobody holds MFL'", async () => {
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain('data-state="no-census"')
    expect(out).not.toContain("found no MFL Players")
  })

  it("rows: username when RPC knows it, else a short address; each links that wallet's binder; says 'found', not 'all'", async () => {
    reads.squads.mockResolvedValue({ ok: true, value: board })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain("Biggest squads RPC found")
    expect(out).toContain("@TheVein")
    expect(out).toContain('href="/mfl/collection?wallet=0xa03b3b2459971e5b"')
    expect(out).not.toContain(">0x134afb685dcb97f8<") // shortened, not the raw address
    expect(out).toContain("301,234 Players, 9,100 Clubs and 21,000 Packs in 5,120 wallets")
    expect(out).toContain("this is not every holder")
    expect(out).toContain("hold 91,669 more Players")
    expect(out).toContain("14,163 more sit in an account that has never bought or sold")
    expect(out).toContain("RPC cannot tell whether a collector is behind it")
    expect(out).not.toMatch(/all holders|every MFL holder/i)
    // strength: best Player and best-11 average where computed, a dash where not — never a 0
    expect(out).toContain(">86.5<")
    expect(out).toContain(">91<")
    expect(out).toContain("Strongest squads RPC found")
    expect(out).toContain("@ElevenStars")
    expect(out).toContain(">88.2<")
    expect(out).not.toMatch(/>0\.0</)
  })

  it("no strongest table until squad strength has been computed", async () => {
    reads.squads.mockResolvedValue({ ok: true, value: { ...board, strongest: [] } })
    expect(await html(ItemOverview({ collection: mfl }))).not.toContain("Strongest squads")
  })

  it("a failed read says unavailable; BALLERZ never reads it", async () => {
    reads.squads.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await html(ItemOverview({ collection: mfl }))).toContain("Couldn&#x27;t load MFL squads")
    reads.squads.mockClear()
    await html(ItemOverview({ collection: ballerz }))
    expect(reads.squads).not.toHaveBeenCalled()
  })
})

describe("2026-12-06 — an MFL Player's holder and rating scarcity", () => {
  const now = new Date().toISOString()
  const page = () => html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))

  it("held by a collector: username (or a short address) linking the binder; never the raw address as the name", async () => {
    reads.holder.mockResolvedValue({ ok: true, value: { address: "0xded029856b747978", username: "bigwilbert", checkedAt: now, kind: "collector" } })
    const out = await page()
    expect(reads.holder).toHaveBeenCalledWith(93952)
    expect(out).toContain('data-holder-kind="collector"')
    expect(out).toContain("@bigwilbert")
    expect(out).toContain('href="/mfl/collection?wallet=0xded029856b747978"')
    reads.holder.mockResolvedValue({ ok: true, value: { address: "0xded029856b747978", username: null, checkedAt: now, kind: "collector" } })
    expect(await page()).not.toContain(">0xded029856b747978<")
  })

  it("MFL's own account is 'not pulled yet', an unidentified account is not called a collector, and neither links a binder", async () => {
    reads.holder.mockResolvedValue({ ok: true, value: { address: "0xff8d2bbed8164db0", username: null, checkedAt: now, kind: "mfl" } })
    const mflOut = await page()
    expect(mflOut).toContain("not pulled from a Pack yet")
    expect(mflOut).not.toContain("Held by")
    reads.holder.mockResolvedValue({ ok: true, value: { address: "0x6fec8986261ecf49", username: null, checkedAt: now, kind: "unidentified" } })
    const un = await page()
    expect(un).toContain("RPC cannot identify as a collector")
    expect(un).not.toContain("Held by")
    expect(un).not.toContain("wallet=0x6fec8986261ecf49")
  })

  it("three states: not found says so (not 'nobody holds it'); a failed read shows no holder line at all; a Club never asks", async () => {
    reads.holder.mockResolvedValue({ ok: true, value: null })
    const none = await page()
    expect(none).toContain("RPC has not found this Player in a wallet it knows")
    expect(none).not.toMatch(/nobody holds|no holder/i)
    reads.holder.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await page()).not.toContain('data-fact="holder"')
    reads.holder.mockClear()
    reads.rarity.mockClear()
    await html(ItemDetail({ collection: mfl, kind: "club", nftId: 460 }))
    expect(reads.holder).not.toHaveBeenCalled()
    expect(reads.rarity).not.toHaveBeenCalled()
  })

  it("rating scarcity: counts 'of the Players RPC has read'; a failed read or an unread rating shows no line, never '0 of'", async () => {
    reads.rarity.mockResolvedValue({ ok: true, value: { overall: 81, playersRead: 421335, atOrAbove: 9120, same: 2210 } })
    const out = await page()
    expect(reads.rarity).toHaveBeenCalledWith(81)
    expect(out).toContain("9,120 of the 421,335 Players RPC has read on chain are rated 81 or higher; 2,210 are rated exactly 81.")
    reads.rarity.mockResolvedValue({ ok: false, error: "x" })
    expect(await page()).not.toContain('data-fact="rating-rarity"')
    reads.rarity.mockClear()
    reads.item.mockResolvedValue({ ok: true, value: null })
    expect(await page()).not.toContain('data-fact="rating-rarity"')
    expect(reads.rarity).not.toHaveBeenCalled()
  })
})

describe("2026-12-06 — MFL: not pulled yet (MFL's distribution account)", () => {
  const pool = { players: 91568, unread: 68, checkedAt: new Date().toISOString(), bands: [
    { label: "90+", players: 3 }, { label: "85–89", players: 212 }, { label: "80–84", players: 1500 }, { label: "75–79", players: 6000 },
    { label: "70–74", players: 14000 }, { label: "65–69", players: 25785 }, { label: "Under 65", players: 44000 },
  ], best: [{ nft_id: 700123, name: "Kofi Mensah", overall: 92, positions: ["ST"] }, { nft_id: 700124, name: null, overall: 91, positions: null }] }

  it("counts by rating with shares of the Players whose rating was read, the best waiting, and the 'not a Pack's contents' caveat", async () => {
    reads.pool.mockResolvedValue({ ok: true, value: pool })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(out).toContain("Not pulled yet")
    expect(out).toContain("91,568 Players sit in MFL&#x27;s own distribution account")
    expect(out).toContain(">212<")
    expect(out).toContain(">0.23%<") // 212 of 91,500 read
    expect(out).toContain("Kofi Mensah")
    expect(out).toContain("(92 ST)")
    expect(out).toContain("Player #700124")
    expect(out).toContain("not what any one Pack contains")
    expect(out).toContain("68 Players there have a rating RPC has not read")
    const section = out.slice(out.indexOf('id="unpulled"'), out.indexOf("</section>", out.indexOf('id="unpulled"')))
    expect(section.length).toBeGreaterThan(200)
    expect(section).not.toMatch(/odds|chance of pulling|you can pull|will contain/i)
  })

  it("three states: not counted yet is not 'nothing left'; a failed read says unavailable; BALLERZ never reads it", async () => {
    const none = await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))
    expect(none).toContain('data-state="no-pool"')
    expect(none).not.toMatch(/nothing (is )?left|0 Players sit/i)
    reads.pool.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await html(ItemMarket({ collection: mfl, searchParams: { view: "packs" } }))).toContain("Couldn&#x27;t load the Players not pulled yet")
    reads.pool.mockClear()
    await html(ItemOverview({ collection: ballerz }))
    expect(reads.pool).not.toHaveBeenCalled()
  })
})

describe("2026-12-06 — MFL: risers, the Player catalog, age-aware comparables", () => {
  const now = new Date().toISOString()
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString()

  it("risers: the count with both dates, biggest rises linked; nothing recorded is not 'no rating changed'; a failed read says unavailable", async () => {
    reads.risers.mockResolvedValue({ ok: true, value: { playersRisen: 7267, playersFallen: 0, windowFrom: weekAgo, windowTo: now, rows: [{ player_id: 400764, name: "Laurens Zwaan", positions: ["CB"], oldOverall: 59, newOverall: 63, oldReadAt: weekAgo, seenAt: now }] } })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain("Ratings on the rise")
    expect(out).toMatch(/7,267 Players&#x27; ratings rose between \w+ \d+(, \d+)? and \w+ \d+/)
    expect(out).toContain('href="/mfl/item/player/400764"')
    expect(out).toContain(">59<")
    expect(out).toContain(">63<")
    expect(out).not.toContain(" fell")
    reads.risers.mockResolvedValue({ ok: true, value: { playersRisen: 0, playersFallen: 0, windowFrom: null, windowTo: null, rows: [] } })
    const none = await html(ItemOverview({ collection: mfl }))
    expect(none).toContain('data-state="no-risers"')
    expect(none).not.toMatch(/no rating (has )?changed|0 Players&#x27; ratings/i)
    reads.risers.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemOverview({ collection: mfl }))).toContain("Couldn&#x27;t load rating changes")
  })

  it("a Player's rating change shows with its two dates; none or a failed read shows no line", async () => {
    reads.change.mockResolvedValue({ ok: true, value: { oldOverall: 59, newOverall: 63, oldReadAt: weekAgo, seenAt: now } })
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).toMatch(/Rating rose from 59 to 63 between \w+ \d+/)
    reads.change.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).not.toContain('data-fact="rating-change"')
  })

  const cat = (over: Record<string, unknown> = {}) => ({ nft_id: 6307, name: "Viggo Hansson", overall: 81, positions: ["CB"], age_at_mint: 19, holder: null, ...over })

  it("catalog: filters reach the reader, rows show rating, position, age at mint, comparable range and holder; pager carries the filters", async () => {
    reads.catalog.mockResolvedValue({ ok: true, value: { page: 2, hasMore: true, rows: [
      cat({ holder: { address: "0xded029856b747978", username: "bigwilbert", kind: "collector" } }),
      cat({ nft_id: 7, name: null, overall: 40, holder: { address: "0xff8d2bbed8164db0", username: null, kind: "mfl" } }),
    ] } })
    reads.catalog.mockClear()
    const out = await html(ItemMarket({ collection: mfl, searchParams: { cmin: "80", cpos: "cb", cage: "21", cpage: "2" } }))
    expect(reads.catalog.mock.calls[0][0]).toEqual({ minOverall: 80, maxOverall: null, position: "CB", maxAgeAtMint: 21, page: 2 })
    expect(out).toContain("Every Player")
    expect(out).toContain('href="/mfl/item/player/6307"')
    expect(out).toContain("@bigwilbert")
    expect(out).toContain("Not pulled yet")
    expect(out).toContain("Player #7")
    expect(out).toContain("$25.00–$35.00") // the 81 CB comparable range
    expect(out).toContain("No comparable sales") // the 40-rated row
    expect(out).toContain("cmin=80")
    expect(out).toContain("cpage=3#catalog")
    expect(out).toContain("cpage=1#catalog")
  })

  it("catalog: an unknown position is dropped, an empty page says no match, a failed read says unavailable, failed comps say Unavailable — never $0", async () => {
    reads.catalog.mockClear()
    await html(ItemMarket({ collection: mfl, searchParams: { cpos: "QB" } }))
    expect(reads.catalog.mock.calls[0][0]).toMatchObject({ position: null })
    expect(await html(ItemMarket({ collection: mfl, searchParams: {} }))).toContain("No Player matches these filters")
    reads.catalog.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemMarket({ collection: mfl, searchParams: {} }))).toContain("Couldn&#x27;t load the Player catalog")
    reads.catalog.mockResolvedValue({ ok: true, value: { page: 1, hasMore: false, rows: [cat()] } })
    reads.fresh.mockResolvedValue({ ok: false, error: "down" })
    const out = await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(out).toContain(">Unavailable<")
    expect(out).not.toContain("$0.00")
  })

  it("a fresh pull is priced by rating + age at mint when that bucket is deep enough, and says so", async () => {
    reads.item.mockResolvedValue({ ok: true, value: { kind: "player", nft_id: 93952, name: "Satoshi Miyoshi", image_url: null, traits: { overall: "81", positions: "CB, LB", ageAtMint: "19" }, overall: 81, positions: ["CB", "LB"], division: null, holder_address: null, holder_checked_at: null, traits_read_at: null } })
    reads.fresh.mockResolvedValue({ ok: true, value: new Set([93952]) })
    reads.freshRows = [{ overall: 81, position_group: "DEF", sales: 6, median_usd: 80, p25_usd: 70, p75_usd: 95, p10_usd: 55, p90_usd: 130, mean_usd: 88, last_sale_at: now }]
    reads.freshByAge = [{ overall: 81, age_band: 2, sales: 9, median_usd: 200, p25_usd: 180, p75_usd: 240, p10_usd: 150, p90_usd: 300, mean_usd: 210, last_sale_at: now }]
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain("Recently pulled Players of this rating and age sold for")
    expect(out).toContain("$180.00–$240.00")
    expect(out).toContain("about the same age when minted (19)")
    // too thin a bucket → rating + position, the old sentence
    reads.freshByAge = [{ overall: 81, age_band: 2, sales: 2, median_usd: 200, p25_usd: 180, p75_usd: 240, p10_usd: 150, p90_usd: 300, mean_usd: 210, last_sale_at: now }]
    const thin = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(thin).toContain("Recently pulled Players like this sold for")
    expect(thin).toContain("$70.00–$95.00")
  })

  it("another Player's range is LOWERED for a known age when a multiplier below 1 rests on 20+ sales — never raised, never on a failed read", async () => {
    reads.age.mockResolvedValue({ ok: true, value: { age: 34, read_at: now } })
    reads.mult.mockResolvedValue({ ok: true, value: [{ age_band: 5, sales: 263, multiplier: 0.4 }, { age_band: 1, sales: 22, multiplier: 2.9 }] })
    const old = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(old).toContain("Similar Players, lowered for age 34, sold for")
    expect(old).toContain("$10.00–$14.00") // 25–35 × 0.4
    expect(old).toContain("multiplied by 0.40")
    reads.age.mockResolvedValue({ ok: true, value: { age: 20, read_at: now } })
    const young = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(young).toContain("Similar Players sold for")
    expect(young).toContain("$25.00–$35.00")
    reads.age.mockResolvedValue({ ok: true, value: { age: 34, read_at: now } })
    reads.mult.mockResolvedValue({ ok: true, value: [{ age_band: 5, sales: 12, multiplier: 0.4 }] })
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).toContain("$25.00–$35.00") // too few sales behind it
    reads.mult.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).toContain("$25.00–$35.00")
  })

  it("the listings board marks a range lowered for age and names the basis in its title", async () => {
    reads.listStatus.mockResolvedValue({ ok: true, value: { walkFinishedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), walkIsRecent: true, open: 4120 } })
    const r = { listing_id: 1, player_id: 5, name: "Old Hand", image_url: null, overall: 77, positions: ["CB"], position_group: "DEF", age: 34, fresh: false, price_usd: 1, listed_at: now, comp_sales: 18, comp_p25_usd: 4.08, comp_p75_usd: 7.62, comp_basis: "rating_and_position_age_adjusted", age_multiplier: 0.333 }
    reads.listBoard.mockResolvedValue({ ok: true, value: { rows: [r, { ...r, listing_id: 2, player_id: 6, fresh: true, age: 19, comp_basis: "fresh_rating_and_age", age_multiplier: null }], matched: 2 } })
    const out = await html(ItemMarket({ collection: mfl, searchParams: { lage: "all" } }))
    expect(out).toContain("$4.08–$7.62 for age")
    expect(out).toContain("multiplied by 0.33 for age 34")
    expect(out).toContain("of about the same age when minted")
    expect(out).toContain("no range is raised for a young Player")
    expect(out).not.toContain("Age is not in the comparison yet")
  })
})

describe("2026-12-11 — Listed now on an MFL Player page", () => {
  const walk = new Date(Date.now() - 3 * 3600_000).toISOString()
  const l = (over: Record<string, unknown>) => ({ listingId: 1, playerId: 5, name: "Other CB", overall: 81, positions: ["CB"], age: 26, priceUsd: 22, listedAt: walk, isThisPlayer: false, ...over })

  it("lists this Player's own price first and the cheapest others, worded as the 3-day census", async () => {
    reads.similar.mockResolvedValue({ ok: true, value: { walkFinishedAt: walk, openInGroup: 4, rows: [l({ listingId: 9, playerId: 93952, name: "Satoshi Miyoshi", priceUsd: 40, isThisPlayer: true }), l({})] } })
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(reads.similar).toHaveBeenCalledWith(93952, 8)
    expect(out).toContain('data-similar="ok"')
    expect(out).toContain("This Player is listed for $40")
    expect(out).toContain("3 other DEF Players rated 81 are listed; the 1 cheapest:")
    expect(out).toContain("Other CB")
    expect(out).toContain("created in the 3 days before")
  })

  it("three states: a stale census says it can't tell (never 'none listed'); a failed read is unavailable; a fresh empty census says none", async () => {
    reads.similar.mockResolvedValue({ ok: true, value: null })
    let out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain('data-similar="stale"')
    expect(out).not.toContain("is listed.")
    reads.similar.mockResolvedValue({ ok: false, error: "timeout" })
    out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain('data-similar="unavailable"')
    expect(out).not.toContain("No DEF Player")
    reads.similar.mockResolvedValue({ ok: true, value: { walkFinishedAt: walk, openInGroup: 0, rows: [] } })
    out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain("No DEF Player rated 81 is listed.")
  })

  it("a Club page never asks", async () => {
    reads.item.mockResolvedValue({ ok: true, value: { kind: "club", nft_id: 7, name: "FC", image_url: null, traits: {}, overall: null, positions: null, division: 3, holder_address: null, holder_checked_at: null, traits_read_at: null } })
    await html(ItemDetail({ collection: mfl, kind: "club", nftId: 7 }))
    expect(reads.similar).not.toHaveBeenCalled()
  })
})

describe("2026-12-11 — an MFL Club's owner", () => {
  const club = { kind: "club", nft_id: 7, name: "FC Test", image_url: null, traits: {}, overall: null, positions: null, division: 3, holder_address: null, holder_checked_at: null, traits_read_at: null }
  const best = Array.from({ length: 11 }, (_, i) => ({ nft_id: 100 + i, name: `P${i}`, overall: 90 - i, positions: ["CB"] }))
  const owner = { address: "0xc02fb68a02649614", checkedAt: new Date().toISOString(), source: "wallet_check", username: "fcfan", kind: "collector", counted: true, clubs: 3, players: 120, bestOverall: 90, top11Avg: 85, rated85Plus: 6, statsAt: new Date().toISOString(), best }

  it("names the holder, links the binder, and says the wallet's Players are not the Club's lineup", async () => {
    reads.item.mockResolvedValue({ ok: true, value: club })
    reads.owner.mockResolvedValue({ ok: true, value: owner })
    const out = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 7 }))
    expect(reads.owner).toHaveBeenCalledWith(7)
    expect(out).toContain('data-owner="collector"')
    expect(out).toContain("@fcfan")
    expect(out).toContain("/mfl/collection?wallet=0xc02fb68a02649614")
    expect(out).toContain("120 Players and 3 Clubs; its best 11 average 85.0, 6 rated 85+")
    expect(out).toContain("not this Club&#x27;s lineup")
    expect(out).toContain("P10")
  })

  it("three states: no holder says not found (never 'nobody owns it'); a failed read is unavailable; an uncounted wallet gives no numbers", async () => {
    reads.item.mockResolvedValue({ ok: true, value: club })
    let out = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 7 }))
    expect(out).toContain('data-owner="not-found"')
    reads.owner.mockResolvedValue({ ok: false, error: "timeout" })
    out = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 7 }))
    expect(out).toContain('data-owner="unavailable"')
    expect(out).not.toContain("Held by")
    reads.owner.mockResolvedValue({ ok: true, value: { ...owner, counted: false, players: null, clubs: null, top11Avg: null, rated85Plus: null, best: [] } })
    out = await html(ItemDetail({ collection: mfl, kind: "club", nftId: 7 }))
    expect(out).toContain("hasn&#x27;t counted what else this wallet holds")
    expect(out).not.toContain("0 Players")
  })

  it("a Player page never asks", async () => {
    await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(reads.owner).not.toHaveBeenCalled()
  })
})

describe("2026-12-24 — a Player's age counts the season turns since it was read", () => {
  const read = { readAge: 31, readAt: "2026-12-07T05:00:00Z", turnsSince: 1, turnAt: "2026-12-08T23:47:59.000Z" }
  it("shows the age now, and lowers the range for THAT age (31 when read would not have been lowered)", async () => {
    reads.age.mockResolvedValue({ ok: true, value: { ...read, age: 32 } })
    reads.mult.mockResolvedValue({ ok: true, value: [{ age_band: 5, sales: 900, multiplier: 0.5 }] })
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain("Age 32")
    expect(out).not.toContain("Age 31")
    expect(out).toContain("plus a year for each season turn since")
    expect(out).not.toContain('data-age-stale="true"')
    expect(out).toContain("lowered for age 32")
  })
  it("a turn MFL scheduled that RPC has not seen: the age as read, with its date, and no adjustment", async () => {
    reads.age.mockResolvedValue({ ok: true, value: { ...read, age: null, turnsSince: 0, turnAt: null } })
    reads.mult.mockClear()
    const out = await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))
    expect(out).toContain('data-age-stale="true"')
    expect(out).toContain("Age 31 when read Dec 6, 2026")
    expect(out).not.toContain("lowered for age")
    expect(reads.mult).not.toHaveBeenCalled()
  })
})

describe("2026-12-11 — MFL biggest buyers", () => {
  it("lists buyers by username or short address with their biggest buy; a failed read is unavailable, never an empty board", async () => {
    reads.buyers.mockResolvedValue({ ok: true, value: { days: 7, buyers: 711, usd: 78367.86, top: [
      { address: "0xe04fdae7b83e185b", username: null, usd: 1873, purchases: 2, players: 2, clubs: 0, packsResale: 0, packsFromMflUsd: 0, biggestUsd: 1073, biggest: { kind: "player", nft_id: 101300, name: "Eugen Wittmann" } },
      { address: "0x51a18ba11c0c087e", username: "packrat", usd: 1314, purchases: 14, players: 0, clubs: 1, packsResale: 13, packsFromMflUsd: 0, biggestUsd: 200, biggest: null },
    ] } })
    let out = await html(ItemOverview({ collection: mfl }))
    expect(reads.buyers).toHaveBeenCalledWith(7, 10)
    expect(out).toContain('data-panel="mfl-top-buyers"')
    expect(out).toContain("711 wallets bought MFL items for $78,367.86")
    expect(out).toContain("@packrat")
    expect(out).toContain("/mfl/item/player/101300")
    reads.buyers.mockResolvedValue({ ok: false, error: "timeout" })
    out = await html(ItemOverview({ collection: mfl }))
    expect(out).not.toContain('data-panel="mfl-top-buyers"')
    expect(out).toContain("biggest buyers")
  })
})

describe("MFL season-turn notice on the overview (2026-12-11; recorded turns 2026-12-24)", () => {
  const at = (iso: string) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)) }
  afterEach(() => vi.useRealTimers())
  it("the recorded Season 19 turn shows for 45 days, whether or not the detector's read worked, then stops", async () => {
    at("2026-12-24T18:00:00Z")
    reads.turn.mockResolvedValue({ ok: true, value: null })
    const out = await html(ItemOverview({ collection: mfl }))
    expect(out).toContain('data-fact="season-turn"')
    expect(out).toContain("turned on Dec 8, 2026")
    reads.turn.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemOverview({ collection: mfl }))).toContain("turned on Dec 8, 2026")
    at("2027-02-01T18:00:00Z")
    expect(await html(ItemOverview({ collection: mfl }))).not.toContain('data-fact="season-turn"')
    // A later turn the detector has seen takes over.
    reads.turn.mockResolvedValue({ ok: true, value: "2027-01-20T08:00:00Z" })
    expect(await html(ItemOverview({ collection: mfl }))).toContain("turned on Jan 20, 2027")
  })
  it("never on BALLERZ", async () => {
    expect(await html(ItemOverview({ collection: ballerz }))).not.toContain('data-fact="season-turn"')
  })
})

describe("2026-12-24 — moving between MFL's collections", () => {
  it("the overview's totals open each collection", async () => {
    const out = await html(ItemOverview({ collection: mfl }))
    for (const v of ["players", "clubs", "packs"]) expect(out).toContain(`data-mfl-door="${v}"`)
    expect(await html(ItemOverview({ collection: ballerz }))).not.toContain("data-mfl-door")
  })

  it("each Market section reads only its own data", async () => {
    reads.catalog.mockClear(); reads.sales.mockClear(); reads.pool.mockClear()
    await html(ItemMarket({ collection: mfl, searchParams: { view: "clubs" } }))
    expect(reads.catalog).not.toHaveBeenCalled(); expect(reads.sales).not.toHaveBeenCalled(); expect(reads.pool).not.toHaveBeenCalled()
    await html(ItemMarket({ collection: mfl, searchParams: {} }))
    expect(reads.catalog).toHaveBeenCalledTimes(1); expect(reads.sales).not.toHaveBeenCalled(); expect(browse.types).not.toHaveBeenCalled()
  })

  it("rating bands: a band sets both ends, the chosen one is lit and clears itself", async () => {
    const out = await html(ItemMarket({ collection: mfl, searchParams: { cmin: "75", cmax: "84", cpos: "cb" } }))
    expect(out).toContain('href="/mfl/market?cmin=85&amp;cpos=CB#catalog"')
    const lit = out.match(/<a[^>]*aria-current="true"[^>]*>75–84</)?.[0] ?? ""
    expect(lit).toContain('href="/mfl/market?cpos=CB#catalog"')
  })

  it("a Pack links to its type; a Club to its division; a Player to others like it; a failed type read shows no line", async () => {
    browse.packType.mockResolvedValue({ ok: true, value: { id: 51, templateIds: [51, 99], name: "Standard Pack", tier: "STANDARD", imageUrl: null, openable: true, slots: [], minted: 1, readAt: null } })
    expect(await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 5 }))).toContain('href="/mfl/item/pack-type/51"')
    browse.packType.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(ItemDetail({ collection: mfl, kind: "pack", nftId: 5 }))).not.toContain('data-fact="pack-type"')
    expect(await html(ItemDetail({ collection: mfl, kind: "player", nftId: 93952 }))).toContain('href="/mfl/market?cmin=81&amp;cmax=81&amp;cpos=CB#catalog"')
    reads.item.mockResolvedValue({ ok: true, value: { kind: "club", nft_id: 7, name: "Meta Mercenaries", image_url: null, traits: null, overall: null, positions: null, division: 4, holder_address: null, holder_checked_at: null, traits_read_at: null } })
    expect(await html(ItemDetail({ collection: mfl, kind: "club", nftId: 7 }))).toContain('href="/mfl/market?view=clubs&amp;division=4"')
  })
})
