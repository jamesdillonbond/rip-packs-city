// 2026-10-19 — the concierge could read neither the Panini pack market nor the Panini
// premiums boards, and its prompt told users Panini had "no Collection analyzer, no
// Sniper" three weeks after both tabs shipped (09-27 / 09-28). These pin the reads'
// honesty (a failed read is never an empty board), the pack-EV gate (a mean-only edge
// is never "+EV"), and that no prompt sentence denies a tab the registry lists.

import { describe, it, expect, vi, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { publishedCollections } from "@/lib/collections"
import {
  paniniRipVerdict,
  readPaniniPackMarketForConcierge,
  readPaniniPremiumsForConcierge,
  readPaniniDealsForConcierge,
  nameSlugMatches,
} from "@/lib/concierge/panini-boards"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const ROUTE = stripComments(readFileSync(join(__dirname, "..", "app", "api", "support-chat", "route.ts"), "utf8"))

afterEach(() => vi.unstubAllGlobals())

describe("paniniRipVerdict — a mean-only edge is never a pack that pays", () => {
  it("the 10-19 WC 1043 shape (+$19 on the mean, typical $8.50 on $200) is positive_on_mean_only", () => {
    expect(paniniRipVerdict({ evModeled: true, costUsd: 200, netRipEdgeUsd: 19, typicalEvUsd: 8.5, sim: null }))
      .toBe("positive_on_mean_only")
  })
  it("a positive mean with a simulated P(pull ≥ cost) of 13 % is positive_on_mean_only", () => {
    expect(paniniRipVerdict({ evModeled: true, costUsd: 134, netRipEdgeUsd: 2, typicalEvUsd: 22, sim: { pBeatCost: 0.1288 } }))
      .toBe("positive_on_mean_only")
  })
  it("only P(pull ≥ cost) ≥ 50 % reads typical_pack_beats_cost", () => {
    expect(paniniRipVerdict({ evModeled: true, costUsd: 10, netRipEdgeUsd: 1, typicalEvUsd: 5, sim: { pBeatCost: 0.5 } }))
      .toBe("typical_pack_beats_cost")
    expect(paniniRipVerdict({ evModeled: true, costUsd: 10, netRipEdgeUsd: 1, typicalEvUsd: 5, sim: { pBeatCost: 0.49 } }))
      .toBe("positive_on_mean_only")
  })
  it("a simulation outranks the typical pull when they disagree", () => {
    expect(paniniRipVerdict({ evModeled: true, costUsd: 10, netRipEdgeUsd: 3, typicalEvUsd: 12, sim: { pBeatCost: 0.2 } }))
      .toBe("positive_on_mean_only")
  })
  it("an unmodelled pack is not_modeled, never no_edge; a missing price is no_price", () => {
    expect(paniniRipVerdict({ evModeled: false, costUsd: 10, netRipEdgeUsd: null })).toBe("not_modeled")
    expect(paniniRipVerdict({ evModeled: null, costUsd: 10, netRipEdgeUsd: 5 })).toBe("not_modeled")
    expect(paniniRipVerdict({ evModeled: true, costUsd: null, netRipEdgeUsd: null })).toBe("no_price")
  })
  // 2026-11-22 (P0.2): a FLOOR EV under cost proves nothing about the mean — never no_edge.
  it("a negative edge on a floor EV is floor_below_cost, never no_edge; a positive one stays on the mean", () => {
    expect(paniniRipVerdict({ evModeled: true, evFloor: true, costUsd: 9, netRipEdgeUsd: -2, typicalEvUsd: 5, sim: { pBeatCost: 0.06 } }))
      .toBe("floor_below_cost")
    expect(paniniRipVerdict({ evModeled: true, evFloor: true, costUsd: 43, netRipEdgeUsd: 14, typicalEvUsd: 17, sim: { pBeatCost: 0.2 } }))
      .toBe("positive_on_mean_only")
    expect(paniniRipVerdict({ evModeled: true, evFloor: false, costUsd: 9, netRipEdgeUsd: -2, typicalEvUsd: 5 })).toBe("no_edge")
  })
  it("a negative edge is no_edge", () => {
    expect(paniniRipVerdict({ evModeled: true, costUsd: 99, netRipEdgeUsd: -70, typicalEvUsd: 6 })).toBe("no_edge")
  })
})

describe("readPaniniPackMarketForConcierge", () => {
  it("a 503 is an error payload, never an empty board", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })))
    const out = JSON.parse(await readPaniniPackMarketForConcierge("https://x", 20))
    expect(out.status).toBe("error")
    expect(out.rows).toBeUndefined()
    expect(out.count).toBeUndefined()
  })
  it("a payload without products is an error, not zero packs", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "x" }), { status: 200 })))
    const out = JSON.parse(await readPaniniPackMarketForConcierge("https://x", 20))
    expect(out.status).toBe("error")
    expect(out.total_packs).toBeUndefined()
  })
  it("trims to the limit, keeps totals, and withholds EV on unmodelled packs", async () => {
    const products = [
      { id: "1043", name: "WC pack", evModeled: true, costUsd: 200, netRipEdgeUsd: 19, typicalEvUsd: 8.5, actualEvUsd: 218.85, sim: null, stale: false, marketUrl: "https://nft.paniniamerica.net/pack/1043" },
      { id: "9", name: "NBA pack", evModeled: false, costUsd: 5, netRipEdgeUsd: 3, typicalEvUsd: 4, actualEvUsd: 8, sim: null, stale: true },
      { id: "10", name: "other", evModeled: false, costUsd: 5 },
    ]
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ products, history: [{ a: 1 }], coverage: null, coverage_error: false }))))
    const out = JSON.parse(await readPaniniPackMarketForConcierge("https://x", 2))
    expect(out.status).toBe("ok")
    expect(out.total_packs).toBe(3)
    expect(out.modeled_packs).toBe(1)
    expect(out.rows).toHaveLength(2)
    expect(out.history).toBeUndefined()
    expect(out.rows[0].rip_verdict).toBe("positive_on_mean_only")
    expect(out.rows[1].rip_verdict).toBe("not_modeled")
    expect(out.rows[1].mean_ev_usd).toBeNull()
    expect(out.rows[1].net_edge_on_mean_usd).toBeNull()
    expect(out.rows[1].stats_stale).toBe(true)
    expect(out.rows[0].panini_url).toBe("https://nft.paniniamerica.net/pack/1043")
    expect(out.rows[1].panini_url).toBeNull()
    // no bound in the payload → the note names no number (it used to say "24 h" whatever the route's bound was)
    expect(out.coverage_note).not.toMatch(/older than \d+ h/)
    expect(out.stats_refresh_behind).toBe(false)
  })
  it("quotes the route's own stale bound, and says when the runner is behind", async () => {
    const products = [{ id: "1043", name: "WC pack", evModeled: true, costUsd: 200, stale: false }]
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      products, stale_after_hours: 80, refresh_behind: true, newest_updated_at: "2026-12-03T10:00:00.000Z", coverage: null, coverage_error: false,
    }))))
    const out = JSON.parse(await readPaniniPackMarketForConcierge("https://x", 5))
    expect(out.coverage_note).toContain("older than 80 h")
    expect(out.coverage_note).not.toContain("24 h")
    expect(out.stats_refresh_behind).toBe(true)
    expect(out.newest_stats_at).toBe("2026-12-03T10:00:00.000Z")
    expect(out.coverage_note).toContain("stats_refresh_behind is true")
  })
})

