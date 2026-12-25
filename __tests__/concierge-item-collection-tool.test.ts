import { describe, it, expect } from "vitest"
import { runItemCollectionTool, itemGrainRefusal, itemCollectionSlug, ITEM_GRAIN_SAFE_TOOLS, CLAIM_MIN_SALES, LISTED_MAX_AGE, type ItemCollectionToolDeps } from "@/lib/concierge/item-collection-tool"
import { clubValueFor, compValueFor, compValueForPlayer, positionGroup, COMP_CLAIM_MIN_SALES, LISTING_BOARD_DEFAULT_MAX_AGE, type CompRow } from "@/lib/flow-items/read"
import { normalizeFlowAddress } from "@/lib/address"

// The concierge's MFL / BALLERZ tool (2026-11-28). Pins: an MFL Player is valued only as a
// RANGE (never one price — backtest: a point estimate was within ±25 % only 22.9 % of the
// time); Ballerz / Clubs / Packs are never priced; a failed read is "unavailable", never a
// zero or "holds nothing"; and every edition tool REFUSES an MFL / BALLERZ subject instead
// of answering with another collection's rows.

const row = (over: Partial<CompRow>): CompRow => ({ overall: 78, position_group: "DEF", sales: 12, median_usd: 30, p25_usd: 20, p75_usd: 45, last_sale_at: "2026-11-28T00:00:00Z", mean_usd: 38, p10_usd: 12, p90_usd: 80, ...over })
const W = "0x6b0fc26d750b656a"

const deps = (over: Partial<ItemCollectionToolDeps> = {}): ItemCollectionToolDeps => ({
  readItemOverview: async () => ({ ok: true, value: { days: 30, byKind: { player: { sales: 10, volume_usd: 100.123, buyers: 4, primary_sales: 0, primary_volume_usd: 0, last_sale_at: "2026-11-28T00:00:00Z" }, pack: { sales: 3, volume_usd: 90, buyers: 2, primary_sales: 2, primary_volume_usd: 60, last_sale_at: null } }, buyers: 5, lastSaleAt: "2026-11-28T00:00:00Z", firstSaleAt: null } }),
  readPlayerComps: async () => ({ ok: true, value: { all: [row({}), row({ position_group: "FWD", sales: 1 })], fresh: [row({ sales: 4, p25_usd: 60, p75_usd: 90, p10_usd: 40, p90_usd: 140, mean_usd: 80 })], nonFresh: [row({ mean_usd: 33 })] } }),
  readFreshPlayers: async () => ({ ok: true, value: new Set<number>() }),
  compValueForPlayer,
  readHoldings: async () => ({
    wallet: W, counts: { player: 3, club: 1 }, capped: false, unread: 1,
    items: [
      { kind: "player", nft_id: "1", read: true, name: "A", image_url: null, overall: 78, positions: ["CB"], division: null, pack_template_id: null, template_id: null, set_id: null, traits: null },
      { kind: "player", nft_id: "2", read: true, name: "B", image_url: null, overall: 40, positions: ["ST"], division: null, pack_template_id: null, template_id: null, set_id: null, traits: null },
      { kind: "player", nft_id: "3", read: false, name: null, image_url: null, overall: null, positions: null, division: null, pack_template_id: null, template_id: null, set_id: null, traits: null },
      { kind: "club", nft_id: "9", read: true, name: "C", image_url: null, overall: null, positions: null, division: 3, pack_template_id: null, template_id: null, set_id: null, traits: null },
    ],
  }),
  compValueFor,
  positionGroup,
  readClubLadder: async () => ({ ok: true, value: [{ division: 9, sales: 56, median_usd: 35, p25_usd: 35, p75_usd: 37, mean_usd: 37.2, last_sale_at: "x" }, { division: 6, sales: 11, median_usd: 49, p25_usd: 42.5, p75_usd: 53.5, mean_usd: 48, last_sale_at: "x" }] }),
  clubValueFor,
  normalizeFlowAddress,
  collectionIdFor: (s) => `uuid-${s}`,
  siteBase: "https://rpc.test",
  ...over,
})

