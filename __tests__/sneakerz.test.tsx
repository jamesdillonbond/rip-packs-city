// @vitest-environment jsdom
//
// BALLERZ Sneakerz (Gaia set 7, 2026-12-11). Pinned:
//   * the catalog row: team only for a team colorway (style minus its code), a negative drip kept;
//   * a Sneaker page from its template: traits with shares, jump rank, holder states, no price;
//   * a team colorway shows that team's Ballerz (a Streetball team match); a failed read says so;
//   * the catalog sorts rarity by Gaia's tier column and keeps its filters in the pager;
//   * the binder names team matches only where a wallet holds both;
//   * the overview panel words holders as found, and a failed read never reads as "none".
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { ReactElement } from "react"

const reads = vi.hoisted(() => ({ profile: vi.fn(), tplForNft: vi.fn(), list: vi.fn(), facets: vi.fn(), ballerz: vi.fn(), asks: vi.fn(), sales: vi.fn(), streetball: vi.fn(), ballerTpls: vi.fn() }))
vi.mock("@/lib/flow-items/sneakerz-read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/sneakerz-read")>()
  return {
    ...actual,
    readSneakerProfile: (...a: unknown[]) => reads.profile(...a),
    readSneakerTemplateForNft: (...a: unknown[]) => reads.tplForNft(...a),
    readSneakerz: (...a: unknown[]) => reads.list(...a),
    readSneakerzFacets: (...a: unknown[]) => reads.facets(...a),
  }
})
vi.mock("@/lib/flow-items/read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/read")>()
  return { ...actual, readBallerz: (...a: unknown[]) => reads.ballerz(...a), readBallerAsks: (...a: unknown[]) => reads.asks(...a), readSales: (...a: unknown[]) => reads.sales(...a), readBallerTemplatesForNfts: (...a: unknown[]) => reads.ballerTpls(...a) }
})
vi.mock("@/lib/flow-items/streetball", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/streetball")>()
  return { ...actual, readStreetballSummary: (...a: unknown[]) => reads.streetball(...a) }
})
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { SneakerDetail, SneakerzMarket, SneakerzOverviewPanel } from "@/components/item-collection/SneakerViews"
import { sneakerTeam, sneakerzRow } from "@/lib/flow-items/catalog"
import { teamMatches, sneakerLine } from "@/components/item-collection/ItemBinder"

const sneaker = { template_id: 30709, sneaker_number: 9965, title: "Sneakerz #9965", rarity: "Uncommon", design: "Lowtop", style: "D.C. Dobermans 701", enhancement: "None", accessory: "Ivy with Flowers", background: "Lavender Night", team: "D.C. Dobermans", dripfactor: 3, jump: 75, image_url: "https://ipfs.filebase.io/ipfs/QmW8C4cHRq2mPcTVMPphwpf3RyQ5rYJAB3bERNsbLLYaEM/9965.png" }
const profile = { sneaker: { ...sneaker, rarity_score: 9800.5, rarity_rank: 1014 }, total: 20735, jump_rank: 14476, counts: { rarity: 5400, design: 5676, enhancement: 14493, accessory: 40, background: 1250, dripfactor: 4096, team: 120 }, nft: null as null | Record<string, unknown> }
const baller = { template_id: 1741, set_id: 2, baller_number: 1769, title: "BALLER #1769", team: "D.C. Dobermans", role: "Player", body: "Human IV", hair: null, jersey: null, accessories: null, jersey_number: "26", shooting: 84, playmaking: 85, defense: 82, dunks: 88, overall: 84.8, image_url: null, rarity_score: null, rarity_rank: null }

async function html(el: Promise<ReactElement | null> | ReactElement) {
  const e = await el
  return e ? renderToStaticMarkup(e) : ""
}

beforeEach(() => {
  for (const f of Object.values(reads)) f.mockReset()
  reads.profile.mockResolvedValue({ ok: true, value: profile })
  reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [baller], total: 1 } })
  reads.facets.mockResolvedValue({ ok: true, value: { total: 20735, nfts: 20736, rarities: [{ v: "Iconic", n: 501 }], designs: [], enhancements: [], teams: [] } })
  reads.list.mockResolvedValue({ ok: true, value: { rows: [sneaker], total: 20735 } })
  reads.asks.mockResolvedValue({ ok: true, value: [] })
  reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
  reads.streetball.mockResolvedValue({ ok: false, error: "no chain in tests" })
  reads.ballerTpls.mockResolvedValue({ ok: true, value: new Map() })
})

