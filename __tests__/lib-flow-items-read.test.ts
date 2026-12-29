import { beforeEach, describe, expect, it, vi } from "vitest"

// lib/flow-items/read.ts promises THREE states and never a fabricated value: { ok: false }
// when the read failed, { ok: true } with an empty list when there is nothing, and rows
// otherwise. These tests hold that promise for each reader, plus the pure comp-value rule
// ("no comparable sales" is an answer; a guessed price is not).

type Result = { data?: unknown; error?: { message: string } | null; count?: number | null }
const state = vi.hoisted(() => ({ queue: [] as Array<Result | Error>, calls: [] as Array<[string, unknown[]]> }))

function builder() {
  const b: Record<string, unknown> = {}
  for (const m of ["from", "select", "eq", "gt", "gte", "lte", "in", "ilike", "not", "order", "range", "limit", "maybeSingle"]) {
    b[m] = (...args: unknown[]) => {
      state.calls.push([m, args])
      return b
    }
  }
  b.rpc = (...args: unknown[]) => {
    state.calls.push(["rpc", args])
    return b
  }
  b.then = (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => {
    const next = state.queue.shift() ?? { data: null, error: null }
    return next instanceof Error ? Promise.reject(next).then(res, rej) : Promise.resolve(next).then(res, rej)
  }
  return b
}

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: new Proxy({}, { get: (_t, k) => (builder() as Record<string, unknown>)[k as string] }) }))
vi.mock("@/lib/api/bounded-read", () => ({ boundedRead: (q: PromiseLike<unknown>) => q }))
// 2026-12-26: readPlayerComps asks for the stored hourly ladders first. Mocked here (default: no stored
// copy) so the queue below still holds exactly the three ladder reads these cases count.
const store = vi.hoisted(() => ({ value: null as unknown, calls: 0, fail: false, gate: null as Promise<void> | null }))
vi.mock("@/lib/flow-items/player-comps-store", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/player-comps-store")>()),
  readStoredPlayerComps: async () => {
    store.calls++
    if (store.gate) await store.gate
    if (store.fail) throw new Error("store down")
    return store.value
  },
}))

import {
  COMP_MIN_SALES,
  collectionIdForSlug,
  compValueFor,
  positionGroup,
  readBallerProfile,
  readBallerAsks,
  readBallerTemplateForNft,
  isPageBeyondTheEnd,
  readBallerz,
  readBallerzFacets,
  readBallerzHolderBoard,
  readBallerzSummary,
  readBallerzTeam,
  readHeldBallerTemplates,
  readCompLadder,
  readItem,
  readItemOverview,
  readSales,
  cleanItemSearch,
  searchItems,
  readRecentPulls,
  readListingsStatus,
  readListingBoard,
  readPlayerAge,
  LISTINGS_MAX_AGE_HOURS,
  LISTINGS_HORIZON_DAYS,
  COMP_CLAIM_MIN_SALES,
  type CompRow,
} from "@/lib/flow-items/read"
import { BALLERZ_COLLECTION_ID, MFL_COLLECTION_ID, TRANSFER_MAX_USD, isTransferSale } from "@/lib/flow-items/registry"

beforeEach(() => {
  state.queue = []
  state.calls = []
})

const called = (m: string) => state.calls.filter(([n]) => n === m).map(([, a]) => a)

describe("collectionIdForSlug / positionGroup", () => {
  it("maps only the two item-grain slugs", () => {
    expect(collectionIdForSlug("mfl")).toBe(MFL_COLLECTION_ID)
    expect(collectionIdForSlug("ballerz")).toBe(BALLERZ_COLLECTION_ID)
    expect(collectionIdForSlug("nba-top-shot")).toBeNull()
  })

  it("groups positions like public.mfl_position_group, and null for unknown", () => {
    expect(positionGroup(["GK"])).toBe("GK")
    expect(positionGroup(["LWB", "CB"])).toBe("DEF")
    expect(positionGroup(["CAM"])).toBe("MID")
    expect(positionGroup(["ST"])).toBe("FWD")
    expect(positionGroup(["XX"])).toBeNull()
    expect(positionGroup(null)).toBeNull()
  })
})

describe("compValueFor — no comparable sales is an answer, a guessed price is not", () => {
  const ladder: CompRow[] = [
    { overall: 80, position_group: "DEF", sales: 5, median_usd: 10, p25_usd: 8, p75_usd: 12, last_sale_at: "t", mean_usd: 11, p10_usd: 6, p90_usd: 15 },
    { overall: 80, position_group: "MID", sales: 2, median_usd: 20, p25_usd: 18, p75_usd: 22, last_sale_at: "t", mean_usd: 0, p10_usd: 0, p90_usd: 0 },
    { overall: 70, position_group: "FWD", sales: 1, median_usd: 5, p25_usd: 5, p75_usd: 5, last_sale_at: "t", mean_usd: 0, p10_usd: 0, p90_usd: 0 },
  ]
  it("uses the exact rating + position bucket when it has enough sales", () => {
    expect(compValueFor(ladder, 80, "DEF")).toMatchObject({ median_usd: 10, p25_usd: 8, p75_usd: 12, p10_usd: 6, p90_usd: 15, mean_usd: 11, basis: "rating_and_position", sales: 5 })
  })
  it("falls back to the rating's biggest bucket when the exact one is thin", () => {
    expect(compValueFor(ladder, 80, "MID")).toMatchObject({ median_usd: 10, basis: "rating", sales: 7 })
  })
  it("returns null below COMP_MIN_SALES, and for an unknown rating", () => {
    expect(COMP_MIN_SALES).toBe(3)
    expect(compValueFor(ladder, 70, "FWD")).toBeNull()
    expect(compValueFor(ladder, null, "DEF")).toBeNull()
    expect(compValueFor(ladder, 99, "DEF")).toBeNull()
  })
})

describe("readItemOverview / readCompLadder", () => {
  it("reads the overview", async () => {
    state.queue.push({ data: { days: 30, by_kind: { player: { sales: 3 } }, buyers: 4, last_sale_at: "L", first_sale_at: "F" }, error: null })
    const r = await readItemOverview(MFL_COLLECTION_ID)
    expect(r).toEqual({ ok: true, value: { days: 30, byKind: { player: { sales: 3 } }, buyers: 4, lastSaleAt: "L", firstSaleAt: "F" } })
    expect(called("rpc")[0]).toEqual(["get_flow_item_overview", { p_collection_id: MFL_COLLECTION_ID, p_days: 30 }])
  })

  it("a failed or empty RPC is ok:false, never zeros", async () => {
    state.queue.push({ data: null, error: { message: "canceling statement due to statement timeout" } })
    expect(await readItemOverview(MFL_COLLECTION_ID)).toEqual({ ok: false, error: "canceling statement due to statement timeout" })
    state.queue.push(new Error("read exceeded 8000ms"))
    expect(await readItemOverview(MFL_COLLECTION_ID)).toEqual({ ok: false, error: "read exceeded 8000ms" })
  })

  it("reads the comp ladder, coercing numbers", async () => {
    state.queue.push({ data: [{ overall: "80", position_group: "DEF", sales: "5", median_usd: "10.5", p25_usd: "9", p75_usd: "12", last_sale_at: "t", mean_usd: "11.25", p10_usd: "7", p90_usd: "15" }], error: null })
    const r = await readCompLadder()
    expect(r.ok && r.value[0]).toEqual({ overall: 80, position_group: "DEF", sales: 5, median_usd: 10.5, p25_usd: 9, p75_usd: 12, last_sale_at: "t", mean_usd: 11.25, p10_usd: 7, p90_usd: 15 })
  })

  it("comp ladder: a non-array is ok:false; [] is ok:true and empty", async () => {
    state.queue.push({ data: null, error: null })
    expect((await readCompLadder()).ok).toBe(false)
    state.queue.push({ data: [], error: null })
    expect(await readCompLadder()).toEqual({ ok: true, value: [] })
  })
})