describe("readPaniniPremiumsForConcierge", () => {
  function db(result: { data?: unknown[]; error?: { message: string } | null }) {
    const chain: Record<string, unknown> = {}
    for (const k of ["select", "in", "gte", "order"]) chain[k] = () => chain
    chain.limit = async () => ({ data: result.data ?? [], error: result.error ?? null })
    return { from: () => chain }
  }
  it("a failed view read is an error payload, never empty boards", async () => {
    const out = JSON.parse(await readPaniniPremiumsForConcierge(db({ error: { message: "boom" } }), "https://x", 10))
    expect(out.status).toBe("error")
    expect(out.parallels).toBeUndefined()
    expect(out.serials).toBeUndefined()
  })
  it("never forwards an FMV confidence tier (concierge rule 3)", async () => {
    const row = { external_id: "packcard-1", player_name: "P", parallel_confidence: "HIGH", base_confidence: "MEDIUM", premium_mult: 2, sku: "s" }
    const raw = await readPaniniPremiumsForConcierge(db({ data: [row] }), "https://x", 10)
    expect(raw).not.toMatch(/confidence/i)
    expect(raw).not.toMatch(/"HIGH"|"MEDIUM"/)
    expect(JSON.parse(raw).parallels[0].edition_url).toBe("https://x/panini-blockchain/edition/packcard-1")
  })
})

