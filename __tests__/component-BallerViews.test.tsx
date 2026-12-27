// @vitest-environment jsdom
//
// BALLERZ views (2026-12-06, components/item-collection/BallerViews.tsx). Pinned:
//   * every minted Baller has a page from its template alone — no NFT id needed;
//   * a Baller RPC has not located says so for holder and sales, and names no wallet;
//   * the holder board says "found … of …" and "not every holder" — a census of known wallets;
//   * nothing on these views is a price: a last sale is stated as a past sale.
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { ReactElement } from "react"

const reads = { profile: vi.fn(), tplForNft: vi.fn(), ballerz: vi.fn(), sales: vi.fn(), asks: vi.fn() }
// Streetball reads the chain (lib/flow-items/streetball.ts); no network in a unit test.
const streetball = vi.hoisted(() => ({ summary: vi.fn() }))
vi.mock("@/lib/flow-items/streetball", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/streetball")>()
  return { ...actual, readStreetballSummary: (...a: unknown[]) => streetball.summary(...a) }
})
vi.mock("@/lib/flow-items/read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/read")>()
  return {
    ...actual,
    readBallerProfile: (...a: unknown[]) => reads.profile(...a),
    readBallerTemplateForNft: (...a: unknown[]) => reads.tplForNft(...a),
    readBallerz: (...a: unknown[]) => reads.ballerz(...a),
    readSales: (...a: unknown[]) => reads.sales(...a),
    readBallerAsks: (...a: unknown[]) => reads.asks(...a),
  }
})
const gear = vi.hoisted(() => ({ held: vi.fn() }))
vi.mock("@/lib/flow-items/sneakerz-read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/sneakerz-read")>()
  return { ...actual, readHeldSneakerz: (...a: unknown[]) => gear.held(...a) }
})
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { BallerDetail, BallerzOverviewPanels, BallerzTeamHeader } from "@/components/item-collection/BallerViews"

const baller = { template_id: 1741, set_id: 2, baller_number: 1769, title: "BALLER #1769", team: "Seattle Scream", role: "Player", body: "Human IV", hair: "Cheetah", jersey: "Home", accessories: "None", jersey_number: "26", shooting: 84, playmaking: 85, defense: 82, dunks: 88, overall: 84.8, rarity_score: 412.5, rarity_rank: 812, image_url: "https://ipfs.filebase.io/ipfs/QmaUhmEgy5Znagz2ayY2uyn5Xdbsvzm8PkBM1GghtsXihv/1591.png" }
const profile = {
  baller, total: 9902,
  ranks: { overall: 1047, shooting: 2806, playmaking: 2398, defense: 3704, dunks: 1432 },
  counts: { team: 242, role: 9509, body: 1746, hair: 266, jersey: 4833, accessories: 3372 },
  team_rank: 34, nft: null as null | Record<string, unknown>, sales: { n: 0, last_price_usd: null as number | null, last_sold_at: null as string | null },
}

async function html(el: Promise<ReactElement | null> | ReactElement) {
  const e = await el
  return e ? renderToStaticMarkup(e) : ""
}

beforeEach(() => {
  streetball.summary.mockReset()
  streetball.summary.mockResolvedValue({ ok: false, error: "no chain in tests" })
  for (const f of Object.values(reads)) f.mockReset()
  reads.profile.mockResolvedValue({ ok: true, value: profile })
  // The same-number read (q.number) finds only the Baller itself unless a test says otherwise.
  reads.ballerz.mockImplementation(async (q: { number?: number } = {}) => q.number != null
    ? { ok: true, value: { rows: [baller], total: 1 } }
    : { ok: true, value: { rows: [baller, { ...baller, template_id: 2000, baller_number: 2028 }], total: 242 } })
  reads.sales.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
  reads.asks.mockResolvedValue({ ok: true, value: [] })
  gear.held.mockReset()
  gear.held.mockResolvedValue({ ok: true, value: { rows: [], complete: true } })
})