describe("readSales", () => {
  it("applies every filter, clamps the page, and attaches names", async () => {
    state.queue.push({ data: [{ kind: "player", nft_id: "7", price_usd: "12.5", venue: "v", is_primary: false, sold_at: "t", transaction_hash: "h" }], error: null, count: 41 })
    state.queue.push({ data: [{ kind: "player", nft_id: 7, name: "Mbappé", image_url: "i" }], error: null })
    const r = await readSales(MFL_COLLECTION_ID, { kind: "player", nftId: 7, minOverall: 70, maxOverall: 90, days: 7, sort: "price", limit: 500, offset: -3 })
    expect(r.ok && r.value).toMatchObject({ total: 41, rows: [{ nft_id: 7, price_usd: 12.5, name: "Mbappé", image_url: "i" }] })
    expect(called("range")[0]).toEqual([0, 99])
    expect(called("order")[0]).toEqual(["price_usd", { ascending: false }])
    expect(called("gte").map((a) => a[0])).toEqual(["overall_at_sale", "sold_at"])
  })

  it("a failed names lookup still returns the rows, unnamed (honest rows, not a failure)", async () => {
    state.queue.push({ data: [{ kind: "club", nft_id: 3, price_usd: 1, sold_at: "t" }], error: null, count: null })
    state.queue.push(new Error("names timeout"))
    const r = await readSales(MFL_COLLECTION_ID)
    expect(r.ok && r.value).toMatchObject({ total: null, rows: [{ nft_id: 3, name: null }] })
    expect(called("order")[0]).toEqual(["sold_at", { ascending: false }])
  })

  it("asks for the total unless told not to (counting walks every sale)", async () => {
    state.queue.push({ data: [], error: null, count: 9 }); await readSales(MFL_COLLECTION_ID)
    state.queue.push({ data: [], error: null }); const r = await readSales(MFL_COLLECTION_ID, { count: false })
    expect(called("select").filter((a) => String(a[0]).includes("price_usd")).map((a) => a[1])).toEqual([{ count: "exact" }, undefined])
    expect(r).toEqual({ ok: true, value: { rows: [], total: null } })
  })

  it("a failed sales read is ok:false", async () => {
    state.queue.push({ data: null, error: { message: "boom" } })
    expect(await readSales(MFL_COLLECTION_ID)).toEqual({ ok: false, error: "boom" })
  })
})

describe("readItem — never seen is ok:true null, a failure is ok:false", () => {
  it("returns the item with a numeric id", async () => {
    state.queue.push({ data: { kind: "player", nft_id: "9", name: "x" }, error: null })
    expect(await readItem(MFL_COLLECTION_ID, "player", 9)).toEqual({ ok: true, value: { kind: "player", nft_id: 9, name: "x" } })
  })
  it("distinguishes not-seen from failed", async () => {
    state.queue.push({ data: null, error: null })
    expect(await readItem(MFL_COLLECTION_ID, "player", 9)).toEqual({ ok: true, value: null })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readItem(MFL_COLLECTION_ID, "player", 9)).toEqual({ ok: false, error: "down" })
  })
})

describe("readBallerz / readBallerzFacets", () => {
  it("filters and sorts by a rating with nulls last", async () => {
    state.queue.push({ data: [{ template_id: "1", set_id: "2", overall: "84.8" }], error: null, count: 1 })
    const r = await readBallerz({ team: "Hawks", body: "Robot", role: "Captain", number: 5, sort: "dunks", limit: 0 })
    // A row with no rarity read keeps null, never 0 (2026-12-11).
    expect(r).toEqual({ ok: true, value: { rows: [{ template_id: 1, set_id: 2, overall: 84.8, rarity_score: null, rarity_rank: null }], total: 1 } })
    expect(called("order")[0]).toEqual(["dunks", { ascending: false, nullsFirst: false }])
    expect(called("range")[0]).toEqual([0, 0])
    expect(called("eq")).toEqual([["team", "Hawks"], ["body", "Robot"], ["role", "Captain"], ["baller_number", 5]])
    // 2026-11-28: a Baller is a MINTED template (122 set-2 templates were never minted).
    expect(called("gt")[0]).toEqual(["minted", 0])
  })

  // 2026-12-11: rarity rank 1 = rarest, so the rarity sort is ASCENDING (a ratings sort is descending).
  it("sorts by rarity rank ascending and reads rarity as numbers", async () => {
    state.queue.push({ data: [{ template_id: "9", set_id: "2", overall: "80.0", rarity_score: "2432.36", rarity_rank: 1 }], error: null, count: 1 })
    const r = await readBallerz({ sort: "rarity", limit: 6 })
    expect(called("order")[0]).toEqual(["rarity_rank", { ascending: true, nullsFirst: false }])
    expect(r.ok && r.value.rows[0]).toMatchObject({ template_id: 9, rarity_score: 2432.36, rarity_rank: 1 })
  })

  // 2026-12-11: the Shootout sort reads the generated shootout_xp column, highest first.
  it("sorts by expected Shootout rack, highest first", async () => {
    state.queue.push({ data: [], error: null, count: 0 })
    await readBallerz({ sort: "shootout" })
    expect(called("order")[0]).toEqual(["shootout_xp", { ascending: false, nullsFirst: false }])
  })

  it("default sort is by number; a failed read is ok:false", async () => {
    state.queue.push({ data: null, error: { message: "x" } })
    expect((await readBallerz()).ok).toBe(false)
    expect(called("order")[0]).toEqual(["baller_number", { ascending: true }])
  })

  it("an unread overall stays null, never 0", async () => {
    state.queue.push({ data: [{ template_id: 1, set_id: 2, overall: null }], error: null, count: 1 })
    const r = await readBallerz({})
    expect(r.ok && r.value.rows[0].overall).toBeNull()
  })

  // 2026-12-06: one RPC (get_ballerz_facets) replaced ten paged reads per catalog render.
  it("facets come from one RPC; a failed or misshapen answer is ok:false, never an empty filter list", async () => {
    state.queue.push({ data: { total: 3, teams: [{ v: "A", n: 2 }, { v: "B", n: 1 }], bodies: [{ v: "Human I", n: 3 }], roles: [{ v: "Player", n: 3 }] }, error: null })
    expect(await readBallerzFacets()).toEqual({ ok: true, value: { total: 3, teams: [{ team: "A", n: 2 }, { team: "B", n: 1 }], bodies: [{ v: "Human I", n: 3 }], roles: [{ v: "Player", n: 3 }] } })
    expect(called("rpc")).toEqual([["get_ballerz_facets"]])
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readBallerzFacets()).toEqual({ ok: false, error: "down" })
    state.queue.push({ data: { teams: [] }, error: null })
    expect((await readBallerzFacets()).ok).toBe(false)
  })
})