describe("readPaniniDealsForConcierge — either spelling of a renamed player finds his deals (2026-11-07)", () => {
  const deal = (player_name: string, sku: string) => ({ sku, player_name, product_name: "2025 NBA", sport: "Basketball", parallel: "Base", ask_usd: 5, fmv_usd: 10, discount_pct: 50, deal_basis: "fmv_only" })
  const snap = async () => ({ payload: { deals_all: [
    deal("Stephen Curry", "packcard-1_1_1_1__1_5"),
    deal("Stephen Curry | Trae Young", "packcard-2_2_2_2__1_5"),
    deal("Seth Curry", "packcard-3_3_3_3__1_5"),
  ] }, ageMs: 60_000, stale: false, refreshedAt: "2026-11-07T00:00:00Z" })
  const slugs = ["steph-curry", "stephen-curry"]
  it("the catalog name 'Steph Curry' finds the board's raw 'Stephen Curry' rows, never his brother's", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", { player: "Steph Curry", playerSlugs: slugs }, snap))
    expect(out.results.map((r: { player: string }) => r.player).sort()).toEqual(["Stephen Curry", "Stephen Curry | Trae Young"])
  })
  it("without the resolved slugs the typed text alone is the filter (and misses — the defect this pins)", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", { player: "Steph Curry" }, snap))
    expect(out.results ?? []).toHaveLength(0)
  })
  it("whole words only: a slug never matches inside a longer name", () => {
    expect(nameSlugMatches("Seth Curry", slugs)).toBe(false)
    expect(nameSlugMatches("Stephen Curry Jr.", ["stephen-curry"])).toBe(true)
    expect(nameSlugMatches("Stephen Currying", ["stephen-curry"])).toBe(false)
  })
  it("the concierge hands the resolved person's slugs to BOTH Panini deal calls", () => {
    expect(ROUTE.match(/readPaniniDealsForConcierge\(base, \{[^}]*playerSlugs: playerScope\.slugs/g) ?? []).toHaveLength(2)
  })
})

describe("readPaniniDealsForConcierge — the Sniper tab's snapshot, never 'no deals' out of a failed read", () => {
  const deal = (o: Record<string, unknown>) => ({
    sku: "packcard-2420_1_2_3__4_8", player_name: "Caitlin Clark", product_name: "2026 Prizm WNBA", sport: "Womens Basketball",
    parallel: "Silver", ask_usd: 10, fmv_usd: 20, discount_pct: 50, deal_basis: "fmv_only", ...o,
  })
  const snap = (payload: Record<string, unknown>, ageMs = 30 * 60_000) =>
    async () => ({ payload, ageMs, stale: false, refreshedAt: "2026-10-20T01:52:18Z" })

  it("no snapshot is an error, not an empty board", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", {}, async () => null))
    expect(out.status).toBe("error")
    expect(out.results).toBeUndefined()
  })
  it("a snapshot whose deal read failed is an error, even with an empty array", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", {}, snap({ deals_all: [], deals_all_error: true })))
    expect(out.status).toBe("error")
  })
  it("sale-backed deals lead, then the deepest discount; edition + Panini links derive from the sku", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", {}, snap({ deals_all: [
      deal({ sku: "packcard-1_1_1_1__1_5", discount_pct: 80 }),
      deal({ sku: "packcard-2_2_2_2__1_5", discount_pct: 20, deal_basis: "fmv_and_recent_sales" }),
    ] })))
    expect(out.status).toBe("ok")
    expect(out.results.map((r: { discount_pct: number }) => r.discount_pct)).toEqual([20, 80])
    expect(out.results[0].backed_by_recent_sales).toBe(true)
    expect(out.results[0].edition_url).toBe("https://x/panini-blockchain/edition/packcard-2_2_2_2")
    expect(out.results[0].panini_url).toContain("packcard-2_2_2_2")
    expect(out.scope).toBe("every walked Panini product")
  })
  it("filters by player, sport, max price and a fractional or percent minDiscount", async () => {
    const payload = { deals_all: [
      deal({ sku: "packcard-1_1_1_1__1_5", player_name: "Lionel Messi", sport: "Soccer", ask_usd: 500, discount_pct: 30 }),
      deal({ sku: "packcard-2_2_2_2__1_5", discount_pct: 10 }),
      deal({ sku: "packcard-3_3_3_3__1_5", discount_pct: 40 }),
    ] }
    const byPlayer = JSON.parse(await readPaniniDealsForConcierge("https://x", { player: "messi" }, snap(payload)))
    expect(byPlayer.results).toHaveLength(1)
    const bySport = JSON.parse(await readPaniniDealsForConcierge("https://x", { sport: "womens basketball", minDiscount: 0.3 }, snap(payload)))
    expect(bySport.results.map((r: { discount_pct: number }) => r.discount_pct)).toEqual([40])
    const cheap = JSON.parse(await readPaniniDealsForConcierge("https://x", { maxPrice: 100, minDiscount: 30 }, snap(payload)))
    expect(cheap.matched).toBe(1)
  })
  it("a filter that matches nothing says no_matching_deals with the board total, never an empty ok", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", { player: "nobody" }, snap({ deals_all: [deal({})] })))
    expect(out.status).toBe("no_matching_deals")
    expect(out.board_total).toBe(1)
  })
  it("an old snapshot is flagged stale and carries its age", async () => {
    const out = JSON.parse(await readPaniniDealsForConcierge("https://x", {}, snap({ deals_all: [deal({})] }, 5 * 3_600_000)))
    expect(out.snapshot_stale).toBe(true)
    expect(out.snapshot_age_hours).toBe(5)
  })
})