describe("catalog row", () => {
  it("names a team only for a team colorway, and keeps a negative drip factor", () => {
    expect(sneakerTeam({ teamcolor: "Yes", style: "D.C. Dobermans 701" })).toBe("D.C. Dobermans")
    expect(sneakerTeam({ teamcolor: "No", style: "D.C. Dobermans 701" })).toBeNull()
    expect(sneakerTeam({ teamcolor: "Yes", style: "900" })).toBeNull()
    const r = sneakerzRow(10019, { id: "1", rarity: "Common", dripfactor: "-1", jump: "95", teamcolor: "No", style: "900", img: "ipfs://cid/1.png" }, "now")
    expect(r).toMatchObject({ template_id: 10019, set_id: 7, sneaker_number: 1, dripfactor: -1, jump: 95, team: null, minted: null })
  })
})

describe("SneakerDetail", () => {
  it("renders from its template: traits with shares, jump rank, the official link, and no price", async () => {
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(out).toContain("Sneaker #9965")
    expect(out).toContain("Rank 14,476 of 20,735 · top 70%")
    expect(out).toContain("5,400 · 26.0%")
    expect(out).toContain('href="https://ballerz.com/sneakerz/9965"')
    expect(out).toContain("Sneakerz are not priced")
    expect(out).toContain("Trait rarity")
    expect(out).toContain("#1,014")
    expect(out).not.toMatch(/FMV|\$\d/)
    // Not located: the holder says so, and so does the sales history (sales are recorded by NFT).
    expect(out.match(/data-state="not-located"/g)?.length).toBe(2)
  })

  it("says what it adds in Streetball, from the contract's rules, with the team match", async () => {
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    // Uncommon, jump 75, drip 3: Dunks +1 · Playmaking +1 · Defense +1.
    expect(out).toContain("this Sneaker adds Dunks +1 · Playmaking +1 · Defense +1.")
    expect(out).toContain("On a D.C. Dobermans Baller it adds Playmaking +1 and Defense +1 more")
  })

  it("a Team Flow colorway reads both Team Flow (M) and (W) Ballerz", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, sneaker: { ...sneaker, team: "Team Flow", style: "Team Flow 900" } } })
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(reads.ballerz).toHaveBeenCalledWith(expect.objectContaining({ team: "Team Flow (M)" }))
    expect(reads.ballerz).toHaveBeenCalledWith(expect.objectContaining({ team: "Team Flow (W)" }))
    expect(out).toContain("All Team Flow (W) Ballerz")
  })

  it("a team colorway lists that team's Ballerz; a failed read says so, never 'no Ballerz'", async () => {
    expect(await html(SneakerDetail({ templateId: 30709, nftId: null }))).toContain('href="/ballerz/item/baller/t1741"')
    expect(reads.ballerz).toHaveBeenCalledWith(expect.objectContaining({ team: "D.C. Dobermans" }))
    reads.ballerz.mockResolvedValue({ ok: false, error: "down" })
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(out).toContain('data-state="read-failed"')
    expect(out).not.toContain("No Baller plays")
  })

  it("an unread NFT id says RPC hasn't located it; an unknown template says no such Sneaker", async () => {
    reads.tplForNft.mockResolvedValue({ ok: true, value: null })
    expect(await html(SneakerDetail({ templateId: null, nftId: 37627 }))).toContain('data-state="unknown-nft"')
    reads.profile.mockResolvedValue({ ok: true, value: null })
    expect(await html(SneakerDetail({ templateId: 1, nftId: null }))).toContain('data-state="no-such-sneaker"')
  })

  it("a located Sneaker names its holder and links the binder", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 37627, holder_address: "0xf5dac02e7209e709", holder_checked_at: null, username: "hooper", label: null } } })
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(out).toContain("@hooper")
    expect(out).toContain('href="/ballerz/collection?wallet=0xf5dac02e7209e709"')
    // Its sales are read by NFT as Sneaker sales; none recorded says so plainly, a failed read never says "no sale".
    expect(reads.sales).toHaveBeenLastCalledWith("8ea6e910-7755-4130-8372-59693ee9b187", { kind: "sneaker", nftId: 37627, limit: 50 })
    expect(out).toContain("No sale of this Sneaker on Dapper")
    reads.sales.mockResolvedValue({ ok: false, error: "down" })
    const failed = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(failed).not.toContain("No sale of this Sneaker")
  })

  it("a Sneaker on Flow EVM says bridged, links OpenSea and the token, and offers no binder", async () => {
    const evm = "0x000000000000000000000002b50a1bf95dfb33ee"
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 37622, holder_address: evm, holder_checked_at: null, username: null, label: null } } })
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(out).toContain('data-state="on-evm"')
    expect(out).toContain("https://opensea.io/item/flow/0x798b0effe43a1144acf1be107f2e04bc5688fab6/37622")
    expect(out).not.toContain("/ballerz/collection?wallet=")
    expect(out).not.toContain('data-state="opensea-ask"')
    // With an ask RPC saw on OpenSea: worded as an asking price, read for this NFT as a Sneaker.
    reads.asks.mockResolvedValue({ ok: true, value: [{ nft_id: 37622, template_id: 30709, name: "Sneaker #9965", price_usd: 10, price_native: 1000, currency: "FLOW", seller_name: null, venue_url: "u", last_seen_at: new Date().toISOString() }] })
    const listed = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(reads.asks).toHaveBeenLastCalledWith(37622, undefined, "sneaker")
    expect(listed).toContain("Listed on OpenSea for 1,000 FLOW")
    expect(listed).toContain("not what a Sneaker sells for")
  })
})