describe("a Baller's page is keyed by template (2026-12-06)", () => {
  const profile = {
    baller: { template_id: "1741", set_id: "2", baller_number: 1769, team: "Seattle Scream", overall: "84.8", shooting: 84, playmaking: 85, defense: 82, dunks: 88 },
    total: 9902,
    ranks: { overall: 1047, shooting: 2806, playmaking: 2398, defense: 3704, dunks: 1432 },
    counts: { team: 242, role: 9509, body: 1746, hair: 266, jersey: 4833, accessories: 3372 },
    team_rank: 34,
    nft: null,
    sales: { n: 0, last_price_usd: null, last_sold_at: null },
  }

  it("readBallerProfile maps the profile; a Baller RPC has not located has nft null, not a made-up id", async () => {
    state.queue.push({ data: profile, error: null })
    const r = await readBallerProfile(1741)
    expect(called("rpc")[0]).toEqual(["get_baller_profile", { p_template_id: 1741 }])
    expect(r.ok && r.value).toMatchObject({ total: 9902, team_rank: 34, nft: null, sales: { n: 0, last_price_usd: null } })
    expect(r.ok && r.value?.baller).toMatchObject({ template_id: 1741, set_id: 2, overall: 84.8 })
  })

  it("carries the located NFT, its holder and the last sale", async () => {
    state.queue.push({ data: { ...profile, nft: { nft_id: "5402", holder_address: "0xab", holder_checked_at: "2026-12-06T00:00:00Z", username: "windmill_jam19" }, sales: { n: 2, last_price_usd: "150.00", last_sold_at: "2026-04-22T21:02:08Z" } }, error: null })
    const r = await readBallerProfile(1741)
    expect(r.ok && r.value?.nft).toEqual({ nft_id: 5402, holder_address: "0xab", holder_checked_at: "2026-12-06T00:00:00Z", username: "windmill_jam19", label: null })
    state.queue.push({ data: { ...profile, nft: { nft_id: 1, holder_address: "0x9eef2e4511390ce4", holder_checked_at: null, username: null, label: "BALLERZ project wallet" } }, error: null })
    const sys = await readBallerProfile(1741)
    expect(sys.ok && sys.value?.nft?.label).toBe("BALLERZ project wallet")
    expect(r.ok && r.value?.sales).toEqual({ n: 2, last_price_usd: 150, last_sold_at: "2026-04-22T21:02:08Z" })
  })

  it("no such template is ok:null; a failed read is ok:false; a misshapen answer is ok:false", async () => {
    state.queue.push({ data: null, error: null })
    expect(await readBallerProfile(1)).toEqual({ ok: true, value: null })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readBallerProfile(1)).toEqual({ ok: false, error: "down" })
    state.queue.push({ data: { baller: profile.baller }, error: null })
    expect((await readBallerProfile(1)).ok).toBe(false)
  })

  it("readBallerTemplateForNft: an NFT RPC never read is ok:null, a failed read is ok:false", async () => {
    state.queue.push({ data: null, error: null })
    expect(await readBallerTemplateForNft(9)).toEqual({ ok: true, value: null })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readBallerTemplateForNft(9)).toEqual({ ok: false, error: "down" })
    state.queue.push({ data: { kind: "baller", nft_id: 5402 }, error: null })
    state.queue.push({ data: { template_id: "3383" }, error: null })
    expect(await readBallerTemplateForNft(5402)).toEqual({ ok: true, value: 3383 })
  })
})

describe("BALLERZ holder board and summary (2026-12-06)", () => {
  it("the board maps rows; a failed or misshapen read is ok:false, never 'no holders'", async () => {
    state.queue.push({ data: { total: 9902, located: 49, holders: 10, oldest_check: "a", newest_check: "b", top: [{ holder_address: "0xab", username: null, ballerz: "11", best_overall: "91.5", teams: 9 }] }, error: null })
    expect(await readBallerzHolderBoard(25)).toEqual({ ok: true, value: { total: 9902, located: 49, holders: 10, system_held: 0, evm_held: 0, evm_wallets: 0, oldest_check: "a", newest_check: "b", top: [{ holder_address: "0xab", username: null, ballerz: 11, best_overall: 91.5, teams: 9 }] } })
    expect(called("rpc")[0]).toEqual(["get_ballerz_holder_board", { p_limit: 25 }])
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readBallerzHolderBoard()).toEqual({ ok: false, error: "down" })
    state.queue.push({ data: { total: 9902, holders: 1, top: [] }, error: null })
    expect((await readBallerzHolderBoard()).ok).toBe(false)
  })

  it("the summary keeps an absent median null (no sales is not $0)", async () => {
    state.queue.push({ data: { sales: { n: 0, transfers: 0, first_at: null, last_at: null, median_usd: null, max_usd: null, volume_usd: null }, top_rated: [{ template_id: 1, set_id: 2, overall: "99.0" }] }, error: null })
    const r = await readBallerzSummary()
    expect(r.ok && r.value.sales).toEqual({ n: 0, transfers: 0, first_at: null, last_at: null, median_usd: null, max_usd: null, volume_usd: null })
    expect(r.ok && r.value.top_rated[0].overall).toBe(99)
    state.queue.push({ data: { top_rated: [] }, error: null })
    expect((await readBallerzSummary()).ok).toBe(false)
  })
})

describe("readBallerzTeam (2026-12-06)", () => {
  it("maps a team; an unknown team is ok:null; a failed or misshapen read is ok:false", async () => {
    state.queue.push({ data: { team: "Portland Bats", ballerz: 222, avg_overall: "80.1", best_overall: "96.3", located: 140, holders: 88, top: [{ holder_address: "0xab", username: "a", ballerz: "6" }] }, error: null })
    expect(await readBallerzTeam("Portland Bats")).toEqual({ ok: true, value: { team: "Portland Bats", ballerz: 222, avg_overall: 80.1, best_overall: 96.3, located: 140, holders: 88, top: [{ holder_address: "0xab", username: "a", ballerz: 6 }] } })
    expect(called("rpc")[0]).toEqual(["get_ballerz_team_summary", { p_team: "Portland Bats" }])
    state.queue.push({ data: null, error: null })
    expect(await readBallerzTeam("Nope")).toEqual({ ok: true, value: null })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readBallerzTeam("x")).toEqual({ ok: false, error: "down" })
    state.queue.push({ data: { team: "x", ballerz: 1 }, error: null })
    expect((await readBallerzTeam("x")).ok).toBe(false)
  })
})

describe("readHeldBallerTemplates (2026-12-06)", () => {
  it("returns the templates the wallet holds; no ids asks nothing; a failed read is ok:false, never 'holds none'", async () => {
    state.queue.push({ data: [{ template_id: "11" }], error: null })
    const r = await readHeldBallerTemplates("0xab", [10, 11])
    expect(r.ok && [...r.value]).toEqual([11])
    expect(called("eq")).toContainEqual(["holder_address", "0xab"])
    expect(called("in").at(-1)).toEqual(["template_id", [10, 11]])
    state.calls = []
    expect(await readHeldBallerTemplates("0xab", [])).toEqual({ ok: true, value: new Set() })
    expect(state.calls).toEqual([])
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readHeldBallerTemplates("0xab", [1])).toEqual({ ok: false, error: "down" })
  })
})

describe("BALLERZ reads list MINTED templates only (2026-11-28: 122 set-2 templates were never minted)", () => {
  it("readBallerz filters minted > 0 (the facet, profile, board and summary functions do it in SQL)", async () => {
    state.queue.push({ data: [], error: null, count: 0 })
    await readBallerz({})
    const gts = called("gt")
    expect(gts.length).toBe(1)
    expect(gts[0]).toEqual(["minted", 0])
  })
})

