import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * GET /api/candy-pack-market — Candy MLB Packs tab backend.
 *
 * Stated as the ABSENCE of false claims: an unconfirmed ask must never be the
 * headline floor (the 2026-09-25 floor was a July listing whose token had sold),
 * a failed secondary read must not read as "none", a failed market rollup must
 * not render a zeroed board, and a Flow wallet must not be answered "0 packs".
 */

type Res = { data: unknown; error: unknown; count?: number | null }
const state: Record<string, Res> = {}
const ownedFilters: Array<[string, unknown]> = []

vi.mock("@/lib/supabase", () => {
  function builder(table: string) {
    let usedIn = false
    let bySeller = false
    let byOwner = false
    const b: any = {
      select: () => b,
      eq: (c: string, v: unknown) => {
        if (table === "candy_packs") {
          ownedFilters.push([c, v])
          if (c === "owner") byOwner = true
        }
        if (table === "candy_base_pack_asks" && c === "seller") bySeller = true
        return b
      },
      in: () => ((usedIn = true), b),
      is: () => b,
      not: () => b,
      order: () => b,
      limit: () => b,
      then: (resolve: any) => {
        const key =
          table === "candy_packs" && byOwner ? "candy_packs:owned"
          : table === "candy_packs" && usedIn ? "candy_packs:holders"
          : table === "candy_base_pack_asks" && bySeller ? "candy_base_pack_asks:listed"
          : table
        return resolve(state[key] ?? { data: [], error: null })
      },
    }
    return b
  }
  return { supabaseAdmin: { from: (t: string) => builder(t) } }
})

// 2026-12-24: the modelled packs have their own read (and test, candy-pack-pull.test.tsx).
const pulls = vi.hoisted(() => ({ res: { ok: true, packs: [] } as { ok: boolean; packs: unknown[] | null } }))
vi.mock("@/lib/candy/pack-pull-server", () => ({ readCandyPackPulls: async () => pulls.res }))
const issues = vi.hoisted(() => ({ res: [] as unknown[] | null }))
vi.mock("@/lib/candy/issue-packs-server", () => ({ readIssuePacks: async () => issues.res }))

import { GET, CANDY_PACK_ASK_CONFIRMED_HOURS } from "@/app/api/candy-pack-market/route"

const req = (qs = "") => ({ nextUrl: new URL("https://t/api/candy-pack-market" + qs) }) as any
const FRESH = new Date(Date.now() - 60 * 60 * 1000).toISOString()
const STALE = new Date(Date.now() - (CANDY_PACK_ASK_CONFIRMED_HOURS + 48) * 3_600_000).toISOString()
const WALLET = "7xPaEpQwzGmdTxj4kF3yUq2n8HcVbRsLtNaWoPe9ZkD1"
const TREASURY = "BhA2Bfd8t2F2jDiUNdioGRJQt7MiaWo3Ro5H2Yt7APe2"
const ESCROW = "1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix"

const MARKET = {
  pack_assets_indexed: 2501, declared_supply: 2500, duplicate_serials: 1, treasury_held: 2336,
  collector_held: 165, collector_wallets: 63, burnt_assets: 0, inventory_refreshed_at: FRESH,
  active_asks: 23, floor_ask_usd: 30.02, floor_ask_sol: 0.25, sales_all: 465, sales_24h: 0, sales_7d: 0,
  volume_7d_usd: null, avg_7d_usd: null, median_7d_usd: null, last_sale_at: "2026-09-14T19:52:44Z",
  last_sale_usd: 51.78, retail_usd: 10, typical_pull_ev_usd: 11.6, actual_ev_usd: 44.83,
}