describe("BallerDetail", () => {
  it("renders a Baller from its template alone: ratings with ranks, trait counts, team links", async () => {
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(reads.profile).toHaveBeenCalledWith(1741)
    expect(out).toContain("Baller #1769")
    expect(out).toContain("84.8")
    expect(out).toContain("Rank 1,047 of 9,902 · top 11%")
    expect(out).toContain("No. 34")
    expect(out).toContain("242 · 2.4%")
    // 2026-12-24: a team has its own page; the catalog filter is one click further.
    expect(out).toContain('href="/ballerz/team/seattle-scream"')
    // A teammate card, linked by template; the Baller itself is not listed as its own teammate.
    expect(out).toContain('href="/ballerz/item/baller/t2000"')
    expect(out).not.toContain('href="/ballerz/item/baller/t1741"')
  })

  it("a Baller RPC has not located says so for holder and sales — no wallet, no sales read", async () => {
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out.match(/data-state="not-located"/g)?.length).toBe(2)
    expect(out).not.toContain("Held by")
    expect(reads.sales).not.toHaveBeenCalled()
  })

  it("a located Baller names its holder by username and links their binder; the last sale is stated as past", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: new Date().toISOString(), username: "windmill_jam19", label: null }, sales: { n: 1, last_price_usd: 150, last_sold_at: "2026-04-22T21:02:08Z" } } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain("@windmill_jam19")
    expect(out).toContain('href="/ballerz/collection?wallet=0xab08c6d1bd71756a"')
    expect(out).toContain("It last sold for $150.00 on Apr 22, 2026.")
    expect(out).toContain("Ballerz are not priced")
    expect(reads.sales).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "baller", nftId: 5402 }))
  })

  it("a holder without a username shows a short address, and a Baller that left its wallet says it was not found since", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: null, label: null } } })
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).toContain("0xab08…756a")
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: null, holder_checked_at: "2026-12-06T19:52:55Z", username: null } } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-state="moved"')
    expect(out).not.toContain("Held by")
  })

  // 2026-12-06: OpenSea's own item page states the ask; RPC reads it once a day.
  const askRow = { nft_id: 8599, template_id: 1741, name: "Baller #1769", price_usd: 568.93, price_native: 50000, currency: "FLOW", seller_name: "KCTFL", venue_url: "https://opensea.io/item/flow/0x798b0effe43a1144acf1be107f2e04bc5688fab6/8599", last_seen_at: new Date().toISOString() }
  const onEvm = { ...profile, nft: { nft_id: 8599, holder_address: "0x000000000000000000000002acd88081197a0529", holder_checked_at: null, username: null, label: null } }

  it("a Baller listed on OpenSea shows the ask as an asking price, in FLOW and dollars, with the OpenSea link", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: onEvm })
    reads.asks.mockResolvedValue({ ok: true, value: [askRow] })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-state="opensea-ask"')
    expect(out).toContain("Listed on OpenSea for 50,000 FLOW (about $568.93)")
    expect(out).toContain("asking price, not what a Baller sells for")
    expect(out).toContain('href="https://opensea.io/item/flow/0x798b0effe43a1144acf1be107f2e04bc5688fab6/8599"')
    expect(reads.asks).toHaveBeenCalledWith(8599)
    expect(out).toContain("Ballerz are not priced")
  })

  it("no ask row, or a failed ask read, makes no claim either way: the OpenSea link only", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: onEvm })
    for (const r of [{ ok: true, value: [] }, { ok: false, error: "timeout" }]) {
      reads.asks.mockResolvedValue(r)
      const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
      expect(out).not.toContain("opensea-ask")
      expect(out).not.toMatch(/[Nn]ot listed/)
      expect(out).toContain("See it on OpenSea")
    }
  })

  it("a Baller in a Flow wallet never reads OpenSea asks", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: null, label: null } } })
    await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(reads.asks).not.toHaveBeenCalled()
  })

  it("a Baller whose NFT is known but was never found in a wallet does not say it 'left' one", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 443, holder_address: null, holder_checked_at: null, username: null, label: null } } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-state="nft-known-not-located"')
    expect(out).not.toContain("left the wallet")
    expect(out).not.toContain("Held by")
  })

  // 2026-12-06: a Baller bridged to Flow EVM is held by a 0x + 40-hex wallet no binder can open.
  it("a Baller on Flow EVM says so, links the EVM explorer and never a binder", async () => {
    const evm = "0x000000000000000000000002acd88081197a0529"
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 8599, holder_address: evm, holder_checked_at: null, username: null, label: null } } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-state="on-evm"')
    expect(out).toContain("Bridged to Flow EVM, where it can be listed on OpenSea")
    expect(out).toContain('href="https://evm.flowscan.io/token/0x798b0effe43a1144acf1be107f2e04bc5688fab6/instance/8599"')
    expect(out).not.toContain(`/ballerz/collection?wallet=${evm}`)
    expect(out).not.toContain("Held by")
  })

  // 2026-12-06: 23 Gaia set 3 Ballerz sit in the project's own wallet (a Gaia set creator).
  it("a Baller in a system wallet names whose wallet it is and never says 'Held by'", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 30937, holder_address: "0x9eef2e4511390ce4", holder_checked_at: null, username: null, label: "BALLERZ project wallet" } } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-state="system-wallet"')
    expect(out).toContain("In the BALLERZ project wallet (")
    expect(out).toContain("not a collector")
    expect(out).not.toContain("Held by")
  })

  it("the NFT-id URL resolves to the same page; an NFT RPC never read says it can't tell which Baller it is", async () => {
    reads.tplForNft.mockResolvedValue({ ok: true, value: 1741 })
    expect(await html(BallerDetail({ templateId: null, nftId: 5402 }))).toContain("Baller #1769")
    reads.tplForNft.mockResolvedValue({ ok: true, value: null })
    const out = await html(BallerDetail({ templateId: null, nftId: 999 }))
    expect(out).toContain('data-state="unknown-nft"')
    expect(out).not.toContain("Baller #1769")
  })

  it("a failed read says it failed; a template no Baller was minted from says so", async () => {
    reads.profile.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).toContain('data-state="read-failed"')
    reads.tplForNft.mockResolvedValue({ ok: false, error: "timeout" })
    expect(await html(BallerDetail({ templateId: null, nftId: 5402 }))).toContain('data-state="read-failed"')
    reads.profile.mockResolvedValue({ ok: true, value: null })
    expect(await html(BallerDetail({ templateId: 5, nftId: null }))).toContain('data-state="no-such-baller"')
  })

  it("a Baller outside the main set names its set", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, baller: { ...baller, set_id: 1 } } })
    expect(await html(BallerDetail({ templateId: 1, nftId: null }))).toContain("Gaia set 1")
  })

  it("links the other Ballerz Gaia gave the same number, naming each one's set", async () => {
    const twin = { ...baller, template_id: 1, set_id: 1, team: "Anaheim Yachts" }
    reads.ballerz.mockImplementation(async (q: { number?: number } = {}) => q.number != null
      ? { ok: true, value: { rows: [twin, baller], total: 2 } }
      : { ok: true, value: { rows: [baller], total: 1 } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-state="shared-number"')
    expect(out).toContain('href="/ballerz/item/baller/t1"')
    expect(out).toContain("Anaheim Yachts (Gaia set 1)")
    expect(reads.ballerz).toHaveBeenCalledWith(expect.objectContaining({ number: 1769 }))
    // From the twin's side the main-set Baller is the one linked.
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, baller: twin } })
    const other = await html(BallerDetail({ templateId: 1, nftId: null }))
    expect(other).toContain('href="/ballerz/item/baller/t1741"')
    expect(other).toContain("Seattle Scream (main set)")
  })

  it("says nothing about a shared number when no other Baller has it, or when that read failed", async () => {
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).not.toContain("shared-number")
    reads.ballerz.mockImplementation(async (q: { number?: number } = {}) => q.number != null
      ? { ok: false, error: "timeout" }
      : { ok: true, value: { rows: [baller], total: 1 } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).not.toContain("shared-number")
    expect(out).not.toContain("more than one Baller")
  })
})