describe("a Baller sale row carries its team (2026-12-06: the sales table said only \"Baller\")", () => {
  it("reads the team from the item's traits for a Baller and leaves it null for other kinds", async () => {
    state.queue.push({ data: [{ kind: "baller", nft_id: "5402", price_usd: "150", venue: "dapper_offers_v2", is_primary: false, sold_at: "x", overall_at_sale: null, positions_at_sale: null, division_at_sale: null, buyer_address: null, seller_address: null, transaction_hash: "t" }], error: null, count: 1 })
    state.queue.push({ data: [{ kind: "baller", nft_id: 5402, name: "Baller #3383", image_url: null, team: "Portland Bats" }], error: null })
    const r = await readSales(BALLERZ_COLLECTION_ID, {})
    expect(r.ok && r.value.rows[0]).toMatchObject({ name: "Baller #3383", team: "Portland Bats" })
    state.queue.push({ data: [{ kind: "player", nft_id: 7, price_usd: 1, venue: "v", is_primary: false, sold_at: "x", transaction_hash: "t" }], error: null, count: 1 })
    state.queue.push({ data: [{ kind: "player", nft_id: 7, name: "P", image_url: null, team: "should not leak" }], error: null })
    const m = await readSales(MFL_COLLECTION_ID, {})
    expect(m.ok && m.value.rows[0].team).toBeNull()
  })
})

describe("MFL Clubs by division (backtest 2026-11-28: a typical price only at ≥ 20 comparable sales)", () => {
  it("readClubLadder maps the rows; a failed read is ok:false, never an empty ladder", async () => {
    const { readClubLadder } = await import("@/lib/flow-items/read")
    state.queue.push({ data: [{ division: "9", sales: "56", median_usd: "35.00", p25_usd: "35.00", p75_usd: "37.00", mean_usd: "37.20", last_sale_at: "2026-11-28" }], error: null })
    expect(await readClubLadder(30)).toEqual({ ok: true, value: [{ division: 9, sales: 56, median_usd: 35, p25_usd: 35, p75_usd: 37, mean_usd: 37.2, last_sale_at: "2026-11-28" }] })
    expect(called("rpc").at(-1)).toEqual(["get_mfl_club_ladder", { p_days: 30 }])
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readClubLadder()).toEqual({ ok: false, error: "down" })
  })

  it("clubValueFor: typical at ≥ 20, range at 3–19, null under 3 or with no division", async () => {
    const { clubValueFor, CLUB_TYPICAL_MIN_SALES } = await import("@/lib/flow-items/read")
    const row = (division: number, sales: number) => ({ division, sales, median_usd: 35, p25_usd: 30, p75_usd: 40, mean_usd: 36, last_sale_at: "x" })
    const ladder = [row(9, CLUB_TYPICAL_MIN_SALES), row(6, CLUB_TYPICAL_MIN_SALES - 1), row(3, 2)]
    expect(clubValueFor(ladder, 9)).toMatchObject({ kind: "typical", median_usd: 35, sales: 20 })
    const r = clubValueFor(ladder, 6)
    expect(r).toMatchObject({ kind: "range", p25_usd: 30, p75_usd: 40, sales: 19 })
    // The range carries no point price under any name.
    expect(r && "median_usd" in r).toBe(false)
    expect(clubValueFor(ladder, 3)).toBeNull()
    expect(clubValueFor(ladder, 1)).toBeNull()
    expect(clubValueFor(ladder, null)).toBeNull()
  })
})

describe("readPackOpening — attribution by pack type (2026-11-29)", () => {
  const open = { open_tx: "t", opener: "0xab", block_height: "1000", opened_at: "2026-11-29T00:00:00Z" }
  const kickoff = { name: "Kickoff Pack", slots: [{ type: "COMMON", count: "2" }] }

  it("not opened is ok:null", async () => {
    const { readPackOpening } = await import("@/lib/flow-items/read")
    state.queue.push({ data: null, error: null })
    expect(await readPackOpening(5)).toEqual({ ok: true, value: null })
  })

  it("lists the Players only when the deliveries before the opener's next opening match the Pack's yield — one-per-tx deliveries are summed", async () => {
    const { readPackOpening } = await import("@/lib/flow-items/read")
    state.queue.push({ data: open, error: null }) // the opening
    state.queue.push({ data: null, error: null }) // RPC never saw the Pack held
    state.queue.push({ data: { template_id: 53 }, error: null }) // its mint record
    state.queue.push({ data: { block_height: 1100 }, error: null }) // the opener's next opening
    state.queue.push({ data: kickoff, error: null })
    state.queue.push({ data: [{ player_ids: ["7"], block_height: 1020 }, { player_ids: ["8"], block_height: 1030 }], error: null })
    state.queue.push({ data: [{ nft_id: "7", name: "A", overall: 70, positions: ["CB"] }], error: null })
    const r = await readPackOpening(5)
    expect(r).toMatchObject({ ok: true, value: { attribution: "exact", template_name: "Kickoff Pack", expected_players: 2 } })
    expect(r.ok && r.value?.players?.map((x) => x.nft_id)).toEqual([7, 8])
    // The window ends before the opener's next opening.
    expect(called("lte").at(-1)).toEqual(["block_height", 1099])
  })

  it("a count that does not match the yield is unattributable — no partial list", async () => {
    const { readPackOpening } = await import("@/lib/flow-items/read")
    state.queue.push({ data: open, error: null })
    state.queue.push({ data: null, error: null })
    state.queue.push({ data: { template_id: 53 }, error: null })
    state.queue.push({ data: null, error: null })
    state.queue.push({ data: kickoff, error: null })
    state.queue.push({ data: [{ player_ids: ["7"], block_height: 1020 }], error: null })
    const r = await readPackOpening(5)
    expect(r).toMatchObject({ ok: true, value: { attribution: "unattributable", players: null, expected_players: 2 } })
  })

  it("a Club Pack is club_only; an unknown type with deliveries is unattributable; a failed read is ok:false", async () => {
    const { readPackOpening, packYield } = await import("@/lib/flow-items/read")
    expect(packYield([{ type: "CLUB", count: "1" }])).toEqual({ players: 0, club: true })
    expect(packYield([{ type: "COMMON", count: "1" }, { type: "LIMITED", count: "1" }, { type: "UNCOMMON", count: 1 }])).toEqual({ players: 3, club: false })
    expect(packYield([])).toBeNull()
    state.queue.push({ data: open, error: null })
    state.queue.push({ data: null, error: null })
    state.queue.push({ data: null, error: null }) // no mint record either
    state.queue.push({ data: null, error: null })
    state.queue.push({ data: [{ player_ids: ["7"], block_height: 1020 }], error: null })
    expect(await readPackOpening(5)).toMatchObject({ ok: true, value: { attribution: "unattributable", expected_players: null } })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readPackOpening(5)).toEqual({ ok: false, error: "down" })
  })
})