describe("SneakerzMarket", () => {
  it("passes filters and sort through, links cards by template, and keeps the kind in the pager", async () => {
    const out = await html(SneakerzMarket({ searchParams: { kind: "sneaker", rarity: "Iconic", sort: "rarity" } }))
    expect(reads.list).toHaveBeenCalledWith(expect.objectContaining({ rarity: "Iconic", sort: "rarity", limit: 48, offset: 0 }))
    expect(out).toContain('href="/ballerz/item/sneaker/t30709"')
    expect(out).toContain("kind=sneaker&amp;rarity=Iconic&amp;sort=rarity&amp;page=2")
  })

  it("a failed list read says so; a number with no Sneaker says that", async () => {
    reads.list.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(SneakerzMarket({ searchParams: { kind: "sneaker" } }))).toContain('data-state="read-failed"')
    reads.list.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    expect(await html(SneakerzMarket({ searchParams: { kind: "sneaker", number: "99999" } }))).toContain("No Sneaker has the number 99999.")
  })

  // 2026-12-25: `?number=5&page=2` read "No Sneaker has the number 5." about a Sneaker that is on page 1.
  it("an empty page past the first says the PAGE is empty and claims nothing about the catalog", async () => {
    reads.list.mockResolvedValue({ ok: true, value: { rows: [], total: 1 } })
    const out = await html(SneakerzMarket({ searchParams: { kind: "sneaker", number: "5", page: "2" } }))
    expect(out).toContain('data-state="past-the-end"')
    expect(out).toContain("Nothing on page 2.")
    expect(out).toContain('href="/ballerz/market?kind=sneaker&amp;number=5"')
    expect(out).not.toContain("No Sneaker has the number")
    expect(out).not.toContain("No Sneakerz match these filters")
    // CONTROL: the first page still owns the empty state.
    const first = await html(SneakerzMarket({ searchParams: { kind: "sneaker", number: "5" } }))
    expect(first).toContain("No Sneaker has the number 5.")
    expect(first).not.toContain('data-state="past-the-end"')
  })
})

