// 2026-10-26 (Candy ↔ Top Shot parity) — lib/concierge/candy-boards.ts.
// Each of these tools used to answer a Candy question from a Top Shot / Flow table:
// special-serial owners with Top Shot rows (substitution), pack value as "no buyable packs"
// (pack_table_rows holds no Candy row), set completion by resolving a base58 wallet as a Top
// Shot username. The pins hold the honest shapes: failed ≠ empty, verbatim keys, no confidence.

import { describe, it, expect } from "vitest"
import {
  resolveCandyWallet,
  readCandySetCompletionForConcierge,
  readCandyPackMarketForConcierge,
  readCandySpecialSerialsForConcierge,
  readCandyDealsForConcierge,
} from "@/lib/concierge/candy-boards"

const SOL = "2srdg8i14ZCnmMVUZ4wVUJGkuiwSLnNTGaL1REFGtiZ3"
const BASE = "https://t"

function jsonFetch(body: unknown, status = 200) {
  const calls: string[] = []
  const f = (async (url: string) => {
    calls.push(String(url))
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  }) as unknown as typeof fetch
  return { f, calls }
}

describe("resolveCandyWallet", () => {
  it("passes a base58 key through VERBATIM (case kept, no 0x)", async () => {
    const r = await resolveCandyWallet(`  ${SOL} `)
    expect(r).toEqual({ kind: "wallet", wallet: SOL, typed: SOL, via: "address" })
  })
  it("a Top Shot username / 0x wallet is not a Candy collector", async () => {
    expect((await resolveCandyWallet("somecollector")).kind).toBe("not_candy")
    expect((await resolveCandyWallet("0xbd94cade097e50ac")).kind).toBe("not_candy")
  })
  it("a FAILED SNS lookup is reported as failed, never as 'no such name'", async () => {
    const f = (async () => { throw new Error("down") }) as unknown as typeof fetch
    const r = await resolveCandyWallet("alice.sol", f)
    expect(r.kind).toBe("error")
    expect(JSON.parse((r as { payload: string }).payload).status).toBe("name_lookup_failed")
  })
})

describe("readCandySetCompletionForConcierge", () => {
  it("reads /api/candy-set-progress with the wallet verbatim and drops FMV confidence", async () => {
    const { f, calls } = jsonFetch({
      asksAsOf: "2026-10-26T20:00:00Z",
      sets: [{
        setName: "2026 MLB Base Series ICONs", totalEditions: 100, ownedCount: 40, missingCount: 60, listedCount: 58,
        completionPct: 40, totalMissingCost: 300.5, costConfidence: "mixed", lowestSingleAsk: 2.1,
        bottleneckPrice: null, ownedPrintings: 41, totalPrintings: 125,
        missing: [{ playerName: "Paul Skenes", tier: "COMMON", lowestAsk: 9.5, fmv: 9, fmvConfidence: "HIGH", serialNumber: null, topshotUrl: "/candy-mlb/edition/paul-skenes" }],
      }],
    })
    const out = await readCandySetCompletionForConcierge(BASE, SOL, f)
    expect(calls[0]).toBe(`${BASE}/api/candy-set-progress?wallet=${SOL}`)
    const r = JSON.parse(out)
    expect(r).toMatchObject({ status: "ok", wallet: SOL, collection: "candy-mlb" })
    expect(r.sets[0]).toMatchObject({ slots_owned: 40, slots_missing: 60, cost_to_finish_usd: 300.5, every_missing_slot_priced: false })
    expect(out).not.toContain("HIGH")
    expect(out).not.toMatch(/confidence/i)
  })
  it("carries the wallet's holder rank per set, and forbids stating one when the rank read failed (12-11)", async () => {
    const set = (over: Record<string, unknown>) => ({ setName: "S", totalEditions: 100, ownedCount: 98, missingCount: 2, completionPct: 98, missing: [], ...over })
    const ok = JSON.parse(await readCandySetCompletionForConcierge(BASE, SOL, jsonFetch({
      sets: [set({ holderRank: { rank: 4, holders: 542, countedAt: "2026-12-11T11:23:00Z" } }), set({ setName: "T", holderRank: null })],
      ranksError: false,
    }).f))
    expect(ok.sets[0]).toMatchObject({ rank_among_holders: 4, holders: 542, rank_counted_at: "2026-12-11T11:23:00Z" })
    expect(ok.sets[1]).toMatchObject({ rank_among_holders: null, holders: null })
    expect(ok.rank_note).toMatch(/not ranked/)
    const bad = JSON.parse(await readCandySetCompletionForConcierge(BASE, SOL, jsonFetch({ sets: [set({ holderRank: null })], ranksError: true }).f))
    expect(bad.status).toBe("ok")
    expect(bad.rank_note).toMatch(/do not state any rank/)
  })
  it("a failed read is an error, never 'no set progress'", async () => {
    const { f } = jsonFetch({ error: "x" }, 503)
    expect(JSON.parse(await readCandySetCompletionForConcierge(BASE, SOL, f)).status).toBe("error")
  })
})