describe("readPackReturns (2026-11-29)", () => {
  it("maps numerics (NULL stays null) and a failed read is ok:false, never an empty table", async () => {
    const { readPackReturns } = await import("@/lib/flow-items/read")
    state.queue.push({ data: [{ template_id: "53", template_name: "Kickoff Pack", players_per_pack: 2, openings: 60, attributed: 50, valued: 45, median_usd: "3.15", p25_usd: "2.10", p75_usd: "4.40", mean_usd: "3.60", pack_price_usd: null, computed_at: "2026-11-29T17:03:00Z" }], error: null })
    const r = await readPackReturns()
    expect(r).toMatchObject({ ok: true, value: [{ template_id: 53, median_usd: 3.15, pack_price_usd: null, valued: 45 }] })
    // 2026-11-29T17:03Z is hours old by now → stale, so the page says "out of date".
    expect(r.ok && r.value[0].stale).toBe(true)
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readPackReturns()).toEqual({ ok: false, error: "down" })
  })
})

describe("fresh-pull comparables (2026-11-29)", () => {
  const row = (o: Record<string, unknown>) => ({ overall: 70, position_group: "MID", sales: 5, median_usd: 10, p25_usd: 8, p75_usd: 12, last_sale_at: "t", mean_usd: 11, p10_usd: 6, p90_usd: 15, ...o })

  it("compValueForPlayer: fresh → fresh range + mean; other → all-sales RANGE with the non-fresh MEAN; a fresh pull with too few fresh comps is unpriced, not priced as old", async () => {
    const { compValueForPlayer } = await import("@/lib/flow-items/read")
    const comps = {
      all: [row({ p25_usd: 9, p75_usd: 20, mean_usd: 16 })],
      fresh: [row({ p25_usd: 25, p75_usd: 40, mean_usd: 33 })],
      nonFresh: [row({ p25_usd: 7, p75_usd: 11, mean_usd: 10 })],
    }
    expect(compValueForPlayer(comps, 70, "MID", true)).toMatchObject({ p25_usd: 25, p75_usd: 40, mean_usd: 33, fresh: true })
    expect(compValueForPlayer(comps, 70, "MID", false)).toMatchObject({ p25_usd: 9, p75_usd: 20, mean_usd: 10, fresh: false })
    expect(compValueForPlayer({ ...comps, fresh: [row({ sales: 2 })] }, 70, "MID", true)).toBeNull()
  })

  it("readPlayerComps fails if EITHER ladder fails (a half-read would price fresh pulls as old)", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    state.queue.push({ data: [], error: null }, { data: null, error: { message: "down" } })
    expect(await readPlayerComps()).toMatchObject({ ok: false })
  })

  it("readFreshPlayers chunks under the 2,000-id cap and any failed chunk fails the read", async () => {
    const { readFreshPlayers } = await import("@/lib/flow-items/read")
    const ids = Array.from({ length: 2500 }, (_, i) => i + 1)
    state.queue.push({ data: [5, 7], error: null }, { data: [], error: null }, { data: [2400], error: null })
    const r = await readFreshPlayers(ids)
    expect(r).toEqual({ ok: true, value: new Set([5, 7, 2400]) })
    state.queue.push({ data: [5], error: null }, { data: null, error: { message: "x" } })
    expect(await readFreshPlayers(ids)).toEqual({ ok: false, error: "x" })
  })
})

describe("readPackResale (2026-11-29)", () => {
  it("maps numerics; a failed read is ok:false, never an empty list", async () => {
    const { readPackResale } = await import("@/lib/flow-items/read")
    state.queue.push({ data: [{ template_id: "32", resales: "47", median_usd: "109.00", last_sale_at: "t" }], error: null })
    expect(await readPackResale()).toEqual({ ok: true, value: [{ template_id: 32, resales: 47, median_usd: 109, last_sale_at: "t" }] })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readPackResale()).toEqual({ ok: false, error: "down" })
  })
})

describe("2026-12-06 — transfers, pack type names, search, recent pulls", () => {
  it("isTransferSale: a cent or two on the secondary market is a transfer; the publisher's own sale and a real price are not", () => {
    expect(TRANSFER_MAX_USD).toBe(0.02)
    expect(isTransferSale(0.01, false)).toBe(true)
    expect(isTransferSale(0.02, false)).toBe(true)
    expect(isTransferSale(0.03, false)).toBe(false)
    expect(isTransferSale(0.01, true)).toBe(false)
    expect(isTransferSale(Number.NaN, false)).toBe(false)
    expect(COMP_CLAIM_MIN_SALES).toBeGreaterThan(COMP_MIN_SALES)
  })

  it("readSales looks names up by kind AND id, the order of the table's key (2026-12-29)", async () => {
    const sale = (kind: string, nft_id: number) => ({ kind, nft_id, price_usd: 5, is_primary: false })
    state.queue.push({ data: [sale("player", 7), sale("club", 7), sale("player", 9)], error: null, count: 3 })
    state.queue.push({ data: [{ kind: "player", nft_id: 7, name: "A", image_url: null, team: null }, { kind: "club", nft_id: 7, name: "B", image_url: null, team: null }], error: null })
    const r = await readSales(MFL_COLLECTION_ID)
    expect(r.ok && r.value.rows.map((x) => x.name)).toEqual(["A", "B", null])
    expect(called("in")).toContainEqual(["kind", ["player", "club"]])
    expect(called("in")).toContainEqual(["nft_id", [7, 9]])
  })

  it("readSales flags a transfer row and names an unread Pack by its mint's pack type", async () => {
    state.queue.push({ data: [
      { kind: "player", nft_id: "7", price_usd: "0.01", venue: "dapper_offers_v2", is_primary: false, sold_at: "t", transaction_hash: "h" },
      { kind: "pack", nft_id: "249432", price_usd: "5", venue: "dapper_storefront_v2", is_primary: false, sold_at: "t", transaction_hash: "i" },
    ], error: null, count: 2 })
    state.queue.push({ data: [{ kind: "player", nft_id: 7, name: "A", image_url: null }], error: null }) // names: the Pack has no row
    state.queue.push({ data: [{ pack_id: "249432", template_id: "52" }], error: null }) // mints
    state.queue.push({ data: [{ id: 52, name: "Limited Pack" }], error: null }) // templates
    const r = await readSales(MFL_COLLECTION_ID)
    expect(r.ok && r.value.rows).toMatchObject([{ nft_id: 7, transfer: true }, { nft_id: 249432, name: "Limited Pack", transfer: false }])
  })

  it("a failed mint lookup leaves the Pack unnamed — still a row, not a failure; BALLERZ never asks for mints", async () => {
    state.queue.push({ data: [{ kind: "pack", nft_id: 1, price_usd: 5, is_primary: true, sold_at: "t", transaction_hash: "i" }], error: null, count: 1 })
    state.queue.push({ data: [], error: null })
    state.queue.push(new Error("mints timeout"))
    const r = await readSales(MFL_COLLECTION_ID)
    expect(r.ok && r.value.rows).toMatchObject([{ nft_id: 1, name: null, transfer: false }])
    state.calls = []
    state.queue.push({ data: [{ kind: "baller", nft_id: 2, price_usd: 5, is_primary: false, sold_at: "t", transaction_hash: "j" }], error: null, count: 1 })
    state.queue.push({ data: [], error: null })
    await readSales(BALLERZ_COLLECTION_ID)
    expect(called("from").map((a) => a[0])).not.toContain("mfl_pack_mints")
  })

  it("cleanItemSearch strips wildcard characters and refuses under 2 characters", () => {
    expect(cleanItemSearch("  Hoffmann%  ")).toBe("Hoffmann")
    expect(cleanItemSearch("a_b")).toBe("a b")
    expect(cleanItemSearch("%")).toBeNull()
    expect(cleanItemSearch("a")).toBeNull()
    expect(cleanItemSearch(null)).toBeNull()
    expect(cleanItemSearch("x".repeat(80))?.length).toBe(40)
  })

  it("searchItems: Players and Clubs by name, best rating first; too-short runs no query; a failed read is ok:false", async () => {
    expect(await searchItems(MFL_COLLECTION_ID, "a")).toEqual({ ok: true, value: [] })
    expect(called("from")).toHaveLength(0)
    state.queue.push({ data: [{ kind: "player", nft_id: "9", name: "Philipp Hoffmann", image_url: null, overall: 83, positions: ["ST"], division: null }], error: null })
    const r = await searchItems(MFL_COLLECTION_ID, "hoff", 500)
    expect(r).toEqual({ ok: true, value: [{ kind: "player", nft_id: 9, name: "Philipp Hoffmann", image_url: null, overall: 83, positions: ["ST"], division: null }] })
    expect(called("ilike")[0]).toEqual(["name", "%hoff%"])
    expect(called("not")[0]).toEqual(["name", "like", "Club License #%"]) // 2,618 unfounded licences are not Clubs to find
    expect(called("in")[0]).toEqual(["kind", ["player", "club"]])
    expect(called("limit")[0]).toEqual([60])
    state.queue.push({ data: null, error: { message: "boom" } })
    expect(await searchItems(MFL_COLLECTION_ID, "hoff")).toEqual({ ok: false, error: "boom" })
  })

  it("readRecentPulls: rows + the openings count; a failed count keeps the pulls with openings null; a failed pulls read is ok:false", async () => {
    const pull = { player_id: "5", name: "Domingos Barros", overall: "93", positions: ["CM"], image_url: null, delivered_at: "t", to_address: "0x1" }
    state.queue.push({ data: [pull], error: null })
    state.queue.push({ data: null, error: null, count: 7578 })
    const r = await readRecentPulls(7, 12)
    expect(r).toEqual({ ok: true, value: { pulls: [{ player_id: 5, name: "Domingos Barros", overall: 93, positions: ["CM"], image_url: null, delivered_at: "t", to_address: "0x1" }], openings: 7578 } })
    expect(called("rpc")[0]).toEqual(["get_mfl_recent_pulls", { p_days: 7, p_limit: 12 }])
    state.queue.push({ data: [pull], error: null })
    state.queue.push({ data: null, error: { message: "count down" } })
    const noCount = await readRecentPulls()
    expect(noCount.ok && noCount.value.openings).toBeNull()
    expect(noCount.ok && noCount.value.pulls).toHaveLength(1)
    state.queue.push({ data: null, error: { message: "down" } })
    state.queue.push({ data: null, error: null, count: 3 })
    expect(await readRecentPulls()).toEqual({ ok: false, error: "down" })
  })
})