describe("SneakerzOverviewPanel", () => {
  const value = { total: 20735, located: 16500, holders: 2100, system_held: 0, evm_held: 2, evm_wallets: 1, oldest_check: null, by_rarity: [{ rarity: "Iconic", n: 501, located: 400 }], top: [{ holder_address: "0xf5dac02e7209e709", username: null, sneakerz: 165, iconic: 2, legendary: 9, team_colorways: 30 }] }
  it("words holders as found, with rarity counts and a top-holder table", async () => {
    const out = await html(<SneakerzOverviewPanel summary={{ ok: true, value }} />)
    expect(out).toContain("RPC has found 16,500 of them in 2,100 wallets it knows (not every holder)")
    expect(out).toContain("400 found")
    expect(out).toContain("0xf5da…e709")
    expect(out).toContain("2 more are bridged to Flow EVM, in 1 wallet there")
    const withAsks = await html(<SneakerzOverviewPanel summary={{ ok: true, value }} asks={{ ok: true, value: [{ nft_id: 37622, template_id: 30709, name: "Sneaker #9965", price_usd: 10, price_native: 1000, currency: "FLOW", seller_name: null, venue_url: "u", last_seen_at: new Date().toISOString() }] }} />)
    expect(withAsks).toContain('href="/ballerz/item/sneaker/t30709"')
    expect(withAsks).toContain("Asking prices, not what Sneakerz sell for.")
  })
  it("a failed read says so and claims nothing", async () => {
    const out = await html(<SneakerzOverviewPanel summary={{ ok: false, error: "down" }} />)
    expect(out).toContain('data-state="read-failed"')
    expect(out).not.toMatch(/has found|not located any/)
  })
})

describe("binder", () => {
  const held = (traits: Record<string, unknown>, kind: "sneaker" | "baller" = "sneaker") => ({ kind, nft_id: "1", read: true, name: null, image_url: null, overall: null, positions: null, division: null, traits })
  it("a team match needs a Baller AND a Sneaker in that team's colors", () => {
    const items = [held({ teamcolor: "Yes", style: "D.C. Dobermans 701" }), held({ teamcolor: "Yes", style: "Portland Bats 702" }), held({ teamcolor: "No", style: "Seattle Scream 9" })]
    expect(teamMatches(["D.C. Dobermans", "Seattle Scream"], items)).toEqual(["D.C. Dobermans"])
    expect(teamMatches([], items)).toEqual([])
    // Streetball: Team Flow colors match a "Team Flow (M)" Baller.
    expect(teamMatches(["Team Flow (M)"], [held({ teamcolor: "Yes", style: "Team Flow 900" })])).toEqual(["Team Flow (M)"])
  })
  it("a Sneaker's card line comes from its traits; none read says so", () => {
    expect(sneakerLine({ rarity: "Custom", design: "Lowtop", jump: "73" })).toBe("Custom · Lowtop · Jump 73")
    expect(sneakerLine(null)).toBe("Traits not read")
  })
})

// 2026-12-11: the weekly Rumble records the Sneaker each entrant laced; a Sneaker page lists those entries.
describe("SneakerDetail — worn in the Rumble", () => {
  const located = { ...profile, nft: { nft_id: 33052, holder_address: "0xf5dac02e7209e709", holder_checked_at: null, username: null, label: null } }
  const entry = { week: 0, index: 0, player: "0x8a62bcb61681ef66", ballerId: 8809, ballerNumber: 8567, team: "D.C. Dobermans", sneakerId: 33052, power: 350, score: 700, place: 1, entrants: 3 }
  it("names the Baller that laced it, its place and power, linked by template", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: located })
    reads.streetball.mockResolvedValue({ ok: true, value: { readAt: "t", today: 1, pickupGames: 0, horseChallenges: 0, shootoutRacks: 0, racks: [], champs: [], rumble: [entry, { ...entry, sneakerId: 1, ballerId: 5 }], rumbleWeek: 10, horseRecent: [], horseOpen: [], pickupWaiting: [] } })
    reads.ballerTpls.mockResolvedValue({ ok: true, value: new Map([[8809, 8830]]) })
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(out).toContain('data-rumble-worn="1"')
    expect(out).toContain('href="/ballerz/item/baller/t8830"')
    expect(out).toContain("Baller #8567")
    expect(out).toContain("won, 3 in the field")
    expect(out).toContain("Laced in Rumble week 1 by")
  })
  it("a failed chain read lists nothing and claims nothing", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: located })
    const out = await html(SneakerDetail({ templateId: 30709, nftId: null }))
    expect(out).not.toContain("data-rumble-worn")
    expect(out).not.toMatch(/never (worn|laced)/i)
  })
})