beforeEach(() => {
  for (const k of Object.keys(state)) delete state[k]
  ownedFilters.length = 0
  state.candy_pack_market = { data: [MARKET], error: null }
  state.candy_pack_ev_model = { data: [{ icon_slots: 10, rainbow_chance: 0.15, pack_cost_usd: 10, typical_pull_ev_usd: 11.6, actual_ev_usd: 44.83 }], error: null }
  state.candy_base_pack_asks = {
    data: [
      { token_mint: "a", price_usd: 30.02, price_sol: 0.25, last_seen_at: STALE, expiry: null },
      { token_mint: "b", price_usd: 36.44, price_sol: 0.3, last_seen_at: FRESH, expiry: null },
      { token_mint: "c", price_usd: 40, price_sol: 0.33, last_seen_at: FRESH, expiry: null },
    ],
    error: null,
  }
  state.candy_base_pack_sales = { data: [{ serial_number: 606, price_usd: 51.78, sold_at: "2026-09-14T19:52:44Z" }], error: null }
  state.candy_packs = { data: [{ image_url: "https://arweave.net/x" }], error: null }
  state.candy_treasury_wallet = { data: [{ wallet_address: TREASURY }], error: null }
})

async function body(qs = "") {
  const res = await GET(req(qs))
  return { status: res.status, json: await res.json() }
}