describe("2026-12-06 — listings census reads", () => {
  it("the page's horizon is the reader's horizon", async () => {
    const { MFL_LISTING_HORIZON_DAYS } = await import("@/lib/flow-items/mfl-api-reader")
    expect(LISTINGS_HORIZON_DAYS).toBe(MFL_LISTING_HORIZON_DAYS)
  })

  it("readListingsStatus: open counts are reported only for a RECENT walk; an old walk reports null, never 0", async () => {
    state.queue.push({ data: { walk_finished_at: "2026-12-06T18:00:00Z", walk_is_recent: true, open: 4120, open_with_age: 4100 }, error: null })
    expect(await readListingsStatus()).toEqual({ ok: true, value: { walkFinishedAt: "2026-12-06T18:00:00Z", walkIsRecent: true, open: 4120, openWithAge: 4100 } })
    expect(called("rpc")[0]).toEqual(["get_mfl_listings_status", { p_max_age_hours: LISTINGS_MAX_AGE_HOURS }])
    state.queue.push({ data: { walk_finished_at: "2026-12-01T18:00:00Z", walk_is_recent: false, open: 0, open_with_age: 0 }, error: null })
    expect(await readListingsStatus()).toEqual({ ok: true, value: { walkFinishedAt: "2026-12-01T18:00:00Z", walkIsRecent: false, open: null, openWithAge: null } })
    state.queue.push({ data: { walk_finished_at: null, walk_is_recent: false, open: 0 }, error: null })
    expect(await readListingsStatus()).toMatchObject({ ok: true, value: { walkFinishedAt: null, open: null } })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readListingsStatus()).toEqual({ ok: false, error: "down" })
  })

  it("readListingBoard: passes the filters, keeps an unknown age null, takes matched from the rows; a failed read is ok:false", async () => {
    state.queue.push({ data: [{ listing_id: "9", player_id: "5", name: "A", image_url: null, overall: 83, positions: ["ST"], position_group: "FWD", age: null, fresh: true, price_usd: "90", listed_at: null, comp_sales: "12", comp_p25_usd: "150", comp_p75_usd: "260", matched: "73" }], error: null })
    const r = await readListingBoard({ minOverall: 80, maxAge: 28, limit: 999 })
    expect(r.ok && r.value).toMatchObject({ matched: 73, rows: [{ listing_id: 9, player_id: 5, age: null, fresh: true, price_usd: 90, comp_sales: 12, comp_p25_usd: 150 }] })
    expect(called("rpc")[0][1]).toMatchObject({ p_min_overall: 80, p_max_overall: null, p_max_age: 28, p_limit: 200, p_min_comps: 10 })
    state.queue.push({ data: [], error: null })
    expect(await readListingBoard()).toEqual({ ok: true, value: { rows: [], matched: 0 } })
    state.queue.push({ data: null, error: { message: "boom" } })
    expect(await readListingBoard()).toEqual({ ok: false, error: "boom" })
  })

  it("readPlayerAge: read, not read yet, and failed are three answers", async () => {
    const now = Date.parse("2026-12-24T18:00:00Z")
    state.queue.push({ data: { age: 24, read_at: "2026-12-10T00:00:00Z" }, error: null }, { data: null, error: null })
    expect(await readPlayerAge(5, now)).toEqual({ ok: true, value: { age: 24, readAge: 24, readAt: "2026-12-10T00:00:00Z", turnsSince: 0, turnAt: null } })
    state.queue.push({ data: null, error: null }, { data: null, error: null })
    expect(await readPlayerAge(5, now)).toEqual({ ok: true, value: null })
    state.queue.push({ data: null, error: { message: "down" } }, { data: null, error: null })
    expect(await readPlayerAge(5, now)).toEqual({ ok: false, error: "down" })
  })

  it("readPlayerAge (2026-12-24): an age read before the recorded Season 19 turn is a year older now, even when the detector's read fails", async () => {
    const now = Date.parse("2026-12-24T18:00:00Z")
    for (const turn of [{ data: null, error: null }, { data: null, error: { message: "turn down" } }]) {
      state.queue.push({ data: { age: 27, read_at: "2026-12-07T05:55:28Z" }, error: null }, turn)
      expect(await readPlayerAge(5, now)).toEqual({ ok: true, value: { age: 28, readAge: 27, readAt: "2026-12-07T05:55:28Z", turnsSince: 1, turnAt: "2026-12-08T23:47:59.000Z" } })
    }
    expect(called("rpc").at(-1)).toEqual(["get_mfl_last_age_turn", { p_min_players: 200 }])
  })
})

