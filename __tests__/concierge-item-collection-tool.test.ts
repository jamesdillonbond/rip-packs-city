import { describe, it, expect } from "vitest"
import { runItemCollectionTool, itemGrainRefusal, itemCollectionSlug, ITEM_GRAIN_SAFE_TOOLS, CLAIM_MIN_SALES, type ItemCollectionToolDeps } from "@/lib/concierge/item-collection-tool"
import { clubValueFor, compValueFor, compValueForPlayer, positionGroup, COMP_CLAIM_MIN_SALES, type CompRow } from "@/lib/flow-items/read"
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