describe("the concierge prompt never denies a tab the registry lists", () => {
  const CLAIMS: Array<[string, RegExp]> = [
    ["collection", /\bno Collection (analy[sz]er|tab)\b/i],
    ["sniper", /\bno Sniper\b/i],
    ["packs", /\bno Packs? tab\b/i],
    ["sets", /\bno Sets? (tab|tracker)\b/i],
    ["analytics", /\bno Analytics tab\b/i],
  ]
  it("no sentence naming a published collection says it lacks a tab it has", () => {
    const sentences = ROUTE.split(/(?<=[.!?])\s+/)
    for (const c of publishedCollections()) {
      const names = [c.label, c.shortLabel].filter(Boolean).map((n) => n!.toLowerCase())
      for (const s of sentences) {
        // A sentence about ONE collection: names it and no other published collection.
        const lower = s.toLowerCase()
        if (!names.some((n) => lower.includes(n))) continue
        for (const [page, re] of CLAIMS) {
          if ((c.pages as readonly string[]).includes(page)) expect(s, `${c.id} has a ${page} tab`).not.toMatch(re)
        }
      }
    }
  })
  it("planted: the pre-fix sentence is caught", () => {
    const planted = "Panini is a published collection with these tabs: x (no Collection analyzer, no Sniper), plus its board."
    expect(planted).toMatch(CLAIMS[0][1])
    expect(planted).toMatch(CLAIMS[1][1])
    expect(publishedCollections().find((c) => c.id === "panini-blockchain")?.pages).toEqual(expect.arrayContaining(["collection", "sniper"]))
  })
  it("both new boards are in the tool's enum and dispatched", () => {
    expect(ROUTE).toMatch(/"panini_pack_market", "panini_premiums"/)
    expect(ROUTE).toContain('toolInput.board === "panini_pack_market"')
    expect(ROUTE).toContain('toolInput.board === "panini_premiums"')
  })
  it("Panini-scoped search_live_deals / search_catalog_deals read the Panini snapshot before any Flow source", () => {
    for (const tool of ["search_live_deals", "search_catalog_deals"]) {
      const i = ROUTE.indexOf(`if (toolName === "${tool}")`)
      expect(i, tool).toBeGreaterThan(0)
      const head = ROUTE.slice(i, i + 900)
      expect(head, tool).toContain('effectiveCollectionId === "panini-blockchain"')
      expect(head, tool).toContain("readPaniniDealsForConcierge(")
      const flow = Math.min(...["/api/sniper-feed", '.from("cached_listings")', "isPinnacle("].map((k) => { const j = ROUTE.indexOf(k, i); return j < 0 ? Infinity : j }))
      expect(ROUTE.indexOf("readPaniniDealsForConcierge(", i), tool).toBeLessThan(flow)
    }
  })
  it("a Panini-scoped compare_pack_value answers from Panini's pack plane, not the empty Flow table", () => {
    const i = ROUTE.indexOf('if (toolName === "compare_pack_value")')
    const j = ROUTE.indexOf('.from("pack_table_rows")', i)
    expect(i).toBeGreaterThan(0)
    const head = ROUTE.slice(i, j)
    // Re-pinned 2026-10-27: the route resolves one effectiveCollectionId (the tool's collectionId, normalised, else the page's) — the pin is that a Panini scope reaches the Panini plane first.
    expect(head).toContain('effectiveCollectionId === "panini-blockchain"')
    expect(head).toContain("readPaniniPackMarketForConcierge(")
  })
})