// 2026-12-06: asks RPC read from OpenSea's item pages for Ballerz on Flow EVM.
describe("readBallerAsks", () => {
  const now = Date.parse("2026-12-06T22:30:00Z")
  it("returns recent asks with the Baller's name and template; gates on last_seen_at", async () => {
    state.queue.push({ data: [{ nft_id: "2557", price_usd: "568.93", price_native: "50000", currency: "FLOW", seller_name: "KCTFL", venue_url: "u", last_seen_at: "2026-12-06T22:17:00Z" }], error: null })
    state.queue.push({ data: [{ nft_id: 2557, name: "Baller #1749", template_id: "2577" }], error: null })
    expect(await readBallerAsks(undefined, now)).toEqual({ ok: true, value: [{ nft_id: 2557, template_id: 2577, name: "Baller #1749", price_usd: 568.93, price_native: 50000, currency: "FLOW", seller_name: "KCTFL", venue_url: "u", last_seen_at: "2026-12-06T22:17:00Z" }] })
    // 50 hours back from `now`: an ask two daily reads did not re-confirm is not served as live.
    expect(called("gte")[0]).toEqual(["last_seen_at", "2026-12-04T20:30:00.000Z"])
  })

  it("three states: none is an empty list; a failed asks read or a failed names read is ok:false", async () => {
    state.queue.push({ data: [], error: null })
    expect(await readBallerAsks(829, now)).toEqual({ ok: true, value: [] })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readBallerAsks(829, now)).toEqual({ ok: false, error: "down" })
    state.queue.push({ data: [{ nft_id: 1, venue_url: "u", last_seen_at: "t" }], error: null })
    state.queue.push({ data: null, error: { message: "names down" } })
    expect(await readBallerAsks(undefined, now)).toEqual({ ok: false, error: "names down" })
  })
})

// 2026-12-06: the three MFL ladders take no Player argument, so one instance keeps a COMPLETE read
// for PLAYER_COMPS_TTL_MS (crawler renders were rebuilding them ~38×/min). A failure — including the
// tolerated age-ladder failure — must never be kept, or it would be served again.
describe("readPlayerComps cache (2026-12-06)", () => {
  const rpcCalls = () => state.calls.filter(([m]) => m === "rpc").length
  const ok = () => state.queue.push({ data: [], error: null }, { data: [], error: null }, { data: [], error: null })
  beforeEach(async () => {
    state.queue.length = 0
    state.calls.length = 0
    const { __resetPlayerCompsCache } = await import("@/lib/flow-items/read")
    __resetPlayerCompsCache()
    store.value = null
    store.calls = 0
    store.fail = false
    store.gate = null
  })

  it("serves a complete read from the cache inside the TTL and reads again after it", async () => {
    const { readPlayerComps, PLAYER_COMPS_TTL_MS } = await import("@/lib/flow-items/read")
    let t = 1_000_000
    const now = () => t
    ok()
    expect(await readPlayerComps(30, now)).toMatchObject({ ok: true })
    expect(rpcCalls()).toBe(3)
    t += PLAYER_COMPS_TTL_MS - 1
    expect(await readPlayerComps(30, now)).toMatchObject({ ok: true })
    expect(rpcCalls()).toBe(3)
    t += 2
    ok()
    expect(await readPlayerComps(30, now)).toMatchObject({ ok: true })
    expect(rpcCalls()).toBe(6)
  })

  it("never keeps a failed read: the next caller reads again and can succeed", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    state.queue.push({ data: [], error: null }, { data: null, error: { message: "down" } }, { data: [], error: null })
    expect(await readPlayerComps()).toMatchObject({ ok: false })
    ok()
    expect(await readPlayerComps()).toMatchObject({ ok: true })
    expect(rpcCalls()).toBe(6)
  })

  it("never keeps a read whose age ladder failed (served degraded once, then re-read)", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    state.queue.push({ data: [], error: null }, { data: [], error: null }, { data: null, error: { message: "age down" } })
    const r = await readPlayerComps()
    expect(r).toMatchObject({ ok: true })
    if (r.ok) expect(r.value.freshByAge).toEqual([])
    ok()
    await readPlayerComps()
    expect(rpcCalls()).toBe(6)
  })

  it("concurrent callers share one in-flight read", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    ok()
    const [a, b] = await Promise.all([readPlayerComps(), readPlayerComps()])
    expect(a).toMatchObject({ ok: true })
    expect(b).toBe(a)
    expect(rpcCalls()).toBe(3)
  })
})