describe("readCandyPackMarketForConcierge", () => {
  const body = (typical: number, mean: number) => ({
    product: { name: "2026 MLB Base Series ICONs", retailUsd: 10, declaredSupply: 2500 },
    supply: { indexed: 2501, treasuryHeld: 1600, collectorHeld: 400, collectorWallets: 120, burnt: 500 },
    market: { confirmedFloorUsd: 12, confirmedAsks: 9, confirmedWithinHours: 12, sales7d: 0 },
    ev: { iconSlots: 3, rainbowChance: 0.1, packCostUsd: 10, typicalPullUsd: typical, actualEvUsd: mean, note: null },
    asks_error: false,
  })
  it("a mean edge carried by the chase is positive_on_mean_only, never a pack that usually pays", async () => {
    const r = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch(body(5, 15)).f))
    expect(r.status).toBe("ok")
    expect(r.rip_verdict).toBe("positive_on_mean_only")
    expect(r.market.confirmed_floor_ask_usd).toBe(12)
  })
  it("names where the cheapest ask is, and never calls Candy's wallet unsold: opened packs go back there", async () => {
    const asks = [{ priceUsd: 12, confirmed: true, venue: "OpenSea", url: "https://opensea.io/item/solana/x" }, { priceUsd: 9, confirmed: false, venue: "Magic Eden", url: "https://m" }]
    const raw = await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), asks }).f)
    const r = JSON.parse(raw)
    expect(r.market).toMatchObject({ cheapest_ask_marketplace: "OpenSea", cheapest_ask_url: "https://opensea.io/item/solana/x" })
    expect(JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch(body(5, 15)).f)).market.cheapest_ask_marketplace).toBeNull()
    expect(r.supply.in_candys_wallet_opened_and_unsold_together).toBe(1600)
    expect(raw).not.toContain("unsold_in_candy")
    expect(r.supply.note).toContain("Never say how many packs are unsold")
  })
  it("which DC packs are listed below what they hold is answered over all of them, not the first 25", async () => {
    const row = (i: number, ask: number | null, typicalUsd: number) => ({ setSlug: `s${i}`, name: `P${i}`, comics: 1, typicalUsd, averageUsd: null, asks: ask === null ? 0 : 1, lowestAskUsd: ask, lowestAskUrl: ask === null ? null : "u" })
    const rows = [...Array.from({ length: 30 }, (_, i) => row(i, 20 + i, 5)), row(30, 60, 74.71), row(31, null, 90)]
    const dc = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), dc_packs: { waiting: 0, rows } }).f)).dc_comic_packs
    expect(dc.packs).toHaveLength(25)
    expect(dc.packs_listed_now).toBe(31)
    expect(dc.listed_at_or_below_their_typical_figure).toEqual([{ pack: "P30", lowest_confirmed_ask_usd: 60, typical_pack_usd: 74.71, lowest_ask_url: "u" }])
  })
  it("typical pull at or above the floor is the only 'usually pays' verdict", async () => {
    expect(JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch(body(13, 15)).f)).rip_verdict).toBe("typical_pack_beats_cost")
  })
  it("a failed read is an error, never 'no packs'", async () => {
    expect(JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({}, 500).f)).status).toBe("error")
  })

  // 2026-12-06, live probe: "have any other sealed Candy packs sold this week?" → "Candy has one pack
  // product … I can't find any", while 8 other-product pack sales were recorded that week.
  describe("other sealed packs", () => {
    const prod = { name: "Batman (1940-2011) #181", brandSlug: "dc", salesAll: 12, sales30d: 3, median30dUsd: 19.54, lastSaleAt: "2026-12-05T02:25:37Z", lastSaleUsd: 19.54 }
    it("carries each other product's recorded sales", async () => {
      const r = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), other_products: [prod], other_products_error: false, other_products_pending: 0 }).f))
      expect(r.other_sealed_packs.products).toEqual([{ pack: "Batman (1940-2011) #181", brand: "dc", last_sale_usd: 19.54, last_sale_at: "2026-12-05T02:25:37Z", sales_30d: 3, median_30d_usd: 19.54, sales_recorded: 12, confirmed_asks: null, lowest_confirmed_ask_usd: null, lowest_ask_url: null, asks_checked_at: null }])
      expect(r.other_sealed_packs.asks_read_failed).toBe(false)
      expect(r.other_sealed_packs.sales_not_yet_matched_to_a_product).toBe(0)
      expect(r.other_sealed_packs.note).toMatch(/never say Candy has only one pack product/)
    })
    it("carries a product's confirmed asks; unchecked stays null and the note forbids reading it as none", async () => {
      const r = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), other_products: [{ ...prod, asks: 2, lowestAskUsd: 58.1, asksCheckedAt: "2026-12-07T01:00:00Z" }, { ...prod, name: "Zero", asks: 0, lowestAskUsd: null, asksCheckedAt: "2026-12-07T01:00:00Z" }], other_products_error: false, other_products_asks_error: false, other_products_pending: 0 }).f))
      expect(r.other_sealed_packs.products[0]).toMatchObject({ confirmed_asks: 2, lowest_confirmed_ask_usd: 58.1, asks_checked_at: "2026-12-07T01:00:00Z" })
      expect(r.other_sealed_packs.products[1]).toMatchObject({ confirmed_asks: 0, lowest_confirmed_ask_usd: null })
      expect(r.other_sealed_packs.note).toMatch(/never say it has no asks/)
      const failed = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), other_products: [prod], other_products_error: false, other_products_asks_error: true, other_products_pending: 0 }).f))
      expect(failed.other_sealed_packs.asks_read_failed).toBe(true)
    })
    it("an empty list with unmatched sales reports the count — not an absence", async () => {
      const r = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), other_products: [], other_products_error: false, other_products_pending: 488 }).f))
      expect(r.other_sealed_packs.products).toEqual([])
      expect(r.other_sealed_packs.sales_not_yet_matched_to_a_product).toBe(488)
    })
    it("modelled packs of other sets: value when ok, what it waits for when not, read_failed when the read failed", async () => {
      const p = { setSlug: "s", name: "All-Star", address: "x", packs: 2414, priceUsd: 40, slots: 10, sourceUrl: "u", asks: 12, lowestAskUsd: 50, asksFailed: false }
      const quantiles = Array.from({ length: 101 }, (_, i) => i)
      const r = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), pack_pulls: [{ ...p, pull: { status: "ok", averageUsd: 23.41, typicalUsd: 14.87, groups: [], unpricedCopies: 0, unpricedCards: 0, quantiles } }, { ...p, name: "Postseason", pull: { status: "waiting", priced: 0, needed: 90, groups: [] } }, { ...p, name: "Broken", pull: { status: "mismatch", regular: 1, expected: 2 } }] }).f))
      expect(r.modelled_other_packs.map((x: { pack: string }) => x.pack)).toEqual(["All-Star", "Postseason"])
      expect(r.modelled_other_packs[0]).toMatchObject({ typical_pack_usd: 14.87, average_pack_usd: 23.41, percent_of_packs_worth_the_ask: 50 })
      expect(r.dc_comic_packs).toEqual({ read_failed: true })
      const dc = JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), dc_packs: { waiting: 3, rows: [{ setSlug: "batman-1", name: "Batman #1", comics: 1, typicalUsd: 4, averageUsd: null, asks: 1, lowestAskUsd: 9 }] } }).f)).dc_comic_packs
      expect(dc).toMatchObject({ packs_with_a_figure: 1, packs_without_enough_prices: 3, packs: [{ pack: "Batman #1", comics_per_pack: 1, typical_pack_usd: 4, average_pack_usd: null, lowest_confirmed_ask_usd: 9 }] })
      expect(r.modelled_other_packs[1]).toMatchObject({ status: "waiting", average_pack_usd: null, regular_cards_priced: "0 of 90" })
      expect(JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch(body(5, 15)).f)).modelled_other_packs).toEqual({ read_failed: true })
    })
    it("a failed or missing read is read_failed, never an empty list", async () => {
      expect(JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch({ ...body(5, 15), other_products: null, other_products_error: true }).f)).other_sealed_packs).toEqual({ read_failed: true })
      expect(JSON.parse(await readCandyPackMarketForConcierge(BASE, jsonFetch(body(5, 15)).f)).other_sealed_packs).toEqual({ read_failed: true })
    })
  })
})