describe("get_item_collection", () => {
  it("prices a rating + position as a RANGE with its basis — no single price field at all", async () => {
    const out = await runItemCollectionTool({ collectionId: "mfl", overall: 78, position: "CB" }, null, deps())
    const c = out.comparables as Record<string, unknown>
    expect(c.status).toBe("ok")
    expect(c.middle_half_usd).toEqual([20, 45])
    // 2026-12-06: 12 comparables is under CLAIM_MIN_SALES — the 8-in-10 range caught ~71 % there, so it is withheld.
    expect(c.eight_in_ten_usd).toBeUndefined()
    expect(String(c.range_note)).toContain("not a forecast")
    const many = await runItemCollectionTool({ collectionId: "mfl", overall: 78, position: "CB" }, null, deps({ readPlayerComps: async () => ({ ok: true, value: { all: [row({ sales: 20 })], fresh: [row({ sales: 25, p10_usd: 40, p90_usd: 140 })], nonFresh: [row({})] } }) }))
    expect((many.comparables as any).eight_in_ten_usd).toEqual([12, 80])
    expect((many.comparables as any).range_note).toBeUndefined()
    expect((many.comparables as any).recently_pulled.eight_in_ten_usd).toEqual([40, 140])
    expect(c.basis).toBe("same rating and position group")
    // The promise in the title: no point value leaks out under any name.
    expect(JSON.stringify(c)).not.toMatch(/median|mean|fmv|"value_usd"|"price_usd"/i)
  })

  it("position groups and spelled-out positions both work; too few sales is an answer, not a guess", async () => {
    const g = await runItemCollectionTool({ overall: 78, position: "defender" }, "mfl", deps())
    expect((g.comparables as any).for).toBe("DEF Players rated 78")
    const none = await runItemCollectionTool({ overall: 50 }, "mfl", deps())
    expect((none.comparables as any).status).toBe("no_comparable_sales")
    expect(JSON.stringify(none.comparables)).not.toMatch(/\d+\.\d\d/)
  })

  it("a failed comps read is unavailable, never a price from elsewhere", async () => {
    const out = await runItemCollectionTool({ overall: 78 }, "mfl", deps({ readPlayerComps: async () => ({ ok: false, error: "down" }) }))
    expect((out.comparables as any).status).toBe("unavailable")
  })

  it("30-day market splits MFL's own primary Pack sales and rounds; a failed read is unavailable, not zero", async () => {
    const out = await runItemCollectionTool({}, "mfl", deps())
    const m = out.market_30d as any
    expect(m.by_type.player.volume_usd).toBe(100.12)
    expect(m.by_type.pack.of_which_sold_by_the_publisher).toEqual({ sales: 2, volume_usd: 60 })
    expect(m.by_type.player.of_which_sold_by_the_publisher).toBeUndefined()
    const bad = await runItemCollectionTool({}, "mfl", deps({ readItemOverview: async () => ({ ok: false, error: "x" }) }))
    expect((bad.market_30d as any).status).toBe("unavailable")
    expect(JSON.stringify(bad.market_30d)).not.toMatch(/"sales":0/)
  })

  it("an empty window says no sales in the window", async () => {
    const out = await runItemCollectionTool({ collectionId: "ballerz" }, null, deps({ readItemOverview: async () => ({ ok: true, value: { days: 30, byKind: {}, buyers: 0, lastSaleAt: "2026-04-08T00:00:00Z", firstSaleAt: null } }) }))
    expect((out.market_30d as any).status).toBe("no_sales_in_window")
    expect((out.market_30d as any).last_sale_at).toBe("2026-04-08T00:00:00Z")
  })

  it("wallet squad estimate sums comparable AVERAGES over priced Players only and says how many", async () => {
    const out = await runItemCollectionTool({ wallet: W.toUpperCase().replace("0X", "0x") }, "mfl", deps())
    const w = out.wallet as any
    expect(w.status).toBe("ok")
    expect(w.counts).toEqual({ player: 3, club: 1 })
    // Non-fresh Player: priced at the NON-FRESH average (33), not the all-sales one (38).
    expect(w.squad_estimate).toMatchObject({ status: "ok", value_usd: 33, players_priced: 1, players_held: 3 })
    expect(w.items_whose_traits_could_not_be_read).toBe(1)
    expect(w.binder).toBe(`https://rpc.test/mfl/collection?wallet=${W}`)
  })

  it("fresh pulls (2026-11-29): a rating answer carries the recently-pulled range; a fresh Player in a squad is summed at the fresh average; a failed freshness read gives counts and no value", async () => {
    const r = await runItemCollectionTool({ overall: 78, position: "CB" }, "mfl", deps())
    expect((r.comparables as any).recently_pulled).toMatchObject({ middle_half_usd: [60, 90] })
    expect((r.comparables as any).recently_pulled.eight_in_ten_usd).toBeUndefined() // 4 fresh comparables
    expect(JSON.stringify(r.comparables)).not.toMatch(/median|mean|fmv|"value_usd"|"price_usd"/i)
    const fresh = await runItemCollectionTool({ wallet: W }, "mfl", deps({ readFreshPlayers: async () => ({ ok: true, value: new Set([1]) }) }))
    expect((fresh.wallet as any).squad_estimate).toMatchObject({ status: "ok", value_usd: 80, players_priced: 1 })
    const bad = await runItemCollectionTool({ wallet: W }, "mfl", deps({ readFreshPlayers: async () => ({ ok: false, error: "down" }) }))
    expect((bad.wallet as any).squad_estimate.status).toBe("unavailable")
    expect((bad.wallet as any).squad_estimate.value_usd).toBeUndefined()
    expect((bad.wallet as any).counts).toEqual({ player: 3, club: 1 })
  })

  it("a failed wallet read is unavailable — never 'holds nothing'", async () => {
    const out = await runItemCollectionTool({ wallet: W }, "mfl", deps({ readHoldings: async () => { throw new Error("flow down") } }))
    expect((out.wallet as any).status).toBe("unavailable")
    expect((out.wallet as any).counts).toBeUndefined()
  })

  it("a username is not resolved into a wallet", async () => {
    const out = await runItemCollectionTool({ wallet: "tdillonbond" }, "ballerz", deps())
    expect((out.wallet as any).status).toBe("error")
  })

  it("Ballerz are never priced, even with a wallet or a rating", async () => {
    const out = await runItemCollectionTool({ wallet: W, overall: 90 }, "ballerz", deps())
    expect((out.comparables as any).status).toBe("not_priced")
    expect((out.wallet as any).squad_estimate).toBeUndefined()
    expect(out.pricing_rule).toMatch(/NOT priced/)
  })

  it("refuses any other collection — no rows", async () => {
    const out = await runItemCollectionTool({ collectionId: "nba-top-shot" }, null, deps())
    expect(out.status).toBe("error")
    expect(out.market_30d).toBeUndefined()
  })
})

describe("get_item_collection — Clubs by division", () => {
  it("a division with ≥ 20 sales gets a typical price; 3–19 only the range; under 3 none; a failed read is unavailable", async () => {
    const t = await runItemCollectionTool({ division: 9 }, "mfl", deps())
    expect(t.club_prices).toMatchObject({ status: "ok", kind: "typical", typical_usd: 35, sales_last_30d: 56 })
    const r = await runItemCollectionTool({ division: 6 }, "mfl", deps())
    expect(r.club_prices).toMatchObject({ status: "ok", kind: "range", middle_half_usd: [42.5, 53.5] })
    expect((r.club_prices as Record<string, unknown>).typical_usd).toBeUndefined()
    const n = await runItemCollectionTool({ division: 2 }, "mfl", deps())
    expect((n.club_prices as Record<string, unknown>).status).toBe("no_comparable_sales")
    const f = await runItemCollectionTool({ division: 9 }, "mfl", deps({ readClubLadder: async () => ({ ok: false, error: "x" }) }))
    expect((f.club_prices as Record<string, unknown>).status).toBe("unavailable")
    const bad = await runItemCollectionTool({ division: 11 }, "mfl", deps())
    expect((bad.club_prices as Record<string, unknown>).status).toBe("error")
  })
})

describe("item-grain substitution guard", () => {
  it("refuses an edition tool asked about MFL / BALLERZ, named or by page default", () => {
    expect(itemGrainRefusal("get_fmv", { collectionId: "mfl" }, "nba-top-shot")).toMatch(/get_item_collection/)
    expect(itemGrainRefusal("search_live_deals", {}, "ballerz")).toMatch(/item_grain_collection/)
    expect(itemGrainRefusal("check_wallet", { collectionId: "" }, "mfl")).not.toBeNull()
  })

  it("lets a tool through for another collection named explicitly, and off item-grain pages", () => {
    expect(itemGrainRefusal("get_fmv", { collectionId: "nba-top-shot" }, "mfl")).toBeNull()
    expect(itemGrainRefusal("get_fmv", {}, "nba-top-shot")).toBeNull()
    expect(itemGrainRefusal("get_fmv", {}, null)).toBeNull()
  })

  it("collection-free tools always pass; an unknown NEW tool is refused by default", () => {
    for (const t of ITEM_GRAIN_SAFE_TOOLS) expect(itemGrainRefusal(t, {}, "mfl")).toBeNull()
    expect(itemGrainRefusal("some_future_tool", {}, "mfl")).not.toBeNull()
  })

  it("names the two collections in the forms a model passes", () => {
    for (const s of ["mfl", "MFL", "metaverse football league"]) expect(itemCollectionSlug(s)).toBe("mfl")
    for (const s of ["ballerz", "BALLERZ", "gaia"]) expect(itemCollectionSlug(s)).toBe("ballerz")
    expect(itemCollectionSlug("nba-top-shot")).toBeNull()
  })
})