// 2026-12-26: the ladders are stored once an hour and that copy is read before the database (65 to 93
// three-ladder reads an hour at ~28,600 blocks each before this). The order is: this instance's kept
// answer, a FRESH stored copy, a live read, and a stored copy under the ceiling only when the live read
// FAILED. The database-only reader (the warm job, the board that stamps a read time) never takes the copy.
describe("readPlayerComps reads the stored hourly ladders first (2026-12-26)", () => {
  const rpcCalls = () => state.calls.filter(([m]) => m === "rpc").length
  const ok = () => state.queue.push({ data: [], error: null }, { data: [], error: null }, { data: [], error: null })
  const row = { overall: 70, position_group: "MID", sales: 9, median_usd: 4, p25_usd: 3, p75_usd: 5, last_sale_at: "t", mean_usd: 4, p10_usd: 2, p90_usd: 6 }
  const storedValue = { all: [row], fresh: [row], nonFresh: [row], freshByAge: [{ ...row, age_band: 2 }] }
  const stored = (o: Record<string, unknown> = {}) => ({ value: storedValue, ageMs: 5 * 60_000, stale: false, ...o })
  beforeEach(async () => {
    state.queue.length = 0
    state.calls.length = 0
    const { __resetPlayerCompsCache } = await import("@/lib/flow-items/read")
    __resetPlayerCompsCache()
    store.value = null
    store.calls = 0
    store.fail = false
    store.gate = null
  })

  it("a fresh stored copy answers with NO ladder read, and is kept for the TTL", async () => {
    const { readPlayerComps, PLAYER_COMPS_TTL_MS } = await import("@/lib/flow-items/read")
    let t = 5_000_000
    const now = () => t
    store.value = stored()
    const r = await readPlayerComps(30, now)
    expect(r).toEqual({ ok: true, value: storedValue })
    expect(rpcCalls()).toBe(0)
    t += PLAYER_COMPS_TTL_MS - 1
    await readPlayerComps(30, now)
    expect(store.calls).toBe(1)
    expect(rpcCalls()).toBe(0)
    t += 2
    await readPlayerComps(30, now)
    expect(store.calls).toBe(2)
    expect(rpcCalls()).toBe(0)
  })

  it("a STALE stored copy is not served while the live read works", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    store.value = stored({ stale: true, ageMs: 2 * 60 * 60_000 })
    ok()
    const r = await readPlayerComps()
    expect(rpcCalls()).toBe(3)
    expect(r).toMatchObject({ ok: true })
    if (r.ok) expect(r.value.all).toEqual([])
  })

  it("the live read failed: a stored copy under the ceiling answers, is not kept, and the database is asked again next time", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    const { PLAYER_COMPS_STALE_CEILING_MS } = await import("@/lib/flow-items/player-comps-store")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      store.value = stored({ stale: true, ageMs: PLAYER_COMPS_STALE_CEILING_MS })
      state.queue.push({ data: null, error: { message: "down" } }, { data: [], error: null }, { data: [], error: null })
      expect(await readPlayerComps()).toEqual({ ok: true, value: storedValue })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0][0])).toContain("down")
      ok()
      const again = await readPlayerComps()
      expect(rpcCalls()).toBe(6)
      if (again.ok) expect(again.value.all).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it("the live read failed and the stored copy is past the ceiling: the failure is the answer", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    const { PLAYER_COMPS_STALE_CEILING_MS } = await import("@/lib/flow-items/player-comps-store")
    store.value = stored({ stale: true, ageMs: PLAYER_COMPS_STALE_CEILING_MS + 1 })
    state.queue.push({ data: null, error: { message: "down" } }, { data: [], error: null }, { data: [], error: null })
    expect(await readPlayerComps()).toEqual({ ok: false, error: "down" })
  })

  it("a live read that answered without the age ladder is returned as it is, not swapped for an older copy", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    store.value = stored({ stale: true, ageMs: 2 * 60 * 60_000 })
    state.queue.push({ data: [], error: null }, { data: [], error: null }, { data: null, error: { message: "age down" } })
    const r = await readPlayerComps()
    expect(r).toMatchObject({ ok: true })
    if (r.ok) expect(r.value).toMatchObject({ all: [], freshByAge: [] })
  })

  it("no stored copy, or a stored read that throws: the database is read as before", async () => {
    const { readPlayerComps, __resetPlayerCompsCache } = await import("@/lib/flow-items/read")
    ok()
    expect(await readPlayerComps()).toMatchObject({ ok: true })
    expect(rpcCalls()).toBe(3)
    __resetPlayerCompsCache()
    store.fail = true
    ok()
    expect(await readPlayerComps()).toMatchObject({ ok: true })
    expect(rpcCalls()).toBe(6)
  })

  it("only the stored window is asked for: another window goes straight to the database", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    store.value = stored()
    ok()
    await readPlayerComps(7)
    expect(store.calls).toBe(0)
    expect(rpcCalls()).toBe(3)
  })

  it("concurrent page reads share one stored read", async () => {
    const { readPlayerComps } = await import("@/lib/flow-items/read")
    store.value = stored()
    const [a, b] = await Promise.all([readPlayerComps(), readPlayerComps()])
    expect(a).toEqual(b)
    expect(store.calls).toBe(1)
  })

  it("the database-only reader never asks for the stored copy and never takes an answer that came from it", async () => {
    const { readPlayerComps, readPlayerCompsLive, readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
    let t = 9_000_000
    const now = () => t
    store.value = stored()
    await readPlayerComps(30, now) // this instance now holds the STORED ladders
    expect(rpcCalls()).toBe(0)
    const callsBefore = store.calls
    ok()
    const live = await readPlayerCompsLive(30, now)
    expect(rpcCalls()).toBe(3)
    expect(store.calls).toBe(callsBefore)
    if (live.ok) expect(live.value.all).toEqual([])
    // ...and its own read is kept as a database read: asked again inside the TTL, no second read.
    t += 1_000
    const d = await readPlayerCompsLiveDetailed(30, now)
    expect(rpcCalls()).toBe(3)
    expect(d).toMatchObject({ complete: true, read: { ok: true } })
    // A page read on the same instance now gets the newer database read, not the stored copy.
    const page = await readPlayerComps(30, now)
    if (page.ok) expect(page.value.all).toEqual([])
  })

  it("a stored copy that arrives AFTER this instance's own database read does not replace it", async () => {
    const { readPlayerComps, readPlayerCompsLive, readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
    const t = 3_000_000
    const now = () => t
    let release: () => void = () => {}
    store.gate = new Promise<void>((r) => (release = r))
    store.value = stored()
    const page = readPlayerComps(30, now) // waits on the stored read
    ok()
    await readPlayerCompsLive(30, now) // the database read lands first
    expect(rpcCalls()).toBe(3)
    release()
    expect(await page).toEqual({ ok: true, value: storedValue })
    // The kept answer is still the database read: the database-only reader takes it without a new read.
    expect(await readPlayerCompsLiveDetailed(30, now)).toMatchObject({ complete: true, read: { ok: true, value: { all: [] } } })
    expect(rpcCalls()).toBe(3)
  })

  it("the detailed reader says when the database was asked and whether every ladder answered", async () => {
    const { readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
    let t = 7_000_000
    const now = () => t
    state.queue.push({ data: [], error: null }, { data: [], error: null }, { data: null, error: { message: "age down" } })
    expect(await readPlayerCompsLiveDetailed(30, now)).toMatchObject({ complete: false, readAt: 7_000_000, read: { ok: true } })
    t = 7_000_500
    ok()
    expect(await readPlayerCompsLiveDetailed(30, now)).toMatchObject({ complete: true, readAt: 7_000_500 })
  })
})

// 2026-12-25: PostgREST answers a COUNTED range whose offset is past the end with 416 / PGRST103, not
// with an empty page. The readers returned ok:false for it, so `/ballerz/market?number=5&page=2` read
// "Couldn't load the catalog right now. Try again in a minute." about a page that no retry would load,
// and the "Nothing on page N" state shipped the same morning could not be reached.
describe("a page past the end of a counted list is an empty page, not a failed read", () => {
  const beyond = () => ({ data: null, error: { message: "Requested range not satisfiable", code: "PGRST103" } })

  it("readBallerz: past the first page it is ok:true, no rows, total unknown", async () => {
    state.queue.push(beyond())
    expect(await readBallerz({ number: 5, limit: 48, offset: 48 })).toEqual({ ok: true, value: { rows: [], total: null } })
  })

  it("readSales: past the first page it is ok:true, no rows, total unknown, and no name lookup is made", async () => {
    state.queue.push(beyond())
    expect(await readSales(MFL_COLLECTION_ID, { kind: "player", limit: 25, offset: 2500 })).toEqual({ ok: true, value: { rows: [], total: null } })
    expect(called("rpc")).toEqual([])
    expect(called("from").length).toBe(1)
  })

  it("on the FIRST page the same code stays a failed read (an empty first page is a 200, so this is something else)", async () => {
    state.queue.push(beyond())
    expect(await readBallerz({ number: 5, offset: 0 })).toEqual({ ok: false, error: "Requested range not satisfiable" })
    state.queue.push(beyond())
    expect(await readSales(MFL_COLLECTION_ID)).toEqual({ ok: false, error: "Requested range not satisfiable" })
  })

  it("any OTHER error past the first page is still a failed read", async () => {
    state.queue.push({ data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } as { message: string } })
    expect(await readBallerz({ offset: 96 })).toEqual({ ok: false, error: "canceling statement due to statement timeout" })
    state.queue.push({ data: null, error: { message: "boom" } })
    expect(await readSales(MFL_COLLECTION_ID, { offset: 25 })).toEqual({ ok: false, error: "boom" })
  })

  it("isPageBeyondTheEnd keys on the code and on an offset past 0, nothing else", () => {
    expect(isPageBeyondTheEnd({ code: "PGRST103", message: "x" }, 48)).toBe(true)
    expect(isPageBeyondTheEnd({ code: "PGRST103", message: "x" }, 0)).toBe(false)
    expect(isPageBeyondTheEnd({ code: "57014", message: "Requested range not satisfiable" }, 48)).toBe(false)
    expect(isPageBeyondTheEnd(null, 48)).toBe(false)
    expect(isPageBeyondTheEnd("PGRST103", 48)).toBe(false)
  })
})