describe("GET /api/candy-pack-market", () => {
  it("the headline floor is the CONFIRMED floor — a stale cheaper ask never leads", async () => {
    const { json } = await body()
    expect(json.market.confirmedFloorUsd).toBe(36.44)
    expect(json.market.confirmedFloorUsd).not.toBe(MARKET.floor_ask_usd)
    expect(json.market.confirmedAsks).toBe(2)
    expect(json.market.unconfirmedAsks).toBe(1)
    // …and the unconfirmed ask is listed LAST, labelled.
    expect(json.asks.at(-1)).toMatchObject({ priceUsd: 30.02, confirmed: false })
    expect(json.asks[0]).toMatchObject({ priceUsd: 36.44, confirmed: true })
  })

  // 2026-09-25: Magic Eden kept returning launch-week asks on packs that are back
  // in Candy's treasury — one "confirmed" at $36.27 headlined the tile while the
  // real (escrowed) floor was $76.17.
  it("an ask on a pack the TREASURY holds is a ghost: never the floor, never counted", async () => {
    state["candy_packs:holders"] = {
      data: [
        { token_mint: "b", owner: TREASURY, is_burnt: false, serial_number: 5 },
        { token_mint: "c", owner: ESCROW, is_burnt: false, serial_number: 6 },
      ],
      error: null,
    }
    const { json } = await body()
    expect(json.market.confirmedFloorUsd).toBe(40)
    expect(json.market.confirmedAsks).toBe(1)
    expect(json.market.staleAsks).toBe(1)
    expect(json.asks.map((a: any) => a.priceUsd)).not.toContain(36.44)
  })

  it("an ask on a BURNT pack is excluded too", async () => {
    state["candy_packs:holders"] = { data: [{ token_mint: "b", owner: ESCROW, is_burnt: true, serial_number: 5 }], error: null }
    const { json } = await body()
    expect(json.market.confirmedFloorUsd).toBe(40)
    expect(json.market.staleAsks).toBe(1)
  })

  it("if the holder check cannot run, the asks panel says it failed — never unverified asks", async () => {
    state["candy_packs:holders"] = { data: null, error: { message: "boom" } }
    const { json } = await body()
    expect(json.asks).toBeNull()
    expect(json.asks_error).toBe(true)
    expect(json.market.confirmedFloorUsd).toBeNull()
    expect(json.market.confirmedAsks).toBeNull()
  })

  // 2026-11-14 (packs review): a partial failure must not be shared at the CDN for minutes.
  it("a failed pull-value read is null and no-store, never an empty list", async () => {
    pulls.res = { ok: false, packs: null }
    const res = await GET(req(""))
    pulls.res = { ok: true, packs: [] }
    expect((await res.json()).pack_pulls).toBeNull()
    expect(res.headers.get("Cache-Control")).toMatch(/no-store/)
  })
  it("DC packs: a list with the ask joined by address; one failed half makes the whole list unknown, never short", async () => {
    issues.res = [{ setSlug: "batman-1", name: "Batman #1", address: "NOASK", packs: 10, comics: [{ key: "k", tier: "COMMON", supply: 10, price: 4 }], left: null }]
    const ok = await (await GET(req(""))).json()
    expect(ok.dc_packs).toEqual({ waiting: 0, rows: [{ setSlug: "batman-1", name: "Batman #1", comics: 1, typicalUsd: 4, averageUsd: 4, asks: null, lowestAskUsd: null, lowestAskUrl: null }] })
    issues.res = null
    const bad = await GET(req(""))
    expect((await bad.json()).dc_packs).toBeNull()
    expect(bad.headers.get("Cache-Control")).toBe("private, no-store")
    issues.res = []
  })
  it("a failed panel is served no-store; a healthy anonymous answer stays CDN-cacheable", async () => {
    const healthy = await GET(req(""))
    expect(healthy.headers.get("Cache-Control")).toMatch(/s-maxage/)
    state["candy_packs:holders"] = { data: null, error: { message: "boom" } }
    const failed = await GET(req(""))
    expect((await failed.json()).asks_error).toBe(true)
    expect(failed.headers.get("Cache-Control")).toBe("private, no-store")
  })

  it("an unknown treasury wallet fails the holder check closed", async () => {
    state.candy_treasury_wallet = { data: [], error: null }
    const { json } = await body()
    expect(json.asks_error).toBe(true)
    expect(json.market.confirmedFloorUsd).toBeNull()
  })

  it("no confirmed ask → no floor, not the stale one", async () => {
    state.candy_base_pack_asks = { data: [{ token_mint: "a", price_usd: 30.02, price_sol: 0.25, last_seen_at: STALE, expiry: null }], error: null }
    const { json } = await body()
    expect(json.market.confirmedFloorUsd).toBeNull()
    expect(json.market.confirmedAsks).toBe(0)
  })

  it("a failed asks read is flagged, never 'no asks'", async () => {
    state.candy_base_pack_asks = { data: null, error: { message: "boom" } }
    const { status, json } = await body()
    expect(status).toBe(200)
    expect(json.asks).toBeNull()
    expect(json.asks_error).toBe(true)
    expect(json.market.confirmedAsks).toBeNull()
  })

  it("a failed sales read is flagged, never an empty list", async () => {
    state.candy_base_pack_sales = { data: null, error: { message: "boom" } }
    const { json } = await body()
    expect(json.sales).toBeNull()
    expect(json.sales_error).toBe(true)
  })

  it("a failed market rollup is an error, never a zeroed board", async () => {
    state.candy_pack_market = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const { status, json } = await body()
    expect(status).toBeGreaterThanOrEqual(500)
    expect(json.market).toBeUndefined()
    expect(JSON.stringify(json)).not.toMatch(/canceling statement/)
  })

  it("an empty market rollup (no row) is also an error — the aggregate always has a row", async () => {
    state.candy_pack_market = { data: [], error: null }
    const { status } = await body()
    expect(status).toBeGreaterThanOrEqual(500)
  })

  it("reads a Solana wallet's packs with the key VERBATIM", async () => {
    state["candy_packs:owned"] = { data: [{ serial_number: 12 }, { serial_number: 99 }], error: null, count: 2 }
    const { json } = await body("?wallet=" + WALLET)
    expect(ownedFilters.find(([c]) => c === "owner")?.[1]).toBe(WALLET)
    expect(json.owned).toMatchObject({ count: 2, serials: [12, 99] })
  })

  it("a pack the wallet has LISTED (held in escrow) is still its sealed pack", async () => {
    state["candy_packs:owned"] = { data: [{ serial_number: 99 }], error: null, count: 1 }
    state["candy_base_pack_asks:listed"] = { data: [{ token_mint: "m1", expiry: null }, { token_mint: "m2", expiry: null }], error: null }
    state["candy_packs:holders"] = {
      data: [
        { token_mint: "m1", owner: ESCROW, is_burnt: false, serial_number: 12 },
        // A stale listing on a pack now back in the treasury is NOT the wallet's.
        { token_mint: "m2", owner: TREASURY, is_burnt: false, serial_number: 40 },
      ],
      error: null,
    }
    const { json } = await body("?wallet=" + WALLET)
    expect(json.owned).toMatchObject({ count: 2, listed: 1, serials: [12, 99] })
  })

  it("a failed listed-packs read fails the panel, never an undercount", async () => {
    state["candy_packs:owned"] = { data: [{ serial_number: 99 }], error: null, count: 1 }
    state["candy_base_pack_asks:listed"] = { data: null, error: { message: "boom" } }
    const { json } = await body("?wallet=" + WALLET)
    expect(json.owned).toBeNull()
    expect(json.owned_error).toMatch(/Could not read/)
  })

  it("a Flow wallet is refused for the packs panel, never '0 packs'", async () => {
    const { json } = await body("?wallet=0x1234567890abcdef")
    expect(json.owned).toBeNull()
    expect(json.owned_error).toMatch(/Solana/)
    expect(ownedFilters.some(([c]) => c === "owner")).toBe(false)
  })

  it("a failed owned read says so, never '0 packs'", async () => {
    state["candy_packs:owned"] = { data: null, error: { message: "boom" }, count: null }
    const { json } = await body("?wallet=" + WALLET)
    expect(json.owned).toBeNull()
    expect(json.owned_error).toBeTruthy()
  })
})