describe("BallerzOverviewPanels", () => {
  const facets = { ok: true as const, value: { total: 9902, teams: [{ team: "Oregon Wagons", n: 9 }], bodies: [], roles: [] } }
  const summary = { ok: true as const, value: { sales: { n: 48, transfers: 1, first_at: "2026-01-24T23:19:05Z", last_at: "2026-04-22T21:02:08Z", median_usd: 41, max_usd: 1000, volume_usd: 5851.71 }, top_rated: [baller] } }
  const board = { ok: true as const, value: { total: 9902, located: 6100, holders: 640, system_held: 23, evm_held: 0, evm_wallets: 0, oldest_check: null, newest_check: null, top: [{ holder_address: "0xab08c6d1bd71756a", username: "windmill_jam19", ballerz: 137, best_overall: 95.5, teams: 40 }, { holder_address: "0xf9a553d3cf85a4f4", username: null, ballerz: 66, best_overall: 91.5, teams: 30 }] } }

  it("the holder board is worded as what RPC found, by username where known", async () => {
    const out = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} />)
    expect(out).toContain("RPC has found 6,100 of 9,902 Ballerz in 640 wallets")
    expect(out).toContain("this is not every holder")
    expect(out).toContain("23 more are in the BALLERZ project&#x27;s own wallet")
    expect(out).toContain("@windmill_jam19")
    expect(out).toContain("0xf9a5…a4f4")
    expect(out).toContain("Oregon Wagons · 9")
  })

  it("Ballerz bridged to Flow EVM are counted apart, and not mentioned when there are none", async () => {
    expect(await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} />)).not.toContain("more are bridged to Flow EVM")
    const withEvm = { ok: true as const, value: { ...board.value, evm_held: 17, evm_wallets: 6 } }
    expect(await html(<BallerzOverviewPanels facets={facets} summary={summary} board={withEvm} />)).toContain("17 more are bridged to Flow EVM, in 6 wallets there, where OpenSea lists them.")
  })

  it("OpenSea asks are listed as asking prices; none, or a failed read, shows no list", async () => {
    const ask = { nft_id: 2557, template_id: 2577, name: "Baller #1749", price_usd: 568.93, price_native: 50000, currency: "FLOW", seller_name: null, venue_url: "u", last_seen_at: new Date().toISOString() }
    const out = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} asks={{ ok: true, value: [ask] }} />)
    expect(out).toContain('data-state="opensea-asks"')
    expect(out).toContain('href="/ballerz/item/baller/t2577"')
    expect(out).toContain("for 50,000 FLOW (about $568.93)")
    expect(out).toContain("Asking prices, not what Ballerz sell for.")
    expect(await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} asks={{ ok: true, value: [] }} />)).not.toContain("opensea-asks")
    expect(await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} asks={{ ok: false, error: "x" }} />)).not.toContain("opensea-asks")
  })

  it("recorded sales are history with their dates, and no figure is called a price or value", async () => {
    const out = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} />)
    expect(out).toContain("Jan 24, 2026 – Apr 22, 2026")
    expect(out).toContain("$41.00")
    expect(out).toContain("not a price for a Baller today")
    expect(out).toContain("1 more changed wallets for a cent or two")
    expect(out).not.toMatch(/FMV|worth|valued at/i)
  })

  it("each panel fails on its own: a failed board does not hide the top-rated Ballerz, and never reads as 'no holders'", async () => {
    const out = await html(<BallerzOverviewPanels facets={null} summary={summary} board={{ ok: false, error: "down" }} />)
    expect(out).toContain("Baller #1769")
    expect(out).toContain('data-state="read-failed"')
    expect(out).not.toContain("has not located any")
    const none = await html(<BallerzOverviewPanels facets={null} summary={{ ok: false, error: "x" }} board={{ ok: true, value: { ...board.value, located: 0, holders: 0, top: [] } }} />)
    expect(none).toContain("has not located any Ballerz")
    expect(none.match(/data-state="read-failed"/g)?.length).toBe(2)
  })
})