describe("readCandySpecialSerialsForConcierge", () => {
  function db(rows: unknown[] | null, error: unknown = null) {
    const seen: { eq: Array<[string, unknown]> } = { eq: [] }
    const q: Record<string, unknown> = {}
    for (const m of ["select", "ilike", "order"]) q[m] = () => q
    q.eq = (c: string, v: unknown) => { seen.eq.push([c, v]); return q }
    q.range = async () => ({ data: rows, error })
    return { client: { from: (t: string) => { expect(t).toBe("candy_special_serials_board"); return q } }, seen }
  }
  const ROWS = [
    { external_id: "a", player_name: "A", kind: "first_mint", serial_number: 1, owner: SOL, is_treasury: false, fmv_usd: 50 },
    { external_id: "a", player_name: "A", kind: "last_mint", serial_number: 250, owner: "Treasury1111111111111111111111111111111111", is_treasury: true, fmv_usd: 50 },
    { external_id: "b", player_name: "B", kind: "jersey_match", serial_number: 17, owner: SOL, is_treasury: false, fmv_usd: 10 },
  ]
  it("maps Top Shot's tags to Candy's kinds ('perfect' = last_mint)", async () => {
    const r = JSON.parse(await readCandySpecialSerialsForConcierge(db(ROWS).client, BASE, { tag: "perfect" }))
    expect(r.rows.map((x: { kind: string }) => x.kind)).toEqual(["last_mint"])
    expect(r.rows[0]).toMatchObject({ holder: null, still_with_candy: true })
  })
  it("filters a holder VERBATIM", async () => {
    const d = db(ROWS)
    await readCandySpecialSerialsForConcierge(d.client, BASE, { holder: SOL })
    expect(d.seen.eq).toContainEqual(["owner", SOL])
  })
  it("a failed read is an error, never 'none'", async () => {
    expect(JSON.parse(await readCandySpecialSerialsForConcierge(db(null, { message: "x" }).client, BASE, {})).status).toBe("error")
  })
})