// 2026-10-19: each ask links to the pack's Magic Eden page (the outbound link Top
// Shot / All Day pack rows carry), built from the mint only when it is a real
// Solana address — a mangled key is no link, never a link to the wrong asset.
describe("GET /api/candy-pack-market — marketplace links", () => {
  const MINT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
  it("a valid mint links to magiceden.io/item-details/<mint>, verbatim", async () => {
    state.candy_base_pack_asks = { data: [{ token_mint: MINT, price_usd: 36.44, price_sol: 0.3, last_seen_at: FRESH, expiry: null, venue: "magic_eden" }], error: null }
    const { json } = await body()
    expect(json.asks[0]).toMatchObject({ url: `https://magiceden.io/item-details/${MINT}`, venue: "Magic Eden" })
  })
  it("an OpenSea ask links to OpenSea and can be the floor; an unknown venue has no link", async () => {
    state.candy_base_pack_asks = { data: [{ token_mint: MINT, price_usd: 24.26, price_sol: 0.4, last_seen_at: FRESH, expiry: null, venue: "opensea" }, { token_mint: MINT, price_usd: 30, price_sol: 0.5, last_seen_at: FRESH, expiry: null, venue: "elsewhere" }], error: null }
    const { json } = await body()
    expect(json.market.confirmedFloorUsd).toBe(24.26)
    expect(json.asks.map((a: { url: string | null; venue: string | null }) => [a.url, a.venue])).toEqual([[`https://opensea.io/item/solana/${MINT}`, "OpenSea"], [null, null]])
  })
  it("a mint that is not a Solana address gets no link", async () => {
    const { json } = await body()
    for (const a of json.asks) expect(a.url).toBeNull()
  })

  // 2026-12-06: candy_pack_sales holds pack sales of every Candy product; the others are listed by product.
  describe("other sealed Candy packs", () => {
    const row = (over: Record<string, unknown>) => ({ pack_collection: "c1", product_name: "Batman (1940-2011) #181", property_slug: "dc", registry_key: null, sales_all: 12, sales_30d: 3, median_30d_usd: "19.54", last_sale_at: "2026-12-05T02:25:37Z", last_sale_usd: "19.54", ...over })

    it("lists other products and leaves the Base pack (this page's subject) and unnamed products out", async () => {
      state.candy_pack_sales_by_product = { data: [row({}), row({ pack_collection: "base", product_name: "2026 MLB Base Series ICONs", registry_key: "base26", property_slug: "mlb" }), row({ pack_collection: "c3", product_name: null })], error: null }
      state.candy_pack_sales = { data: null, error: null, count: 40 }
      const { json } = await body()
      expect(json.other_products).toEqual([{ name: "Batman (1940-2011) #181", brandSlug: "dc", salesAll: 12, sales30d: 3, median30dUsd: 19.54, lastSaleAt: "2026-12-05T02:25:37Z", lastSaleUsd: 19.54, asks: null, lowestAskUsd: null, lowestAskUrl: null, asksCheckedAt: null, sealed: null }])
      expect(json.other_products_error).toBe(false)
      expect(json.other_products_pending).toBe(40)
    })

    it("packs still sealed: a counted product carries its count, an uncounted or unread one null, never 0", async () => {
      state.candy_pack_sales_by_product = { data: [row({}), row({ pack_collection: "c2", product_name: "Other" })], error: null }
      state.candy_sealed_pack_supply = { data: [{ pack_collection: "c1", sealed: 311 }], error: null }
      expect((await body()).json.other_products.map((p: any) => p.sealed)).toEqual([311, null])
      state.candy_sealed_pack_supply = { data: null, error: { message: "boom" } }
      expect((await body()).json.other_products.map((p: any) => p.sealed)).toEqual([null, null])
    })

    it("a failed read is null + the error flag, never an empty list; the Base pack's own figures still answer", async () => {
      state.candy_pack_sales_by_product = { data: null, error: { message: "boom" } }
      const { status, json } = await body()
      expect(status).toBe(200)
      expect(json.other_products).toBeNull()
      expect(json.other_products_error).toBe(true)
      expect(json.market.salesAll).toBe(465)
    })

    // Confirmed asks per product. THREE states: not judged (null) / judged, none standing (0) / asks.
    it("a judged product carries its confirmed asks; one no sweep has judged stays null — never 0", async () => {
      state.candy_pack_sales_by_product = { data: [row({}), row({ pack_collection: "c2", product_name: "Action Comics #23" }), row({ pack_collection: "c4", product_name: "Old Pack" })], error: null }
      state.candy_product_pack_asks = { data: [
        { pack_collection: "c1", checked_at: "2026-12-07T01:00:00Z", asks: 2, lowest_ask_usd: "58.10" },
        { pack_collection: "c2", checked_at: "2026-12-07T01:05:00Z", asks: 0, lowest_ask_usd: null },
      ], error: null }
      const { json } = await body()
      expect(json.other_products.map((p: any) => [p.name, p.asks, p.lowestAskUsd, p.asksCheckedAt])).toEqual([
        ["Batman (1940-2011) #181", 2, 58.1, "2026-12-07T01:00:00Z"],
        ["Action Comics #23", 0, null, "2026-12-07T01:05:00Z"],
        ["Old Pack", null, null, null],
      ])
      expect(json.other_products_asks_error).toBe(false)
    })

    it("a failed asks read leaves every product's asks null and says so — the sales still answer", async () => {
      state.candy_pack_sales_by_product = { data: [row({})], error: null }
      state.candy_product_pack_asks = { data: null, error: { message: "boom" } }
      const { json } = await body()
      expect(json.other_products_asks_error).toBe(true)
      expect(json.other_products[0]).toMatchObject({ salesAll: 12, asks: null, lowestAskUsd: null })
    })

    it("an unreadable pending count is null, never 0 (0 would say every sale is matched)", async () => {
      state.candy_pack_sales_by_product = { data: [], error: null }
      state.candy_pack_sales = { data: null, error: { message: "boom" } }
      expect((await body()).json.other_products_pending).toBeNull()
      state.candy_pack_sales = { data: null, error: null, count: 0 }
      expect((await body()).json.other_products_pending).toBe(0)
    })
  })
})