describe("BallerzTeamHeader (2026-12-06)", () => {
  const team = { team: "Portland Bats", ballerz: 222, avg_overall: 80.1, best_overall: 96.3, located: 140, holders: 88, top: [{ holder_address: "0xab08c6d1bd71756a", username: "windmill_jam19", ballerz: 6 }, { holder_address: "0xf9a553d3cf85a4f4", username: null, ballerz: 4 }] }

  it("shows the team's size and ratings, found-of-total, and top holders by username", async () => {
    const out = await html(<BallerzTeamHeader team={{ ok: true, value: team }} />)
    expect(out).toContain("Portland Bats")
    expect(out).toContain("140 of 222")
    expect(out).toContain("among wallets RPC knows")
    expect(out).toContain("@windmill_jam19")
    expect(out).toContain("(6)")
    expect(out).toContain("0xf9a5…a4f4")
  })

  it("says when a kept header was read, and says nothing where the answer carries no time (2026-12-26)", async () => {
    const readAt = new Date(Date.now() - 3 * 3_600_000).toISOString()
    const out = await html(<BallerzTeamHeader team={{ ok: true, value: { ...team, read_at: readAt } }} />)
    expect(out).toContain(`data-team-read-at="${readAt}"`)
    expect(out).toContain("Wallet figures read 3 h ago.")
    // The time is also there when no Baller of the team is in a wallet RPC knows.
    const none = await html(<BallerzTeamHeader team={{ ok: true, value: { ...team, located: 0, holders: 0, top: [], read_at: readAt } }} />)
    expect(none).toContain("Wallet figures read 3 h ago.")
    const bare = await html(<BallerzTeamHeader team={{ ok: true, value: team }} />)
    expect(bare).not.toContain("Wallet figures read")
    expect(bare).not.toContain("data-team-read-at")
  })

  it("three states: none located says so, a failed read says so, an unknown team renders nothing", async () => {
    const none = await html(<BallerzTeamHeader team={{ ok: true, value: { ...team, located: 0, holders: 0, top: [] } }} />)
    expect(none).toContain('data-state="none-located"')
    expect(none).toContain("0 of 222")
    expect(await html(<BallerzTeamHeader team={{ ok: false, error: "x" }} />)).toContain('data-state="read-failed"')
    expect(await html(<BallerzTeamHeader team={{ ok: true, value: null }} />)).toBe("")
  })

  it("links the team's Sneakerz colorways (2026-12-11); a failed or zero read shows no tile", async () => {
    const out = await html(<BallerzTeamHeader team={{ ok: true, value: team }} sneakerz={{ ok: true, value: { total: 120 } }} />)
    expect(out).toContain('href="/ballerz/market?kind=sneaker&amp;team=Portland%20Bats"')
    expect(out).toContain("Sneakerz in team colors")
    expect(out).toContain("120")
    expect(await html(<BallerzTeamHeader team={{ ok: true, value: team }} sneakerz={{ ok: false, error: "x" }} />)).not.toContain("Sneakerz in team colors")
    expect(await html(<BallerzTeamHeader team={{ ok: true, value: team }} sneakerz={{ ok: true, value: { total: 0 } }} />)).not.toContain("Sneakerz in team colors")
  })
})