describe("readPaniniCollectionForConcierge — a Panini username, never a Top Shot account", () => {
  const ok = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
  it("a 503 is an error, never 'holds nothing'", async () => {
    vi.stubGlobal("fetch", ok({ error: "x" }, 503))
    const out = JSON.parse(await (await import("@/lib/concierge/panini-boards")).readPaniniCollectionForConcierge("https://x", "joe"))
    expect(out.status).toBe("error")
    expect(out.seen_on_marketplace).toBeUndefined()
  })
  it("a 400 is a username problem, not an empty collection", async () => {
    vi.stubGlobal("fetch", ok({ error: "bad" }, 400))
    const out = JSON.parse(await (await import("@/lib/concierge/panini-boards")).readPaniniCollectionForConcierge("https://x", "!!"))
    expect(out.status).toBe("bad_username")
  })
  it("a username RPC has never seen is not_seen — never a measured zero holding", async () => {
    vi.stubGlobal("fetch", ok({ username: "ghost", cardsSeen: 0, listedNow: 0, editions: 0, specialSerials: 0, fmvSeenUsd: null, fmvPricedCards: 0, lastSeenAt: null, cards: [], profile: { walk: null, cards: [] } }))
    const out = JSON.parse(await (await import("@/lib/concierge/panini-boards")).readPaniniCollectionForConcierge("https://x", "ghost"))
    expect(out.status).toBe("not_seen")
    expect(out.profile_walk).toBeNull()
    expect(out.note).toMatch(/NOT that they hold nothing/)
  })
  it("a walked profile leads with the profile holdings; top cards by FMV with edition links", async () => {
    const card = (fmv: number, key: string) => ({ playerName: "Messi", setName: "Prizm", serial: 1, mintCap: 5, fmvUsd: fmv, isListed: false, flags: [], editionKey: key, catalogued: true })
    vi.stubGlobal("fetch", ok({
      username: "joe", cardsSeen: 2, listedNow: 0, editions: 2, specialSerials: 0, fmvSeenUsd: 30, fmvPricedCards: 2, lastSeenAt: "2026-10-19T00:00:00Z", cards: [card(10, "a")],
      profile: { walk: { lastWalkAt: "2026-10-18T00:00:00Z", profileState: "public" }, cardsHeld: 3, editions: 3, listedNow: 0, specialSerials: 0, fmvHeldUsd: 60, fmvPricedCards: 3, cards: [card(5, "b"), card(50, "c")] },
    }))
    const out = JSON.parse(await (await import("@/lib/concierge/panini-boards")).readPaniniCollectionForConcierge("https://x", "joe"))
    expect(out.status).toBe("ok")
    expect(out.profile_walk.cards_held).toBe(3)
    expect(out.profile_walk.top_cards.map((c: { fmv_usd: number }) => c.fmv_usd)).toEqual([50, 5])
    expect(out.profile_walk.top_cards[0].edition_url).toBe("https://x/panini-blockchain/edition/c")
    expect(out.collection_tab_url).toBe("https://x/panini-blockchain/collection?username=joe")
  })
  it("carries the recorded value days (2026-10-26), newest first; a failed history read is null, never []", async () => {
    const base = {
      username: "joe", cardsSeen: 0, listedNow: 0, editions: 0, specialSerials: 0, fmvSeenUsd: null, fmvPricedCards: 0, lastSeenAt: null, cards: [],
      profile: { walk: { lastWalkAt: "2026-10-26T12:00:00Z", profileState: "public" }, cardsHeld: 3, editions: 3, listedNow: 0, specialSerials: 0, fmvHeldUsd: 60, fmvPricedCards: 3, cards: [] },
    }
    vi.stubGlobal("fetch", ok({ ...base, valueHistory: [{ day: "2026-10-27", cards: 3, pricedCards: 2, fmvUsd: 61, walkComplete: false }] }))
    let out = JSON.parse(await (await import("@/lib/concierge/panini-boards")).readPaniniCollectionForConcierge("https://x", "joe"))
    expect(out.profile_walk.value_by_day).toEqual([{ day: "2026-10-27", fmv_of_priced_cards_usd: 61, priced_cards: 2, cards: 3, walk_complete: false }])
    expect(out.profile_walk.value_by_day_note).toMatch(/nothing earlier/)
    vi.stubGlobal("fetch", ok({ ...base, valueHistory: null }))
    out = JSON.parse(await (await import("@/lib/concierge/panini-boards")).readPaniniCollectionForConcierge("https://x", "joe"))
    expect(out.profile_walk.value_by_day).toBeNull()
  })
  it("check_wallet on Panini routes a username to the Panini read BEFORE any Top Shot username resolution", () => {
    const i = ROUTE.indexOf('if (toolName === "check_wallet")')
    const panini = ROUTE.indexOf("readPaniniCollectionForConcierge(", i)
    const topshot = ROUTE.indexOf('rpc("resolve_topshot_username"', i)
    expect(panini).toBeGreaterThan(i)
    expect(topshot).toBeGreaterThan(i)
    expect(panini).toBeLessThan(topshot)
  })
})