describe("the route wires it", () => {
  it("runs the item-grain guard before any tool, declares the tool, and dispatches it", async () => {
    const { readFileSync } = await import("node:fs")
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    const exec = src.slice(src.indexOf("async function executeTool(toolName: string"), src.indexOf("const out = await executeToolInner("))
    expect(exec).toMatch(/itemGrainRefusal\(toolName, toolInput, ctx\.collectionId\)/)
    expect(src).toMatch(/name: "get_item_collection"/)
    expect(src).toMatch(/toolName === "get_item_collection"/)
    // The prompt names the item-grain collections from the registry, not by hand.
    expect(src).toMatch(/listedCollections\(\)\.filter\(\(c\) => c\.grain === "item"\)/)
  })
})

describe("2026-12-06 — transfers and the claim threshold", () => {
  it("the concierge's 8-in-10 threshold is the pages' threshold", () => {
    expect(CLAIM_MIN_SALES).toBe(COMP_CLAIM_MIN_SALES)
  })

  it("transfers are reported as left out, never inside sales", async () => {
    const out = await runItemCollectionTool({ collectionId: "mfl" }, null, deps({
      readItemOverview: async () => ({ ok: true, value: { days: 30, byKind: { player: { sales: 10, volume_usd: 100, buyers: 4, primary_sales: 0, primary_volume_usd: 0, transfers: 552, last_sale_at: null } }, buyers: 4, lastSaleAt: null, firstSaleAt: null } }),
    }))
    const p = (out.market_30d as any).by_type.player
    expect(p.sales).toBe(10)
    expect(p.transfers_left_out.count).toBe(552)
    expect(String(out.pricing_rule)).toContain("transfers")
  })
})

// 2026-12-06: one Baller by number, and who holds Ballerz — from the same readers as the pages.
describe("get_item_collection — BALLERZ lookups", () => {
  const baller = { template_id: 1741, set_id: 2, baller_number: 1769, title: "BALLER #1769", team: "Seattle Scream", role: "Player", body: "Human IV", hair: "Cheetah", jersey: "Home", accessories: "None", jersey_number: "26", shooting: 84, playmaking: 85, defense: 82, dunks: 88, overall: 84.8, rarity_score: null, rarity_rank: null, image_url: null }
  const profile = { baller, total: 9902, ranks: { overall: 1047, shooting: 2806, playmaking: 2398, defense: 3704, dunks: 1432 }, counts: { team: 242, role: 9509, body: 1746, hair: 266, jersey: 4833, accessories: 3372 }, team_rank: 34, nft: null, sales: { n: 0, last_price_usd: null, last_sold_at: null } }
  const board = { total: 9902, located: 6100, holders: 640, system_held: 23, evm_held: 0, evm_wallets: 0, oldest_check: null, newest_check: null, top: [{ holder_address: "0xab08c6d1bd71756a", username: "windmill_jam19", ballerz: 137, best_overall: 95.5, teams: 40 }, { holder_address: "0xf9a553d3cf85a4f4", username: null, ballerz: 66, best_overall: 91.5, teams: 30 }] }
  const bdeps = (over: Partial<ItemCollectionToolDeps> = {}) => deps({
    readBallerz: async () => ({ ok: true, value: { rows: [baller], total: 1 } }),
    readBallerProfile: async () => ({ ok: true, value: profile }),
    readBallerzHolderBoard: async () => ({ ok: true, value: board }),
    ...over,
  })

  it("a Baller RPC has not located: traits, ranks and page — and an explicit 'not located', never a guessed holder or sale", async () => {
    const out = await runItemCollectionTool({ collectionId: "ballerz", ballerNumber: 1769 }, null, bdeps())
    const b = (out.baller as { ballerz: Array<Record<string, unknown>> }).ballerz[0]
    expect(b).toMatchObject({ name: "Baller #1769", team: "Seattle Scream", page: "https://rpc.test/ballerz/item/baller/t1741", rank_on_team: { rank: 34, of: 242 } })
    expect(b.ranks_among_all_ballerz).toMatchObject({ of: 9902, overall: 1047 })
    expect(b.holder).toMatchObject({ status: "not_located" })
    expect(b.recorded_sales).toMatchObject({ status: "unknown" })
    expect(JSON.stringify(b)).not.toMatch(/"wallet"|last_sale_usd/)
    expect(b.streetball_shootout).toMatchObject({ expected_points_per_rack: 11.28, game_max: 14.87 })
  })
  it("a Baller's face and best Sneakerz; an unread Sneaker list says nothing about them", async () => {
    const gear = { total: 20735, groups: [{ rarity: "Iconic", enhancement: "None", team: null, jump: 60, dripfactor: 0, n: 2, ids: [900, 901], numbers: [17806, 17900] }] }
    const deps2 = (g: unknown) => bdeps({ readBallerz: async () => ({ ok: true, value: { rows: [{ ...baller, face: "Tongue Out" }], total: 1 } }), readSneakerzGearGroups: async () => g as never })
    const one = async (g: unknown) => ((await runItemCollectionTool({ ballerNumber: 1769 }, "ballerz", deps2(g))).baller as { ballerz: Array<Record<string, unknown>> }).ballerz[0]
    const b = await one({ ok: true, value: gear })
    expect(b.face).toBe("Tongue Out")
    expect(b.best_sneakerz).toMatchObject({ of_all_sneakerz: 20735, as_good_as_the_first: 2 })
    expect(JSON.stringify(b.best_sneakerz)).toContain('"sneaker":17806,"rarity":"Iconic","adds":"Defense +3","skill_points":3')
    expect(await one({ ok: false, error: "x" })).not.toHaveProperty("best_sneakerz")
  })

  it("a located Baller names its holder by username and states the last sale as a past sale", async () => {
    const out = await runItemCollectionTool({ ballerNumber: "#1769" }, "ballerz", bdeps({ readBallerProfile: async () => ({ ok: true, value: { ...profile, nft: { nft_id: 5402, holder_address: "0xab08c6d1bd71756a", holder_checked_at: "2026-12-06T12:00:00Z", username: "windmill_jam19", label: null }, sales: { n: 1, last_price_usd: 150, last_sold_at: "2026-04-22T21:02:08Z" } } }) }))
    const b = (out.baller as { ballerz: Array<Record<string, unknown>> }).ballerz[0]
    expect(b.holder).toMatchObject({ status: "located", username: "windmill_jam19" })
    expect(b.recorded_sales).toMatchObject({ status: "ok", last_sale_usd: 150 })
    expect(String((b.recorded_sales as { note: string }).note)).toMatch(/not a value/)
  })

  it("a Baller in the project's own wallet is reported as a system wallet, not a holder", async () => {
    const out = await runItemCollectionTool({ ballerNumber: 1769 }, "ballerz", bdeps({ readBallerProfile: async () => ({ ok: true, value: { ...profile, nft: { nft_id: 30937, holder_address: "0x9eef2e4511390ce4", holder_checked_at: null, username: null, label: "BALLERZ project wallet" } } }) }))
    const b = (out.baller as { ballerz: Array<Record<string, unknown>> }).ballerz[0]
    expect(b.holder).toMatchObject({ status: "system_wallet", wallet_is: "BALLERZ project wallet" })
  })

  it("a Baller bridged to Flow EVM is reported as on EVM, with no binder offered", async () => {
    const evm = "0x000000000000000000000002acd88081197a0529"
    const out = await runItemCollectionTool({ ballerNumber: 1769 }, "ballerz", bdeps({ readBallerProfile: async () => ({ ok: true, value: { ...profile, nft: { nft_id: 8599, holder_address: evm, holder_checked_at: null, username: null, label: null } } }) }))
    const b = (out.baller as { ballerz: Array<Record<string, unknown>> }).ballerz[0]
    expect(b.holder).toMatchObject({ status: "on_flow_evm", evm_wallet: evm })
    expect(JSON.stringify(b.holder)).not.toContain("binder\":")
  })

  it("three states for the lookup: no such number, a failed catalog read, a failed profile read", async () => {
    const none = await runItemCollectionTool({ ballerNumber: 99999 }, "ballerz", bdeps({ readBallerz: async () => ({ ok: true, value: { rows: [], total: 0 } }) }))
    expect(none.baller).toMatchObject({ status: "no_such_baller" })
    const failed = await runItemCollectionTool({ ballerNumber: 5 }, "ballerz", bdeps({ readBallerz: async () => ({ ok: false, error: "x" }) }))
    expect(failed.baller).toMatchObject({ status: "unavailable" })
    const half = await runItemCollectionTool({ ballerNumber: 1769 }, "ballerz", bdeps({ readBallerProfile: async () => ({ ok: false, error: "x" }) }))
    expect((half.baller as { ballerz: Array<{ details: unknown; team: string }> }).ballerz[0]).toMatchObject({ team: "Seattle Scream", details: { status: "unavailable" } })
    expect((await runItemCollectionTool({ ballerNumber: "abc" }, "ballerz", bdeps())).baller).toMatchObject({ status: "error" })
  })

  it("holders: found-of-total with the 'wallets RPC knows' rule, usernames first; a failed read is unavailable, never 'nobody'", async () => {
    const out = await runItemCollectionTool({ collectionId: "ballerz" }, null, bdeps())
    expect(out.holders).toMatchObject({ status: "ok", ballerz_minted: 9902, ballerz_located: 6100, wallets_holding: 640 })
    const h = out.holders as { top_holders: Array<{ collector: string }>; rule: string }
    expect(h.top_holders.map((t) => t.collector)).toEqual(["@windmill_jam19", "0xf9a553d3cf85a4f4"])
    expect(h.rule).toMatch(/never seen are NOT counted/)
    const failed = await runItemCollectionTool({ collectionId: "ballerz" }, null, bdeps({ readBallerzHolderBoard: async () => ({ ok: false, error: "x" }) }))
    expect(failed.holders).toMatchObject({ status: "unavailable" })
  })

  it("MFL never gets the BALLERZ parts, and a caller without the readers still answers the rest", async () => {
    const mfl = await runItemCollectionTool({ collectionId: "mfl", ballerNumber: 5 }, null, bdeps())
    expect(mfl.baller).toBeUndefined()
    expect(mfl.holders).toBeUndefined()
    const bare = await runItemCollectionTool({ collectionId: "ballerz", ballerNumber: 5 }, null, deps())
    expect(bare.status).toBe("ok")
    expect(bare.baller).toBeUndefined()
  })
})