// 2026-12-11: rarity, the official ballerz.com link, the slab, and Streetball.
describe("BallerDetail — rarity, official page, slab, Streetball (2026-12-11)", () => {
  const racks = (nft: number) => ({
    readAt: new Date().toISOString(), today: 20799, pickupGames: 26, horseChallenges: 15, shootoutRacks: 300,
    racks: [
      { day: 20744, player: "0x2d03fb6a06690a82", ballerId: nft, ballerNumber: 1769, points: 18 },
      { day: 20750, player: "0x2d03fb6a06690a82", ballerId: nft, ballerNumber: 1769, points: 21 },
      { day: 20750, player: "0x371b35bf4d4c9001", ballerId: 99, ballerNumber: 1, points: 22 },
    ],
    champs: [],
    rumble: [] as Array<Record<string, unknown>>,
    rumbleWeek: 10, horseRecent: [], horseOpen: [], pickupWaiting: [], season: null, pickupSalaryCap: null,
  })

  it("states the rarity rank with its method, and links the Baller's page on ballerz.com by number", async () => {
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain("#812")
    expect(out).toContain("Rarity #812 of 9,902 (score 412.5)")
    expect(out).toContain("Ratings are not part of it")
    expect(out).toContain('href="https://ballerz.com/ballerz/1769"')
    expect(out).not.toContain("It shows one Baller per number")
  })

  it("the hero is the interactive slab; its back carries ratings and rarity, never a price", async () => {
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain("SHT")
    expect(out).toContain("#812 of 9,902")
    expect(out).not.toMatch(/FMV|\$\d/)
  })

  it("an unlocated Baller never reads Streetball; a located one lists its racks on the daily boards, best first", async () => {
    await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(streetball.summary).not.toHaveBeenCalled()
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: null, label: null } } })
    streetball.summary.mockResolvedValue({ ok: true, value: racks(5402) })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-streetball-racks="2"')
    expect(out).toContain("On the daily Shootout board 2 times; best rack 21 points (Oct 24, 2026).")
    expect(out).toContain("not every rack")
  })

  it("no rack, or a failed Streetball read, shows no Streetball section — never 'never played'", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: null, label: null } } })
    for (const r of [{ ok: true, value: racks(1) }, { ok: false, error: "flow down" }]) {
      streetball.summary.mockResolvedValue(r)
      const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
      expect(out).not.toContain("data-streetball-racks")
      expect(out).not.toMatch(/never played|no games/i)
    }
  })

  it("a Baller of Gaia set 1 says ballerz.com shows one Baller per number", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, baller: { ...baller, set_id: 1, baller_number: 7 } } })
    reads.ballerz.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('href="https://ballerz.com/ballerz/7"')
    expect(out).toContain("It shows one Baller per number.")
  })
})