describe("readCandyDealsForConcierge", () => {
  function db(rows: unknown[] | null, error: unknown = null) {
    const q: Record<string, unknown> = {}
    for (const m of ["select", "gte", "gt", "ilike", "lte", "eq", "order"]) q[m] = () => q
    q.range = async () => ({ data: rows, error })
    return { from: (t: string) => { expect(t).toBe("candy_market_board"); return q }, rpc: async () => ({ data: null, error: null }) }
  }
  const row = (ask: number, fmv: number, ext = "a") => ({ external_id: ext, player_name: "P", edition_name: "E", tier: "COMMON", circulation_count: 250, serial_number: 7, ask_usd: ask, fmv_usd: fmv, discount_pct: ((fmv - ask) / fmv) * 100, venue_url: null })

  it("an ask under FMV is a deal", async () => {
    const r = JSON.parse(await readCandyDealsForConcierge(db([row(8, 10), row(12, 10)]), BASE, {}))
    expect(r).toMatchObject({ status: "ok", kind: "below_fmv" })
    expect(r.deals).toHaveLength(1)
    expect(r.deals[0].ask_vs_fmv_pct).toBe(-20)
  })
  it("no ask under FMV → closest_to_fmv, and NOTHING is called a deal", async () => {
    const r = JSON.parse(await readCandyDealsForConcierge(db([row(15, 10, "b"), row(11, 10, "a")]), BASE, {}))
    expect(r.kind).toBe("closest_to_fmv")
    expect(r.deals).toEqual([])
    expect(r.closest_to_fmv[0].ask_vs_fmv_pct).toBe(10)
  })
  it("a name search covers items with no player: a Batman comic is found by its own name", async () => {
    const seen: string[] = []
    const q: Record<string, unknown> = {}
    for (const m of ["select", "gte", "gt", "lte", "eq", "order"]) q[m] = () => q
    q.or = (f: string) => { seen.push(f); return q }
    q.range = async () => ({ data: [{ ...row(15, 10), player_name: null, edition_name: "Batman 1" }], error: null })
    const r = JSON.parse(await readCandyDealsForConcierge({ from: () => q, rpc: async () => ({ data: null, error: null }) }, BASE, { player: "Batman" }))
    expect(seen).toEqual(['player_name.ilike."*Batman*",edition_name.ilike."*Batman*"'])
    expect(r.closest_to_fmv[0].printing).toBe("Batman 1")
  })
  it("a failed read is an error, never 'no deals'", async () => {
    expect(JSON.parse(await readCandyDealsForConcierge(db(null, { message: "x" }), BASE, {})).status).toBe("error")
  })
})

// 2026-12-06: how_to_read said "Candy sells ONE pack product" beside a list of 60+ other products.
describe("readCandyPackMarketForConcierge — how_to_read does not contradict other_sealed_packs", () => {
  it("never tells the model Candy sells one pack product", async () => {
    const src = (await import("node:fs")).readFileSync("lib/concierge/candy-boards.ts", "utf8")
    expect(src).not.toMatch(/sells ONE pack product/i)
    expect(src).toMatch(/2026 Base Series pack ONLY/)
  })
})