describe("2026-12-06 — what is listed now (MFL)", () => {
  const recent = { ok: true as const, value: { walkFinishedAt: "2026-12-06T19:28:00Z", walkIsRecent: true, open: 4030, openWithAge: 4030 } }
  const boardRow = { listing_id: 9, player_id: 5, name: "Davide Ferrero", image_url: null, overall: 70, positions: ["CDM", "CM"], position_group: "MID", age: 26, fresh: true, price_usd: 12, listed_at: null, comp_sales: 11, comp_p25_usd: 17.07, comp_p75_usd: 25.5 }
  const calls: unknown[] = []
  const withListings = (status: unknown, board: unknown = { ok: true, value: { rows: [boardRow], matched: 27 } }) =>
    deps({ readListingsStatus: async () => status as never, readListingBoard: async (q) => { calls.push(q); return board as never } })

  it("the concierge's age ceiling is the board's", () => {
    expect(LISTED_MAX_AGE).toBe(LISTING_BOARD_DEFAULT_MAX_AGE)
  })

  it("a current read: the open count, what the read covers, and listings under comparables WITH age — no verdict words, both pages linked", async () => {
    calls.length = 0
    const out = await runItemCollectionTool({ collectionId: "mfl" }, null, withListings(recent))
    const l = out.listed_now as any
    expect(l).toMatchObject({ status: "ok", open_listings: 4030, page: "https://rpc.test/mfl/market#listings" })
    expect(l.covers).toContain("last 3 days")
    expect(l.under_comparables).toMatchObject({ status: "ok", count: 27 })
    expect(l.under_comparables.examples[0]).toMatchObject({ player: "Davide Ferrero", age: 26, listed_usd: 12, similar_sold_middle_half_usd: [17.07, 25.5], comparable_sales: 11, mfl_page: "https://app.playmfl.com/players/5", rpc_page: "https://rpc.test/mfl/item/player/5" })
    expect(calls[0]).toMatchObject({ minOverall: null, maxOverall: null, maxAge: 28, limit: 5 })
    expect(JSON.stringify(l.under_comparables.examples)).not.toMatch(/bargain|undervalued|steal|fmv/i)
  })

  it("a rating in the question narrows the listings to that rating", async () => {
    calls.length = 0
    const out = await runItemCollectionTool({ collectionId: "mfl", overall: 70 }, null, withListings(recent))
    expect(calls[0]).toMatchObject({ minOverall: 70, maxOverall: 70 })
    expect((out.listed_now as any).under_comparables.scope).toContain("Players rated 70")
  })

  it("not read yet, read too old, and a failed read are three different answers — none of them 'nothing listed', and none reads the board", async () => {
    calls.length = 0
    const none = await runItemCollectionTool({ collectionId: "mfl" }, null, withListings({ ok: true, value: { walkFinishedAt: null, walkIsRecent: false, open: null, openWithAge: null } }))
    expect((none.listed_now as any).status).toBe("not_read_yet")
    const old = await runItemCollectionTool({ collectionId: "mfl" }, null, withListings({ ok: true, value: { walkFinishedAt: "2026-12-01T00:00:00Z", walkIsRecent: false, open: null, openWithAge: null } }))
    expect(old.listed_now).toMatchObject({ status: "read_too_old", last_read_at: "2026-12-01T00:00:00Z" })
    const bad = await runItemCollectionTool({ collectionId: "mfl" }, null, withListings({ ok: false, error: "x" }))
    expect((bad.listed_now as any).status).toBe("unavailable")
    expect(calls).toHaveLength(0)
    for (const o of [none, old, bad]) expect((o.listed_now as any).open_listings).toBeUndefined()
  })

  it("a failed board read under a current census says so and keeps the count; BALLERZ and a caller without the readers get no listings block", async () => {
    const out = await runItemCollectionTool({ collectionId: "mfl" }, null, withListings(recent, { ok: false, error: "timeout" }))
    expect(out.listed_now).toMatchObject({ status: "ok", open_listings: 4030 })
    expect((out.listed_now as any).under_comparables.status).toBe("unavailable")
    expect((await runItemCollectionTool({ collectionId: "ballerz" }, null, withListings(recent))).listed_now).toBeUndefined()
    expect((await runItemCollectionTool({ collectionId: "mfl" }, null, deps())).listed_now).toBeUndefined()
  })
})