describe("BallerzOverviewPanels — rarest and Streetball (2026-12-11)", () => {
  const facets = { ok: true as const, value: { total: 9902, teams: [], bodies: [], roles: [] } }
  const summary = { ok: true as const, value: { sales: { n: 0, transfers: 0, first_at: null, last_at: null, median_usd: null, max_usd: null, volume_usd: 0 }, top_rated: [] } }
  const board = { ok: true as const, value: { total: 9902, located: 0, holders: 0, system_held: 0, evm_held: 0, evm_wallets: 0, oldest_check: null, newest_check: null, top: [] } }
  const sb = {
    readAt: new Date().toISOString(), today: 20799, pickupGames: 26, horseChallenges: 15, shootoutRacks: 300,
    racks: [{ day: 20766, player: "0x2d03fb6a06690a82", ballerId: 9483, ballerNumber: 2623, points: 24 }],
    champs: [{ week: 2, player: "0x371b35bf4d4c9001", ballerId: 1283, ballerNumber: 1100, team: "Phoenix Skulls", entrants: 5 }],
    rumble: [],
    rumbleWeek: 10, horseRecent: [], horseOpen: [], pickupWaiting: [], season: null, pickupSalaryCap: null,
  }

  it("lists the rarest Ballerz, and says so when that read failed", async () => {
    const out = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} rarest={{ ok: true, value: { rows: [baller], total: 9902 } }} />)
    expect(out).toContain("Rarest Ballerz")
    expect(out).toContain("Rarity #812")
    expect(out).toContain('href="/ballerz/market?sort=rarity"')
    const bad = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} rarest={{ ok: false, error: "x" }} />)
    expect(bad).toContain("Rarest Ballerz")
    expect(bad).toContain('data-state="read-failed"')
  })

  it("Streetball: the squad on the Pickup court and the latest H-O-R-S-E results, linked", async () => {
    const g = (ballerId: number, ballerNumber: number) => ({ player: "0x1", ballerId, ballerNumber, team: "T", sneakerId: null })
    const live = { ...sb, pickupWaiting: [g(9483, 2623), g(5, 6)], horseRecent: [{ challengeId: 11, challenger: g(5, 6), defender: g(9483, 2623), challengerWon: false, letters: [5, 2] as [number, number] }], horseOpen: [{ challengeId: 12, side: g(5, 6), targetBallerId: null, expiresAt: null }] }
    const out = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} streetball={{ read: { ok: true, value: live }, templates: { ok: true, value: new Map([[9483, 2643]]) } }} />)
    expect(out).toContain('data-pickup-waiting="2"')
    expect(out).toContain('data-horse-recent="1"')
    expect(out).toContain('href="/ballerz/item/baller/t2643"')
    expect(out).toContain(" beat ")
    expect(out).toContain("1 challenge is open now.")
    // Two waiting are not a squad; three are, and the overview then links the matchup.
    expect(out).not.toContain("b=court")
    const three = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} streetball={{ read: { ok: true, value: { ...live, pickupWaiting: [g(1, 1), g(2, 2), g(3, 3)] } }, templates: null }} />)
    expect(three).toContain('href="/ballerz/market?kind=pickup&amp;b=court"')
  })

  it("Streetball: counts, best racks with Baller links by template, Rumble champions; a failed read says so", async () => {
    const out = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} streetball={{ read: { ok: true, value: sb }, templates: { ok: true, value: new Map([[9483, 2643]]) } }} />)
    expect(out).toContain('data-streetball-racks="300"')
    expect(out).toContain('href="/ballerz/item/baller/t2643"')
    expect(out).toContain("Baller #1100")
    expect(out).toContain("week 3")
    expect(out).toContain("Phoenix Skulls")
    expect(out).toContain("not every rack")
    const bad = await html(<BallerzOverviewPanels facets={facets} summary={summary} board={board} streetball={{ read: { ok: false, error: "flow down" }, templates: null }} />)
    expect(bad).toContain('data-state="read-failed"')
    expect(bad).not.toMatch(/0 Shootout|no games/i)
  })
})