describe("paniniFloorReader — search_across_collections' Panini arm (2026-10-19)", () => {
  // Panini was filtered out of the cross-collection search entirely. The reader reads the
  // board's own rule (listed, price > 0, re-read in 7 d) straight from panini_card_serials.
  function db(tables: Record<string, Array<{ data?: unknown[]; error?: { message: string } | null }>>) {
    const calls: Record<string, number> = {}
    return {
      from(t: string) {
        const i = calls[t] = (calls[t] ?? -1) + 1
        const res = (tables[t] ?? [])[i] ?? (tables[t] ?? [])[0] ?? { data: [] }
        const b: Record<string, unknown> = {}
        for (const m of ["select", "in", "eq", "gt", "gte", "order", "limit"]) b[m] = () => b
        b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: res.data ?? [], error: res.error ?? null }).then(ok)
        return b
      },
    }
  }
  it("keeps the cheapest confirmed ask per edition, keyed by edition id, with the Panini link", async () => {
    const { paniniFloorReader } = await import("@/lib/concierge/search-edition-floors")
    const r = await paniniFloorReader(db({
      editions: [{ data: [{ id: "e1", external_id: "packcard-1_1_1_1" }, { id: "e2", external_id: "packcard-2_2_2_2" }] }],
      panini_card_serials: [{ data: [
        { edition_external_id: "packcard-1_1_1_1", price_usd: 4 },
        { edition_external_id: "packcard-1_1_1_1", price_usd: 9 },
      ] }],
    }), ["e1", "e2"])
    expect(r.ok).toBe(true)
    expect(r.floors.get("e1")?.ask).toBe(4)
    expect(r.floors.get("e1")?.buyUrl).toContain("packcard-1_1_1_1")
    expect(r.floors.has("e2")).toBe(false) // no confirmed ask: absent, never $0
  })
  it("a failed serial read, a failed edition read, or a capped chunk is ok:false — never 'none listed'", async () => {
    const { paniniFloorReader } = await import("@/lib/concierge/search-edition-floors")
    const eds = [{ data: [{ id: "e1", external_id: "packcard-1_1_1_1" }] }]
    expect((await paniniFloorReader(db({ editions: eds, panini_card_serials: [{ error: { message: "boom" } }] }), ["e1"])).ok).toBe(false)
    expect((await paniniFloorReader(db({ editions: [{ error: { message: "boom" } }] }), ["e1"])).ok).toBe(false)
    const capped = Array.from({ length: 1000 }, () => ({ edition_external_id: "packcard-1_1_1_1", price_usd: 1 }))
    expect((await paniniFloorReader(db({ editions: eds, panini_card_serials: [{ data: capped }] }), ["e1"])).ok).toBe(false)
  })
  it("search_across_collections includes Panini and reads it through paniniFloorReader", () => {
    const i = ROUTE.indexOf('if (toolName === "search_across_collections")')
    const body = ROUTE.slice(i, i + 2500)
    expect(body).toContain('c.id === "panini-blockchain"')
    expect(body).toContain("paniniFloorReader")
  })
})