describe("2026-12-06 — MFL squads: the biggest squads RPC found, and a wallet's rank", () => {
  const board = { holders: 4440, playerHolders: 4342, players: 293430, clubs: 8271, packs: 12874, systemPlayers: 91639, unrankedPlayers: 14163, unrankedAccounts: 1, oldestCheck: "2026-12-06T20:49:10Z", newestCheck: "2026-12-06T20:49:10Z", top: [
    { address: "0xc02fb68a02649614", username: null, players: 4637, clubs: 200, packs: 148, bestOverall: 90, top11Avg: 87.1, rated85Plus: 40 },
    { address: "0xded029856b747978", username: "bigwilbert", players: 2335, clubs: 35, packs: 89, bestOverall: null, top11Avg: null, rated85Plus: null },
  ], strongest: [{ address: "0x7777777777777777", username: "ElevenStars", players: 31, bestOverall: 93, top11Avg: 88.2, rated85Plus: 14 }] }

  it("strength and the unpulled pool: best-11 averages where computed; the pool by rating with the no-odds rule; three states", async () => {
    const pool = { players: 91568, unread: 0, checkedAt: "t", bands: [{ label: "90+", players: 3 }, { label: "85–89", players: 212 }], best: [{ nft_id: 700123, name: "Kofi Mensah", overall: 92, positions: ["ST"] }] }
    const out = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflSquadBoard: async () => ({ ok: true, value: board }), readMflUnpulledPool: async () => ({ ok: true, value: pool }) }))) as any
    expect(out.squads.biggest_squads[0]).toMatchObject({ best_11_average_rating: 87.1, best_player_rating: 90 })
    expect(out.squads.biggest_squads[1].best_11_average_rating).toBeUndefined()
    expect(out.squads.strongest_squads_by_best_11_average_rating[0]).toMatchObject({ collector: "@ElevenStars", best_11_average_rating: 88.2 })
    expect(out.waiting_to_be_pulled).toMatchObject({ status: "ok", players_in_mfls_distribution_account: 91568, by_rating: { "90+": 3, "85–89": 212 } })
    expect(out.waiting_to_be_pulled.rule).toContain("never state a Pack's odds")
    expect(out.waiting_to_be_pulled.highest_rated_waiting[0].page).toBe("https://rpc.test/mfl/item/player/700123")
    const none = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflUnpulledPool: async () => ({ ok: true, value: null }) }))) as any
    expect(none.waiting_to_be_pulled.status).toBe("not_counted_yet")
    const bad = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflUnpulledPool: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.waiting_to_be_pulled.status).toBe("unavailable")
    const b = (await runItemCollectionTool({ collectionId: "ballerz" }, null, deps({ readMflUnpulledPool: async () => ({ ok: true, value: pool }) }))) as any
    expect(b.waiting_to_be_pulled).toBeUndefined()
  })

  it("squads: counts, the top rows with binder links, and the 'RPC has found' rule; never for BALLERZ", async () => {
    const out = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflSquadBoard: async () => ({ ok: true, value: board }) }))) as any
    expect(out.squads).toMatchObject({ status: "ok", wallets_holding: 4440, players_found: 293430, players_in_mfls_own_accounts: 91639, players_in_accounts_rpc_cannot_identify: 14163 })
    expect(out.squads.biggest_squads[1]).toMatchObject({ collector: "@bigwilbert", players: 2335 })
    expect(out.squads.biggest_squads[0].binder).toContain("wallet=0xc02fb68a02649614")
    expect(out.squads.rule).toContain("RPC has found")
    let asked = 0
    const b = (await runItemCollectionTool({ collectionId: "ballerz" }, null, deps({ readMflSquadBoard: async () => { asked++; return { ok: true, value: board } } }))) as any
    expect(b.squads).toBeUndefined()
    expect(asked).toBe(0)
  })

  it("a failed read is 'unavailable' and an uncounted census is 'not_counted_yet' — neither names a squad", async () => {
    const failed = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflSquadBoard: async () => ({ ok: false, error: "x" }) }))) as any
    expect(failed.squads.status).toBe("unavailable")
    expect(failed.squads.biggest_squads).toBeUndefined()
    const none = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflSquadBoard: async () => ({ ok: true, value: { ...board, newestCheck: null, top: [] } }) }))) as any
    expect(none.squads.status).toBe("not_counted_yet")
  })

  it("wallet rank: asked with the live Player count; unranked and failed reads state no rank", async () => {
    const calls: unknown[] = []
    const ok = (await runItemCollectionTool({ collectionId: "mfl", wallet: W }, null, deps({ readMflSquadRank: async (a, n) => { calls.push([a, n]); return { ok: true, value: { rank: 2848, of: 4343, countedAt: "t" } } } }))) as any
    expect(calls).toEqual([[W, 3]])
    expect(ok.wallet.squad_rank).toMatchObject({ status: "ok", rank_by_players_held: 2848, of_squads_rpc_found: 4343 })
    const un = (await runItemCollectionTool({ collectionId: "mfl", wallet: W }, null, deps({ readMflSquadRank: async () => ({ ok: true, value: { rank: null, of: 4342, countedAt: "t" } }) }))) as any
    expect(un.wallet.squad_rank.status).toBe("not_ranked")
    expect(un.wallet.squad_rank.rank_by_players_held).toBeUndefined()
    const bad = (await runItemCollectionTool({ collectionId: "mfl", wallet: W }, null, deps({ readMflSquadRank: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.wallet.squad_rank.status).toBe("unavailable")
  })
})

describe("2026-12-06 — MFL rating risers and age at mint in the squad estimate", () => {
  it("rating_risers: dates, counts and the biggest rises; three states; never for BALLERZ", async () => {
    const risers = { playersRisen: 7267, playersFallen: 0, windowFrom: "2026-11-29T00:00:00Z", windowTo: "2026-12-06T00:00:00Z", rows: [{ player_id: 400764, name: "Laurens Zwaan", positions: ["CB"], oldOverall: 59, newOverall: 63, oldReadAt: "a", seenAt: "b" }] }
    const out = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflRatingRisers: async () => ({ ok: true, value: risers }) }))) as any
    expect(out.rating_risers).toMatchObject({ status: "ok", players_whose_rating_rose: 7267, between: ["2026-11-29T00:00:00Z", "2026-12-06T00:00:00Z"] })
    expect(out.rating_risers.biggest_rises[0]).toMatchObject({ name: "Laurens Zwaan", was: 59, now: 63, page: "https://rpc.test/mfl/item/player/400764" })
    const none = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflRatingRisers: async () => ({ ok: true, value: { ...risers, windowFrom: null, rows: [] } }) }))) as any
    expect(none.rating_risers.status).toBe("none_recorded")
    const bad = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflRatingRisers: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.rating_risers.status).toBe("unavailable")
    const b = (await runItemCollectionTool({ collectionId: "ballerz" }, null, deps({ readMflRatingRisers: async () => ({ ok: true, value: risers }) }))) as any
    expect(b.rating_risers).toBeUndefined()
  })

  it("the squad estimate hands each Player's age at mint to the comparables (null when the trait is absent)", async () => {
    const seen: Array<number | null | undefined> = []
    const held = await deps().readHoldings(W, "mfl")
    held.items[0] = { ...held.items[0], traits: { ageAtMint: "19" } }
    await runItemCollectionTool({ collectionId: "mfl", wallet: W }, null, deps({
      readHoldings: async () => held,
      compValueForPlayer: (c, o, g, f, age) => { seen.push(age); return compValueForPlayer(c, o, g, f, age) },
    }))
    expect(seen).toEqual([19, null])
  })
})