// 2026-12-11: Streetball pairing — the Sneakerz in a located Baller's own wallet that add most to it.
describe("BallerDetail — Sneakerz to lace up (2026-12-11)", () => {
  const located = { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: "windmill_jam19", label: null } }
  const sn = (n: number, over: Record<string, unknown>) => ({ template_id: 30000 + n, nft_id: 40000 + n, sneaker_number: n, title: null, rarity: "Common", design: "Lowtop", style: null, enhancement: "None", accessory: null, background: null, team: null, dripfactor: 0, jump: 60, image_url: null, ...over })

  it("ranks the wallet's Sneakerz by what they add, team match included, and reads the holder's own wallet", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: located })
    gear.held.mockResolvedValue({ ok: true, value: { complete: true, rows: [
      sn(1, {}),
      sn(2, { rarity: "Iconic", jump: 99 }),
      sn(3, { rarity: "Uncommon", team: "Seattle Scream", dripfactor: 2 }),
    ] } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(gear.held).toHaveBeenCalledWith("0xab08c6d1bd71756a")
    expect(out).toContain('data-held-sneakerz="3"')
    // Iconic jump 99: Dunks +3 · Defense +3 (6); Uncommon team colors drip 2: Playmaking +2 · Defense +2 (4).
    expect(out.indexOf("Sneaker #2")).toBeLessThan(out.indexOf("Sneaker #3"))
    expect(out).toContain("Dunks +3 · Defense +3")
    expect(out).toContain("Playmaking +2 · Defense +2 (team match)")
    // Barefoot Shootout 11.28 (dunks 88, shooting 84, playmaking 85); Iconic jump 99 adds Dunks +3.
    expect(out).toContain("11.28 pts")
    expect(out).toContain("Shootout rack 11.34 expected (+0.06)")
    // Rumble power 88+84+85+82 = 339; Iconic jump 99 adds Dunks +3 · Defense +3 → 345.
    expect(out).toContain("Rumble power")
    expect(out).toContain("Rumble power 345 (+6)")
    expect(out).toContain('href="/ballerz/item/sneaker/t30002"')
    expect(out).not.toMatch(/\$\d/)
  })

  it("none held says so; a failed read, an EVM or a project wallet shows no section", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: located })
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).toContain('data-state="none-held"')
    gear.held.mockResolvedValue({ ok: false, error: "down" })
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).not.toContain("Sneakerz to lace up")
    gear.held.mockClear()
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { ...located.nft, label: "BALLERZ project wallet" } } })
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).not.toContain("Sneakerz to lace up")
    reads.profile.mockResolvedValue({ ok: true, value: { ...profile, nft: { ...located.nft, holder_address: "0x000000000000000000000002acd88081197a0529" } } })
    expect(await html(BallerDetail({ templateId: 1741, nftId: null }))).not.toContain("Sneakerz to lace up")
    expect(gear.held).not.toHaveBeenCalled()
  })
})

// 2026-12-11: a Baller's weekly Rumble entries, with the Sneaker it laced (read from the chain).
describe("BallerDetail — Rumble entries (2026-12-11)", () => {
  const located = { ...profile, nft: { nft_id: 8809, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: null, label: null } }
  const sum = (rumble: Array<Record<string, unknown>>) => ({ ok: true, value: { readAt: "t", today: 20799, pickupGames: 0, horseChallenges: 0, shootoutRacks: 0, racks: [], champs: [], rumble, rumbleWeek: 3, horseRecent: [], horseOpen: [], pickupWaiting: [], season: null, pickupSalaryCap: null } })
  it("lists each week's place, power and the Sneaker it laced; no Sneaker says so", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: located })
    streetball.summary.mockResolvedValue(sum([
      { week: 3, index: 1, player: "0x1", ballerId: 8809, ballerNumber: 1769, team: "Seattle Scream", sneakerId: 33052, power: 352, score: 640, place: 2, entrants: 5 },
      { week: 1, index: 0, player: "0x1", ballerId: 8809, ballerNumber: 1769, team: "Seattle Scream", sneakerId: null, power: 339, score: null, place: null, entrants: 2 },
    ]))
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-rumble-entries="2"')
    expect(out).toContain("Rumble week 4: finished 2nd of 5, power 352")
    expect(out).toContain("Sneaker NFT #33052")
    // Week 1 is past (current week 3) and was never resolved: it says so, never "so far".
    expect(out).toContain("Rumble week 2: entered with 2 in the field; that week was never decided on chain, power 339, no Sneaker.")
  })
})

// 2026-12-11: HORSE's recent results and the Pickup squad on court, as the contracts keep them.
describe("BallerDetail — HORSE and Pickup (2026-12-11)", () => {
  const located = { ...profile, nft: { nft_id: 8809, holder_address: "0xab08c6d1bd71756a", holder_checked_at: null, username: null, label: null } }
  const gear = (ballerId: number, ballerNumber: number, sneakerId: number | null) => ({ player: "0x1", ballerId, ballerNumber, team: "T", sneakerId })
  it("lists its HORSE games with letters and the Sneaker laced, and says when it waits on the Pickup court", async () => {
    reads.profile.mockResolvedValue({ ok: true, value: located })
    streetball.summary.mockResolvedValue({ ok: true, value: { readAt: "t", today: 1, pickupGames: 0, horseChallenges: 0, shootoutRacks: 0, racks: [], champs: [], rumble: [], rumbleWeek: 10,
      horseRecent: [{ challengeId: 11, challenger: gear(8809, 8567, 28422), defender: gear(6394, 2935, null), challengerWon: true, letters: [1, 5] }],
      horseOpen: [], pickupWaiting: [gear(8809, 8567, null)] } })
    const out = await html(BallerDetail({ templateId: 1741, nftId: null }))
    expect(out).toContain('data-horse-games="1"')
    expect(out).toContain("H-O-R-S-E: beat ")
    expect(out).toContain("Baller #2935")
    expect(out).toContain("(H to H-O-R-S-E)")
    expect(out).toContain("Sneaker NFT #28422")
    expect(out).toContain('data-pickup-waiting="1"')
  })
})