describe("2026-12-11 — MFL day by day", () => {
  const day = (d: string, usd: number, openings = 0) => ({ day: d, player_usd: usd, club_usd: 0, pack_resale_usd: 0, pack_primary_usd: 0, sales: usd > 0 ? 1 : 0, buyers: usd > 0 ? 1 : 0, openings, openers: openings > 0 ? 1 : 0 })
  const rows = Array.from({ length: 14 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, "0")}`, i < 7 ? 10 : 30, i === 13 ? 5 : 0))

  it("asks for 14 days, totals the two weeks, keeps zero days; three states; never for BALLERZ", async () => {
    let asked: number | undefined
    const out = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflDailyActivity: async (n?: number) => { asked = n; return { ok: true, value: rows } } }))) as any
    expect(asked).toBe(14)
    expect(out.day_by_day).toMatchObject({ status: "ok", last_7_days_sold_usd: 210, previous_7_days_sold_usd: 70, last_7_days_packs_opened: 5, previous_7_days_packs_opened: 0 })
    expect(out.day_by_day.days).toHaveLength(14)
    expect(out.day_by_day.page).toBe("https://rpc.test/mfl/overview#daily")
    const bad = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflDailyActivity: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.day_by_day.status).toBe("unavailable")
    expect(bad.day_by_day.last_7_days_sold_usd).toBeUndefined()
    const b = (await runItemCollectionTool({ collectionId: "ballerz" }, null, deps({ readMflDailyActivity: async () => ({ ok: true, value: rows }) }))) as any
    expect(b.day_by_day).toBeUndefined()
  })
})

describe("2026-12-11 — Packs MFL sold", () => {
  const row = { templateId: 7, name: "Rare Pack", packType: "RARE", sold: 90, usd: 13439, medianUsd: 159.99, buyers: 40, opened: 80, firstSoldAt: "2026-11-12T00:00:00Z", lastSoldAt: "2026-12-11T00:00:00Z" }

  it("asks for 30 days, names an unread type plainly, keeps the no-odds rule; three states; never for BALLERZ", async () => {
    let asked: number | undefined
    const out = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflPackDrops: async (n?: number) => { asked = n; return { ok: true, value: [row, { ...row, templateId: null, name: null }] } } }))) as any
    expect(asked).toBe(30)
    expect(out.packs_sold_by_mfl).toMatchObject({ status: "ok", page: "https://rpc.test/mfl/market?view=packs#pack-drops" })
    expect(out.packs_sold_by_mfl.types[0]).toMatchObject({ name: "Rare Pack", sold: 90, middle_price_usd: 159.99 })
    expect(out.packs_sold_by_mfl.types[1].name).toBe("Pack type not read")
    expect(out.packs_sold_by_mfl.rule).toContain("never state odds")
    const bad = (await runItemCollectionTool({ collectionId: "mfl" }, null, deps({ readMflPackDrops: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.packs_sold_by_mfl).toEqual({ status: "unavailable", message: expect.stringContaining("never say MFL sold no Packs") })
    const b = (await runItemCollectionTool({ collectionId: "ballerz" }, null, deps({ readMflPackDrops: async () => ({ ok: true, value: [row] }) }))) as any
    expect(b.packs_sold_by_mfl).toBeUndefined()
  })
})

// 2026-12-11: Sneakerz (Gaia set 7) by number, and the Sneakerz census — never priced, never a guessed holder.
describe("get_item_collection — Sneakerz", () => {
  const sneaker = { template_id: 30709, sneaker_number: 20678, title: "Sneakerz #20678", rarity: "Custom", design: "Lowtop", style: "NYC", enhancement: "None", accessory: "Pigeon", background: "NYC", team: null, dripfactor: 4, jump: 73, image_url: null }
  const profile = { sneaker, total: 20735, jump_rank: 15831, counts: { rarity: 732, design: 5676, enhancement: 14493, accessory: 38, background: 500, dripfactor: 2223, team: 0 }, nft: null as null | Record<string, unknown>, sales: null as null | Record<string, unknown> }
  const summary = { total: 20735, located: 20595, holders: 3743, system_held: 12, evm_held: 3, evm_wallets: 2, oldest_check: null, by_rarity: [{ rarity: "Iconic", n: 501, located: 500 }], top: [{ holder_address: "0xf5dac02e7209e709", username: "will_da_sneak", sneakerz: 900, iconic: 20, legendary: 40, team_colorways: 300 }] }
  const sdeps = (over: Partial<ItemCollectionToolDeps> = {}) => deps({
    readSneakerz: async () => ({ ok: true, value: { rows: [sneaker], total: 1 } }),
    readSneakerProfile: async () => ({ ok: true, value: profile as any }),
    readSneakerzSummary: async () => ({ ok: true, value: summary }),
    ...over,
  })

  it("a Sneaker by number: traits, jump rank, page, official page — not located says so, and no price", async () => {
    const out = (await runItemCollectionTool({ collectionId: "ballerz", sneakerNumber: 20678 }, null, sdeps())) as any
    const s = out.sneaker.sneakerz[0]
    expect(s).toMatchObject({ name: "Sneaker #20678", rarity: "Custom", jump: 73, page: "https://rpc.test/ballerz/item/sneaker/t30709", official_page: "https://ballerz.com/sneakerz/20678" })
    expect(s.jump_rank).toMatchObject({ rank: 15831, of: 20735 })
    // Custom, jump 73, drip 4: Dunks +1 · Playmaking +2 · Defense +1.
    expect(s.streetball_gear.adds).toBe("Dunks +1 · Playmaking +2 · Defense +1")
    expect(s.holder.status).toBe("not_located")
    expect(JSON.stringify(out.sneaker)).not.toMatch(/usd|\$/i)
    expect(out.sneakerz.sneakerz_located).toBe(20595)
  })

  it("a located holder carries username and binder; a failed catalog read is unavailable, never 'no such Sneaker'", async () => {
    const located = (await runItemCollectionTool({ sneakerNumber: 20678 }, "ballerz", sdeps({ readSneakerProfile: async () => ({ ok: true, value: { ...profile, nft: { nft_id: 37627, holder_address: "0xf5dac02e7209e709", holder_checked_at: "2026-12-12T01:40:46Z", username: "will_da_sneak", label: null } } as any }) }))) as any
    expect(located.sneaker.sneakerz[0].holder).toMatchObject({ status: "located", username: "will_da_sneak" })
    expect(located.sneaker.sneakerz[0].recorded_sales.status).toBe("unknown")
    const sold = (await runItemCollectionTool({ sneakerNumber: 20678 }, "ballerz", sdeps({ readSneakerProfile: async () => ({ ok: true, value: { ...profile, nft: { nft_id: 37627, holder_address: "0xf5dac02e7209e709", holder_checked_at: null, username: "will_da_sneak", label: null }, sales: { n: 2, last_price_usd: 12, last_sold_at: "2026-03-01T00:00:00Z", last_venue: "dapper" } } as any }) }))) as any
    expect(sold.sneaker.sneakerz[0].recorded_sales).toMatchObject({ status: "ok", sales_since_2025_12_29: 2, last_sale_usd: 12, note: expect.stringContaining("not a value") })
    const failed = (await runItemCollectionTool({ sneakerNumber: 5 }, "ballerz", sdeps({ readSneakerz: async () => ({ ok: false, error: "x" }) }))) as any
    expect(failed.sneaker.status).toBe("unavailable")
    const none = (await runItemCollectionTool({ sneakerNumber: 99999 }, "ballerz", sdeps({ readSneakerz: async () => ({ ok: true, value: { rows: [], total: 0 } }) }))) as any
    expect(none.sneaker.status).toBe("no_such_sneaker")
  })

  it("the census only when asked; a failed census read is unavailable, never zero", async () => {
    const plain = (await runItemCollectionTool({ collectionId: "ballerz" }, null, sdeps())) as any
    expect(plain.sneakerz).toBeUndefined()
    const asked = (await runItemCollectionTool({ collectionId: "ballerz", sneakerz: true }, null, sdeps())) as any
    expect(asked.sneakerz.top_holders[0]).toMatchObject({ collector: "@will_da_sneak", sneakerz: 900 })
    const bad = (await runItemCollectionTool({ collectionId: "ballerz", sneakerz: true }, null, sdeps({ readSneakerzSummary: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.sneakerz.status).toBe("unavailable")
  })
})

describe("2026-12-11 — one MFL Player's listings and one Club's owner", () => {
  const walk = "2026-12-12T00:40:38Z"
  const row = (over: Record<string, unknown>) => ({ listingId: 1, playerId: 5, name: "Other", overall: 75, positions: ["CB"], age: 28, priceUsd: 6, listedAt: null, isThisPlayer: false, ...over })

  it("playerId: own price, the others, three states; bad id is an error; never for BALLERZ", async () => {
    let asked: unknown[] = []
    const ok = (await runItemCollectionTool({ collectionId: "mfl", playerId: 287148 }, null, deps({ readMflSimilarListings: async (...a: unknown[]) => { asked = a; return { ok: true, value: { walkFinishedAt: walk, openInGroup: 25, rows: [row({ playerId: 287148, isThisPlayer: true, priceUsd: 500 }), row({})] } } } }))) as any
    expect(asked).toEqual([287148, 8])
    expect(ok.player_listings).toMatchObject({ status: "ok", this_player_listed_usd: 500, others_in_group: 24 })
    expect(ok.player_listings.cheapest_others[0]).toMatchObject({ age: 28, listed_usd: 6 })
    const stale = (await runItemCollectionTool({ collectionId: "mfl", playerId: 1 }, null, deps({ readMflSimilarListings: async () => ({ ok: true, value: null }) }))) as any
    expect(stale.player_listings.status).toBe("read_too_old")
    const bad = (await runItemCollectionTool({ collectionId: "mfl", playerId: 1 }, null, deps({ readMflSimilarListings: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.player_listings.status).toBe("unavailable")
    const err = (await runItemCollectionTool({ collectionId: "mfl", playerId: "abc" }, null, deps({ readMflSimilarListings: async () => ({ ok: false, error: "x" }) }))) as any
    expect(err.player_listings.status).toBe("error")
    const b = (await runItemCollectionTool({ collectionId: "ballerz", playerId: 1 }, null, deps({ readMflSimilarListings: async () => ({ ok: false, error: "x" }) }))) as any
    expect(b.player_listings).toBeUndefined()
  })

  it("clubId: holder by username, the wallet's numbers, never 'squad'; not found and failed are distinct", async () => {
    const owner = { address: "0xabc", checkedAt: walk, source: "wallet_check" as const, username: "fcfan", kind: "collector" as const, counted: true, clubs: 2, players: 40, bestOverall: 90, top11Avg: 85, rated85Plus: 3, statsAt: walk, best: [] }
    const ok = (await runItemCollectionTool({ collectionId: "mfl", clubId: 84 }, null, deps({ readMflClubOwner: async () => ({ ok: true, value: owner }) }))) as any
    expect(ok.club_owner).toMatchObject({ status: "ok", holder: "@fcfan", wallet_players: 40, wallet_best_11_average: null })
    expect(ok.club_owner.rule).toContain("never call them the Club's squad")
    const nf = (await runItemCollectionTool({ collectionId: "mfl", clubId: 84 }, null, deps({ readMflClubOwner: async () => ({ ok: true, value: null }) }))) as any
    expect(nf.club_owner.status).toBe("not_found")
    const bad = (await runItemCollectionTool({ collectionId: "mfl", clubId: 84 }, null, deps({ readMflClubOwner: async () => ({ ok: false, error: "x" }) }))) as any
    expect(bad.club_owner.status).toBe("unavailable")
  })
})

// 2026-12-24: stats, traits and teams, from the same board as the Teams and Traits tabs.
describe("get_item_collection — BALLERZ stats, traits and teams", () => {
  const t = (trait: string, value: string, n: number, overall: number) => ({ trait, value, n, overall, shooting: overall, playmaking: overall, defense: overall, dunks: overall, best: 94, bestTemplate: 77, bestNumber: 518, captains: 0, located: n, holders: 9 })
  const spread = { min: 60, p10: 68, p50: 80, p90: 91, p99: 98, max: 99, n90: 1261 }
  const board = { total: 9902, ratings: { overall: spread, shooting: spread, playmaking: spread, defense: spread, dunks: spread }, traits: [t("body", "Zombie", 295, 79.7), t("body", "Bright Zombie", 53, 79.4), t("team", "Portland Bats", 222, 79.8), t("team", "Phoenix Skulls", 223, 80.3)] }
  const season = { current: 2, startsAt: 1, lengthSeconds: 1, minGames: 10, champions: [{ season: 0, team: "Portland Bats" }], teams: [{ season: 0, team: "Portland Bats", wins: 8, losses: 4, points: 42 }] }
  const tdeps = (over: Partial<ItemCollectionToolDeps> = {}) => deps({
    readBallerzTraitBoard: async () => ({ ok: true, value: board as never }),
    readStreetballSummary: async () => ({ ok: true, value: { season } as never }),
    ...over,
  })
  it("a look by name: how many have it and how they rate; a near name is offered, not answered as the look", async () => {
    const out = await runItemCollectionTool({ ballerzTrait: "zombie" }, "ballerz", tdeps())
    expect((out.traits as { asked: unknown[] }).asked).toEqual([expect.objectContaining({ value: "Zombie", ballerz_with_it: 295, share_pct: 2.98, average_overall: 79.7 })])
    const near = await runItemCollectionTool({ ballerzTrait: "zomb" }, "ballerz", tdeps())
    expect((near.traits as { asked: { status: string } }).asked.status).toBe("no_exact_match")
  })
  it("a team: rank, best Baller and Streetball season; an unknown team is said, a failed read is not 'no such team'", async () => {
    const out = await runItemCollectionTool({ ballerzTeam: "Portland Bats" }, "ballerz", tdeps())
    expect((out.team as { teams: unknown[] }).teams).toEqual([expect.objectContaining({ rank_by_average_overall: 2, of_teams: 2, best_baller: { number: 518, overall: 94 }, streetball_seasons: [{ season: 1, wins: 8, losses: 4, points: 42, season_over: true, champions: true }] })])
    expect((await runItemCollectionTool({ ballerzTeam: "Lakers" }, "ballerz", tdeps())).team).toMatchObject({ status: "no_such_team" })
    expect((await runItemCollectionTool({ ballerzTeam: "Lakers" }, "ballerz", tdeps({ readBallerzTraitBoard: async () => ({ ok: false, error: "x" }) }))).team).toMatchObject({ status: "unavailable" })
    const noChain = await runItemCollectionTool({ ballerzTeam: "Portland Bats" }, "ballerz", tdeps({ readStreetballSummary: async () => ({ ok: false, error: "x" }) }))
    expect((noChain.team as { teams: Array<{ streetball_seasons: unknown }> }).teams[0].streetball_seasons).toBe("unavailable")
  })
  it("two Ballerz head to head: the page's odds and link; a missing number, a failed read and a bad ask are told apart", async () => {
    const r = (template_id: number, baller_number: number, set_id: number, x: [number, number, number, number]) => ({ template_id, baller_number, set_id, team: "T", overall: 80, shooting: x[0], playmaking: x[1], defense: x[2], dunks: x[3], rarity_rank: 1 })
    // #422 is shared: the main-set Baller answers, not Gaia set 1's.
    const all = [r(68, 422, 1, [60, 60, 60, 60]), r(518, 422, 2, [92, 67, 76, 89]), r(614, 518, 2, [98, 86, 98, 84])]
    const readBallerz = (async ({ number }: { number: number }) => ({ ok: true, value: { rows: all.filter((x) => x.baller_number === number), total: 1 } })) as never
    const ask = async (n: unknown, over: Partial<ItemCollectionToolDeps> = {}) => (await runItemCollectionTool({ compareBallerNumbers: n } as never, "ballerz", tdeps({ readBallerz, ...over }))).head_to_head as Record<string, unknown>
    const out = await ask([422, 518])
    expect(out).toMatchObject({ status: "ok", horse: { baller_422_wins: "54%", baller_518_wins: "46%", best_shots: { baller_422: "dunk", baller_518: "midrange" } }, rumble: { baller_422_wins: "40%" } })
    expect(String(out.page)).toContain("/ballerz/market?kind=versus&a=t518&b=t614")
    expect(await ask([422, 99999])).toMatchObject({ status: "no_such_baller", message: "No minted Baller has the number 99999." })
    expect(await ask([422, 422])).toMatchObject({ status: "error" })
    expect(await ask([422, 518], { readBallerz: (async () => ({ ok: false, error: "x" })) as never })).toMatchObject({ status: "unavailable" })
  })
})
