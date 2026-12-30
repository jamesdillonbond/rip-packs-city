import { describe, it, expect } from "vitest"
import { parallelFamily, toEditionRow, toFmvRow, toFmvRowV11, toFmvRowV12, toFmvRowV13, toFmvRowV131, PANINI_ASK_ONLY_MULT, toPackRow, mergePackRowsById, toSerialRow, slimSerialRaw, PANINI_SERIAL_RAW_KEYS, toSaleTimestamp, toSaleRecord, latestSalesBySku, isStrictIsoUtc, PANINI_UUID, pskuSetId } from "@/lib/chains/panini/ingest-normalize"

const NOW = "2026-07-16T00:00:00.000Z"

describe("parallelFamily", () => {
  it("classifies FOTL exclusives", () => {
    expect(parallelFamily("Base Prizms Aguila")).toBe("fotl_exclusive")
    expect(parallelFamily("Base Prizms Maple Leaf")).toBe("fotl_exclusive")
    expect(parallelFamily("Base Choice Prizms Nebula")).toBe("fotl_exclusive")
  })
  it("classifies base / tiered / insert", () => {
    expect(parallelFamily("Base Prizms Red")).toBe("base")
    expect(parallelFamily("Base Prizms Silver")).toBe("base") // 'base' wins before 'silver'
    expect(parallelFamily("Scorers Club Prizms Gold")).toBe("tiered_insert")
    expect(parallelFamily("Manga")).toBe("non_tiered_insert")
  })
})

describe("toEditionRow", () => {
  it("maps rarity->tier, nested market_stats, and residual counts", () => {
    const r = toEditionRow({ psku: "packcard-2332_1_1_13", athlete: "A", cardset: "Base Prizms Red", card_rarity: "Rare", end_seq: 124, market_stats: { with_collectors_count: 108, unopened_pack_count: 16, floor_price: 5 } }, NOW)
    expect(r.tier).toBe("RARE")
    expect(r.mint_cap).toBe(124)
    expect(r.pulled_count).toBe(108)
    expect(r.still_in_packs).toBe(16)
    expect(r.serial_low_ask_usd).toBe(5)
    expect(r.collection_id).toBe(PANINI_UUID)
    expect(r.parallel_family).toBe("base")
  })
  // 2026-09-29: 301 Common-rarity cards ingested with tier NULL (edition_integrity_flags breach).
  it("maps every observed Panini rarity label, including Common", () => {
    const tierOf = (card_rarity: string) => toEditionRow({ psku: "packcard-1_1_1_1", athlete: "A", cardset: "Base", card_rarity }, NOW).tier
    expect(tierOf("Common")).toBe("COMMON")
    expect(tierOf("Uncommon")).toBe("COMMON")
    expect(tierOf("Rare")).toBe("RARE")
    expect(tierOf("Ultra Rare")).toBe("RARE")
    expect(tierOf("Epic")).toBe("LEGENDARY")
    expect(tierOf("Legendary")).toBe("ULTIMATE")
    // an unknown label stays null (the trust gate is what surfaces it), never a guessed tier
    expect(tierOf("Mythic")).toBeNull()
  })
  it("reads market fields at TOP LEVEL when market_stats absent (live grid shape)", () => {
    const r = toEditionRow({ psku: "p", cardset: "Base Prizms Silver", rarity: "Uncommon", end_seq: 259, with_collectors_count: 201, unopened_pack_count: 58 }, NOW)
    expect(r.tier).toBe("COMMON")
    expect(r.pulled_count).toBe(201)
    expect(r.still_in_packs).toBe(58)
  })
  it("prefers __nation (runner tag) then team then nation", () => {
    expect(toEditionRow({ psku: "p", __nation: "Brazil", team: "X" }, NOW).nation).toBe("Brazil")
    expect(toEditionRow({ psku: "p", team: "Portugal" }, NOW).nation).toBe("Portugal")
    // INVERTED 2026-11-22: no team in the payload means NO `nation` key — a null here was upserted over
    // the stored team on every walk outside a grid pass (panini-edition-upsert-batches.test.ts).
    expect("nation" in toEditionRow({ psku: "p" }, NOW)).toBe(false)
  })
  it("flags FOTL exclusives and defaults residuals to 0", () => {
    const r = toEditionRow({ psku: "p", cardset: "Base Prizms Old Glory" }, NOW)
    expect(r.is_fotl_exclusive).toBe(true)
    expect(r.pulled_count).toBe(0)
    expect(r.still_in_packs).toBe(0)
  })
})

describe("toFmvRow", () => {
  it("HIGH when >=3 sales, using avg_sale", () => {
    const r = toFmvRow({ psku: "p", market_stats: { volume_txns: 4, recent_sale: 20, avg_sale: 27.5 } }, NOW)
    expect(r).toMatchObject({ fmv_usd: 27.5, confidence: "HIGH", algo_version: "panini-1.0.0" })
  })
  it("MEDIUM/LOW by txn count", () => {
    expect(toFmvRow({ psku: "p", market_stats: { volume_txns: 2, recent_sale: 10, avg_sale: 10 } }, NOW)!.confidence).toBe("MEDIUM")
    expect(toFmvRow({ psku: "p", market_stats: { volume_txns: 1, recent_sale: 10, avg_sale: 10 } }, NOW)!.confidence).toBe("LOW")
  })
  it("ASK_ONLY floor*0.9 when no sales, null when neither", () => {
    const ask = toFmvRow({ psku: "p", market_stats: { volume_txns: 0, floor_price: 100 } }, NOW)!
    expect(ask.confidence).toBe("ASK_ONLY")
    expect(ask.fmv_usd).toBe(90)
    expect(toFmvRow({ psku: "p", market_stats: { volume_txns: 0, floor_price: 0 } }, NOW)).toBeNull()
  })
})

// panini-1.1.0 (2026-09-24): priced from the edition's RECENT realized sales. The 1.0.0 lifetime
// average missed the next sale by a median 57.6% and ran 1.53x high (panini_fmv_backtest, n=9,129).
describe("toFmvRowV11", () => {
  const card = (ms: any) => ({ sku: "p__1_10", psku: "p", market_stats: ms })
  it("prices from recent sales and grades by how many there were", () => {
    const lifetime = { volume_txns: 40, recent_sale: 20, avg_sale: 60 }
    expect(toFmvRowV11(card(lifetime), NOW, { fmv_usd: 21, n_recent: 3 })).toMatchObject({ fmv_usd: 21, confidence: "HIGH", algo_version: "panini-1.1.0", edition_id: "p__1_10" })
    expect(toFmvRowV11(card(lifetime), NOW, { fmv_usd: 21, n_recent: 2 })!.confidence).toBe("MEDIUM")
    expect(toFmvRowV11(card(lifetime), NOW, { fmv_usd: 21, n_recent: 1 })!.confidence).toBe("MEDIUM")
  })
  it("never labels a lifetime average HIGH: with no sale in 30 days it is LOW, however many sales ever", () => {
    const r = toFmvRowV11(card({ volume_txns: 400, recent_sale: 20, avg_sale: 60 }), NOW, null)!
    expect(r).toMatchObject({ fmv_usd: 60, confidence: "LOW" })
  })
  it("ASK_ONLY uses the measured multiplier, not 0.9", () => {
    expect(PANINI_ASK_ONLY_MULT).toBeLessThan(0.9)
    const r = toFmvRowV11(card({ volume_txns: 0, floor_price: 100 }), NOW, undefined)!
    expect(r).toMatchObject({ confidence: "ASK_ONLY", fmv_usd: 100 * PANINI_ASK_ONLY_MULT })
    expect(toFmvRowV11(card({ volume_txns: 0, floor_price: 0 }), NOW, null)).toBeNull()
  })
  it("ignores an unusable recent row rather than publishing it", () => {
    expect(toFmvRowV11(card({ volume_txns: 5, recent_sale: 9, avg_sale: 12 }), NOW, { fmv_usd: 0, n_recent: 3 })).toMatchObject({ fmv_usd: 12, confidence: "LOW" })
  })
  // 2026-10-04: writing nothing left a delisted ask's ASK_ONLY price as the latest snapshot forever.
  it("retires the price with a NO_DATA row when the walk read no sale and ZERO listed", () => {
    const r = toFmvRowV11(card({ volume_txns: 0, for_sale_count: 0, floor_price: 0 }), NOW, null)!
    expect(r).toMatchObject({ edition_id: "p__1_10", confidence: "NO_DATA", algo_version: "panini-1.1.0" })
    expect(r.fmv_usd).toBeNull()
    expect(toFmvRowV11(card({ for_sale_count: "0" }), NOW, null)!.confidence).toBe("NO_DATA")
  })
  it("writes nothing when the payload never said how many are listed (it confirmed nothing)", () => {
    expect(toFmvRowV11(card({ volume_txns: 0 }), NOW, null)).toBeNull()
    expect(toFmvRowV11(card({ volume_txns: 0, for_sale_count: null }), NOW, null)).toBeNull()
    expect(toFmvRowV11(card({ volume_txns: 0, for_sale_count: "" }), NOW, null)).toBeNull()
    expect(toFmvRowV11({ sku: "p__1_10" } as any, NOW, null)).toBeNull()
  })
  it("never retires a card with listings or sales on record, even if no price field parsed", () => {
    expect(toFmvRowV11(card({ volume_txns: 0, for_sale_count: 2 }), NOW, null)).toBeNull()
    expect(toFmvRowV11(card({ volume_txns: 3, for_sale_count: 0 }), NOW, null)).toBeNull()
  })
})

// panini-1.2.0 (2026-09-30): only the LOW tier changes — last <=3 sales at any age, not the lifetime
// average (backtest: MdAPE 82.5% -> 15.0% on fully-read editions).
describe("toFmvRowV12", () => {
  const card = (ms: any) => ({ sku: "p__1_10", psku: "p", market_stats: ms })
  const lifetime = { volume_txns: 40, recent_sale: 20, avg_sale: 60 }
  it("LOW prices from the last sales, NOT the lifetime average", () => {
    expect(toFmvRowV12(card(lifetime), NOW, null, { fmv_usd: 22, n_sales: 3 })).toMatchObject({ fmv_usd: 22, confidence: "LOW", algo_version: "panini-1.2.0" })
  })
  it("falls back to the lifetime average only when no sale is on record (or the row is unusable)", () => {
    expect(toFmvRowV12(card(lifetime), NOW, null, null)).toMatchObject({ fmv_usd: 60, confidence: "LOW" })
    expect(toFmvRowV12(card(lifetime), NOW, null, { fmv_usd: 0, n_sales: 3 })).toMatchObject({ fmv_usd: 60, confidence: "LOW" })
  })
  it("leaves HIGH / MEDIUM and ASK_ONLY exactly as 1.1.0 prices them", () => {
    expect(toFmvRowV12(card(lifetime), NOW, { fmv_usd: 21, n_recent: 3 }, { fmv_usd: 5, n_sales: 3 })).toMatchObject({ fmv_usd: 21, confidence: "HIGH" })
    expect(toFmvRowV12(card({ volume_txns: 0, floor_price: 100 }), NOW, null, { fmv_usd: 5, n_sales: 1 })).toMatchObject({ confidence: "ASK_ONLY", fmv_usd: 100 * PANINI_ASK_ONLY_MULT })
    expect(toFmvRowV12(card({ volume_txns: 0, floor_price: 0 }), NOW, null, null)).toBeNull()
  })
  it("retires a delisted ask's price as NO_DATA, unless its own recorded sales make it LOW", () => {
    const r = toFmvRowV12(card({ volume_txns: 0, for_sale_count: 0 }), NOW, null, null)!
    expect(r).toMatchObject({ confidence: "NO_DATA", algo_version: "panini-1.2.0" })
    expect(r.fmv_usd).toBeNull()
    expect(toFmvRowV12(card({ volume_txns: 0, for_sale_count: 0 }), NOW, null, { fmv_usd: 0, n_sales: 2 })!.confidence).toBe("NO_DATA")
    expect(toFmvRowV12(card({ volume_txns: 0, for_sale_count: 0 }), NOW, null, { fmv_usd: 40, n_sales: 2 })).toMatchObject({ fmv_usd: 40, confidence: "LOW" })
  })
})

// panini-1.3.0 (2026-10-15): 1.2.0's PRICE, the LABEL re-graded from the spread of the last <=3 sales.
// Measured: spread predicted accuracy inside every 1.2.0 label, the labels did not (MEDIUM < LOW).
describe("toFmvRowV13", () => {
  const card = (ms: any) => ({ sku: "p__1_10", psku: "p", market_stats: ms })
  const lifetime = { volume_txns: 40, recent_sale: 20, avg_sale: 60 }
  const sp = (n: number, lo: number, hi: number) => ({ n_sales: n, min_usd: lo, max_usd: hi })
  const recent3 = { fmv_usd: 21, n_recent: 3 }
  const recent1 = { fmv_usd: 21, n_recent: 1 }

  it("never changes the 1.2.0 price — only the label and the version", () => {
    for (const s of [sp(3, 20, 22), sp(3, 10, 25), sp(3, 1, 50), null]) {
      const v12 = toFmvRowV12(card(lifetime), NOW, recent3, null)!
      const v13 = toFmvRowV13(card(lifetime), NOW, recent3, null, s)!
      expect(v13.fmv_usd).toBe(v12.fmv_usd)
      expect(v13.algo_version).toBe("panini-1.3.0")
    }
  })

  it("tight sales (max/min <= 1.5) are HIGH whatever the 1.2.0 label — a stale LOW included", () => {
    expect(toFmvRowV13(card(lifetime), NOW, recent3, null, sp(3, 20, 30))!.confidence).toBe("HIGH")
    expect(toFmvRowV13(card(lifetime), NOW, recent1, null, sp(2, 20, 21))!.confidence).toBe("HIGH")
    expect(toFmvRowV13(card(lifetime), NOW, null, { fmv_usd: 22, n_sales: 3 }, sp(3, 21, 23))).toMatchObject({ fmv_usd: 22, confidence: "HIGH" })
  })

  it("a 1.5–3x spread is MEDIUM only for a 1.2.0 HIGH (>= 3 sales in 30 d); otherwise LOW", () => {
    expect(toFmvRowV13(card(lifetime), NOW, recent3, null, sp(3, 10, 25))!.confidence).toBe("MEDIUM")
    expect(toFmvRowV13(card(lifetime), NOW, recent1, null, sp(3, 10, 25))!.confidence).toBe("LOW")
    expect(toFmvRowV13(card(lifetime), NOW, null, { fmv_usd: 22, n_sales: 3 }, sp(3, 10, 25))!.confidence).toBe("LOW")
  })

  it("a wide spread, a single sale, a missing spread or a zero floor is LOW — never HIGH by default", () => {
    expect(toFmvRowV13(card(lifetime), NOW, recent3, null, sp(3, 1, 50))!.confidence).toBe("LOW")
    expect(toFmvRowV13(card(lifetime), NOW, recent3, null, sp(1, 20, 20))!.confidence).toBe("LOW")
    expect(toFmvRowV13(card(lifetime), NOW, recent3, null, null)!.confidence).toBe("LOW")
    expect(toFmvRowV13(card(lifetime), NOW, recent3, null, sp(3, 0, 20))!.confidence).toBe("LOW")
  })

  it("leaves ASK_ONLY and NO_DATA untouched, even with a tight spread", () => {
    expect(toFmvRowV13(card({ volume_txns: 0, floor_price: 100 }), NOW, null, null, sp(3, 20, 21))).toMatchObject({ confidence: "ASK_ONLY", fmv_usd: 100 * PANINI_ASK_ONLY_MULT })
    expect(toFmvRowV13(card({ volume_txns: 0, for_sale_count: 0 }), NOW, null, null, sp(3, 20, 21))!.confidence).toBe("NO_DATA")
  })
})

// panini-1.3.1 (2026-10-19): a lone spike in a thin 30-day window prices at the PRIOR median, LOW.
// Case: Max Muncy /199 — $1 at every sale since 2023, then one $770 sale published a $5 ask as "-99 %".
describe("toFmvRowV131", () => {
  const card = (ms: any) => ({ sku: "p__1_10", psku: "p", market_stats: ms })
  const lifetime = { volume_txns: 40, recent_sale: 20, avg_sale: 60 }
  const sp = (n: number, lo: number, hi: number) => ({ n_sales: n, min_usd: lo, max_usd: hi })
  const pr = (med: number, n: number) => ({ prior_median_usd: med, n_prior: n })

  it("the Max Muncy case: one $770 sale over a $1 history prices at $1, LOW — not $770", () => {
    const r = toFmvRowV131(card(lifetime), NOW, { fmv_usd: 770, n_recent: 1 }, null, sp(3, 1, 770), pr(1, 3))!
    expect(r.fmv_usd).not.toBe(770)
    expect(r).toMatchObject({ fmv_usd: 1, confidence: "LOW", algo_version: "panini-1.3.1" })
    // two recent sales (the median of a spike and a normal sale) is the same thin window
    expect(toFmvRowV131(card(lifetime), NOW, { fmv_usd: 400, n_recent: 2 }, null, sp(3, 1, 770), pr(1, 3))).toMatchObject({ fmv_usd: 1, confidence: "LOW" })
  })

  it("fires at exactly 5x and not just below it", () => {
    expect(toFmvRowV131(card(lifetime), NOW, { fmv_usd: 50, n_recent: 1 }, null, null, pr(10, 3))!.fmv_usd).toBe(10)
    expect(toFmvRowV131(card(lifetime), NOW, { fmv_usd: 49.99, n_recent: 1 }, null, null, pr(10, 3))!.fmv_usd).toBe(49.99)
  })

  it("leaves a 3+ sale window, < 3 prior sales, a missing/zero prior and a downward move untouched", () => {
    const cases: Array<[any, any]> = [
      [{ fmv_usd: 770, n_recent: 3 }, pr(1, 3)],
      [{ fmv_usd: 770, n_recent: 1 }, pr(1, 2)],
      [{ fmv_usd: 770, n_recent: 1 }, null],
      [{ fmv_usd: 770, n_recent: 1 }, pr(0, 3)],
      [{ fmv_usd: 1, n_recent: 1 }, pr(770, 3)],
    ]
    for (const [recent, prior] of cases) {
      const v13 = toFmvRowV13(card(lifetime), NOW, recent, null, sp(3, 1, 770))!
      const v131 = toFmvRowV131(card(lifetime), NOW, recent, null, sp(3, 1, 770), prior)!
      expect(v131.fmv_usd).toBe(v13.fmv_usd)
      expect(v131.confidence).toBe(v13.confidence)
      expect(v131.algo_version).toBe("panini-1.3.1")
    }
  })

  it("never touches a LOW-tier price from the last-3-at-any-age read (no recent window) or ASK_ONLY / NO_DATA", () => {
    expect(toFmvRowV131(card(lifetime), NOW, null, { fmv_usd: 770, n_sales: 3 }, null, pr(1, 3))!.fmv_usd).toBe(770)
    expect(toFmvRowV131(card({ volume_txns: 0, floor_price: 100 }), NOW, null, null, null, pr(1, 3))).toMatchObject({ confidence: "ASK_ONLY", fmv_usd: 100 * PANINI_ASK_ONLY_MULT })
    expect(toFmvRowV131(card({ volume_txns: 0, for_sale_count: 0 }), NOW, null, null, null, pr(1, 3))!.confidence).toBe("NO_DATA")
  })
})

describe("toPackRow", () => {
  it("prefers __pack_id and tags 1039 as FOTL", () => {
    const r = toPackRow({ __pack_id: "1039", pack_name: "WC Prizm", total_pack_qty: 500, market_stats: { unopen_pack_count: 100, floor_price: 249, avg_sale: 106 } }, NOW)
    expect(r.id).toBe("1039")
    expect(r.pack_type).toBe("fotl")
    expect(r.packs_total).toBe(500)
    expect(r.packs_remaining).toBe(100)
    expect(r.floor_usd).toBe(249)
    expect(r.avg_sale_usd).toBe(106)
    expect(r.raw).toBeTruthy()
  })
  it("defaults to hobby and captures top-level price fields", () => {
    const r = toPackRow({ pack_sku: "1038", total_pack_qty: 50480, unopen_pack_count: 9504, floor_price: 249 }, NOW)
    expect(r.id).toBe("1038")
    expect(r.pack_type).toBe("hobby")
    expect(r.packs_remaining).toBe(9504)
    expect(r.floor_usd).toBe(249)
  })
})

describe("toSerialRow", () => {
  it("captures special flags, demand + last-sale, and listed status", () => {
    const r = toSerialRow({ sku: "packcard-2332_1_1_5", psku: "packcard-2332_1_1", nft_type: "rookie card,number 1", buy_now_price: 250, best_offer: 40, brought_at_price: 200, brought_at_time: "2026-06-01T00:00:00Z", state: "AVAILABLE", owner: "bob" }, NOW)
    expect(r.nft_type).toBe("rookie card,number 1")
    expect(r.price_usd).toBe(250)
    expect(r.best_offer_usd).toBe(40)
    expect(r.last_sale_usd).toBe(200)
    expect(r.is_listed).toBe(true)
    expect(r.owner).toBe("bob")
    expect(r.edition_external_id).toBe("packcard-2332_1_1")
  })
  it("nulls best_offer / last_sale when 0 (pack-pulled, no offer)", () => {
    const r = toSerialRow({ sku: "s_10_25", best_offer: 0, brought_at_price: 0 }, NOW)
    expect(r.best_offer_usd).toBeNull()
    expect(r.last_sale_usd).toBeNull()
  })
  it("parses serial + cap from the sku suffix when fields absent", () => {
    const r = toSerialRow({ sku: "packcard-2332_486967_12675181_118_7_10" }, NOW)
    expect(r.serial_number).toBe(7)
    expect(r.mint_cap).toBe(10)
  })
  it("⚠ AVAILABLE without a price is a HELD card, not a listing (2026-09-28)", () => {
    // Panini's per-edition card list returns every serial as AVAILABLE; 245,355 of 262,331
    // "listed" rows had no price when is_listed read state alone.
    const held = toSerialRow({ sku: "p__3_10", psku: "p", state: "AVAILABLE", buy_now_price: null, owner: "amy" }, NOW)
    expect(held.is_listed).toBe(false)
    expect(held.serial_state).toBe("AVAILABLE")
    // control: the same card with a buy-now price is listed
    expect(toSerialRow({ sku: "p__3_10", psku: "p", state: "AVAILABLE", buy_now_price: 40 }, NOW).is_listed).toBe(true)
  })
  it("records BURNT / PROCESSING state and never lists them; no state stays unknown (null)", () => {
    const burnt = toSerialRow({ sku: "p__4_10", psku: "p", state: "BURNT", buy_now_price: 40, owner: "amy" }, NOW)
    expect(burnt.serial_state).toBe("BURNT")
    expect(burnt.is_listed).toBe(false)
    expect(toSerialRow({ sku: "p__5_10", psku: "p", state: "PROCESSING" }, NOW).is_listed).toBe(false)
    const unknown = toSerialRow({ sku: "p__6_10", psku: "p" }, NOW)
    expect(unknown.is_listed).toBeNull()
    expect(unknown.serial_state).toBeNull()
  })
  it("keeps only the raw fields something still reads (2026-12-21)", () => {
    const r = toSerialRow({ sku: "p__7_10", psku: "p", owner: "amy", state: "AVAILABLE", url_key: "p__7_10", image_url: "x", offers_count: 3, brought_at_price: null, brought_at_time: "2026-06-01T00:00:00Z" }, NOW)
    expect(r.raw).toEqual({ offers_count: 3, brought_at_price: null, brought_at_time: "2026-06-01T00:00:00Z" })
    // a key that was never sent stays absent, so raw ->> 'key' still reads NULL in SQL
    expect(toSerialRow({ sku: "s" }, NOW).raw).toEqual({})
    expect(slimSerialRaw(null)).toBeNull()
    expect(slimSerialRaw(undefined)).toBeNull()
    expect([...PANINI_SERIAL_RAW_KEYS].sort()).toEqual(["brought_at_price", "brought_at_time", "offers_count"])
  })
  it("walks the price ladder (buy_now -> price -> final -> amount)", () => {
    expect(toSerialRow({ sku: "s", price: 12 }, NOW).price_usd).toBe(12)
    expect(toSerialRow({ sku: "s", amount: 9 }, NOW).price_usd).toBe(9)
  })
})

// nftSalesData — the realized-sale path that replaced brought_at_price (dead upstream since
// 2026-07-29; the 2026-08-08 listType A/B proved no request shape recovers it).
describe("toSaleTimestamp", () => {
  it("stamps a zone-less Panini date as UTC (the shape nftSalesData actually sends)", () => {
    // Left unlabelled this would be read in whatever zone the writer assumes — hours off, and
    // indistinguishable from a real price move on a chart.
    expect(toSaleTimestamp("2026-08-02 10:08:02")).toBe("2026-08-02T10:08:02Z")
    expect(toSaleTimestamp("2026-08-02T10:08")).toBe("2026-08-02T10:08Z")
  })
  it("passes through a stamp that already carries a zone", () => {
    expect(toSaleTimestamp("2026-06-24T21:31:15Z")).toBe("2026-06-24T21:31:15Z")
    expect(toSaleTimestamp("2026-06-24T21:31:15+00:00")).toBe("2026-06-24T21:31:15+00:00")
  })
  it("nulls empties and hands anything unrecognised through untouched", () => {
    expect(toSaleTimestamp(null)).toBeNull()
    expect(toSaleTimestamp("  ")).toBeNull()
    expect(toSaleTimestamp("last tuesday")).toBe("last tuesday")
  })
})

describe("toSaleRecord", () => {
  it("maps a live nftSalesData record onto the serial sku verbatim", () => {
    // url_key is byte-identical to panini_card_serials.sku — verified live against
    // packcard-2332_486956_12680604_40__10_10, so the join needs no mapping.
    const r = toSaleRecord({
      url_key: "packcard-2332_486956_12680604_40__10_10", txn_amount: 22500,
      purchased_date: "2026-08-02 10:08:02", buyer_name: "spinotron", seller_name: "billoBanked",
      transaction_hash: "0xabc", sale_type: "Marketplace",
    })
    expect(r).toEqual({ sku: "packcard-2332_486956_12680604_40__10_10", amount_usd: 22500, sold_at: "2026-08-02T10:08:02Z" })
  })
  it("rejects records with no sku or no positive amount", () => {
    expect(toSaleRecord({ txn_amount: 100 })).toBeNull()
    expect(toSaleRecord({ url_key: "s" })).toBeNull()
    expect(toSaleRecord({ url_key: "s", txn_amount: 0 })).toBeNull()
    expect(toSaleRecord({ url_key: "", txn_amount: 5 })).toBeNull()
  })
  it("accepts amount/date alternates and keeps an undated sale", () => {
    expect(toSaleRecord({ sku: "s", amount: 12 })).toEqual({ sku: "s", amount_usd: 12, sold_at: null })
    expect(toSaleRecord({ url_key: "s", sale_price: 7, txn_date: "2026-01-02 03:04:05" })!.sold_at).toBe("2026-01-02T03:04:05Z")
  })
})

describe("latestSalesBySku", () => {
  it("keeps the NEWEST sale per sku — that is what last_sale means", () => {
    const m = latestSalesBySku([
      { url_key: "a", txn_amount: 20000, purchased_date: "2026-06-24 21:31:15" },
      { url_key: "a", txn_amount: 22500, purchased_date: "2026-08-02 10:08:02" },
      { url_key: "a", txn_amount: 26000, purchased_date: "2026-05-01 00:00:00" },
      { url_key: "b", txn_amount: 5, purchased_date: "2026-08-01 00:00:00" },
    ])
    expect(m.size).toBe(2)
    expect(m.get("a")).toMatchObject({ amount_usd: 22500, sold_at: "2026-08-02T10:08:02Z" })
    expect(m.get("b")!.amount_usd).toBe(5)
  })
  it("compares real instants, not strings, across mixed zone formats", () => {
    const m = latestSalesBySku([
      { url_key: "a", txn_amount: 1, purchased_date: "2026-08-02T10:08:02+00:00" },
      { url_key: "a", txn_amount: 2, purchased_date: "2026-08-02 11:00:00" },
    ])
    expect(m.get("a")!.amount_usd).toBe(2)
  })
  it("never lets an undated record displace a dated one, and drops junk", () => {
    const m = latestSalesBySku([
      { url_key: "a", txn_amount: 100, purchased_date: "2026-07-01 00:00:00" },
      { url_key: "a", txn_amount: 999 }, // undated — must not win
      { url_key: "b", txn_amount: 0 }, // unpriced — dropped entirely
      null,
    ] as any[])
    expect(m.get("a")!.amount_usd).toBe(100)
    expect(m.has("b")).toBe(false)
  })
  it("takes the first of two undated records and tolerates an empty batch", () => {
    expect(latestSalesBySku([{ url_key: "a", txn_amount: 1 }, { url_key: "a", txn_amount: 2 }]).get("a")!.amount_usd).toBe(1)
    expect(latestSalesBySku([]).size).toBe(0)
    expect(latestSalesBySku(undefined as any).size).toBe(0)
  })
})

describe("isStrictIsoUtc", () => {
  it("accepts only a zone-explicit ISO-UTC stamp (it gates a PostgREST filter string)", () => {
    expect(isStrictIsoUtc("2026-08-02T10:08:02Z")).toBe(true)
    expect(isStrictIsoUtc("2026-08-02T10:08Z")).toBe(true)
    expect(isStrictIsoUtc("2026-08-02T10:08:02.123456Z")).toBe(true)
  })
  it("rejects anything that could shape a filter expression", () => {
    expect(isStrictIsoUtc(null)).toBe(false)
    expect(isStrictIsoUtc("2026-08-02 10:08:02")).toBe(false)
    expect(isStrictIsoUtc("2026-08-02T10:08:02+00:00")).toBe(false)
    expect(isStrictIsoUtc("2026-08-02T10:08:02Z,id.gt.0")).toBe(false)
    expect(isStrictIsoUtc("last tuesday")).toBe(false)
  })
})

describe("pskuSetId (multi-product, 2026-09-28)", () => {
  it("reads the card product from every id shape that carries it", () => {
    expect(pskuSetId("packcard-2332_486966_12578893_467")).toBe(2332) // edition psku
    expect(pskuSetId("packcard-2332_486966_12578893_467__1_11")).toBe(2332) // edition sku / fmv edition_id
    expect(pskuSetId("packcard-4100_1_2_3__10_10")).toBe(4100) // serial sku / sale url_key
  })
  it("is null for anything that is not a card psku — never a guessed product", () => {
    for (const v of ["1038", "subpack-5270763-1038", "packcard-_1_2", "", null, undefined, 2332]) expect(pskuSetId(v)).toBeNull()
  })
})

describe("toPackRow product identity (multi-product, 2026-09-28)", () => {
  it("carries the published product name, sport, page url and the resolved setId", () => {
    const r = toPackRow({ __pack_id: "WNBA-FOTL", __page_url: "https://nft.paniniamerica.net/pack-x.html", pack_name: "2026 Panini NFT Prizm WNBA FOTL Packs", collection_name: " 2026 Panini NFT Prizm WNBA ", sport: "BASKETBALL" }, NOW, null)
    expect(r).toMatchObject({ id: "WNBA-FOTL", product_name: "2026 Panini NFT Prizm WNBA", sport: "BASKETBALL", product_set_id: null, page_url: "https://nft.paniniamerica.net/pack-x.html", pack_type: "fotl" })
    expect(toPackRow({ __pack_id: "1038", collection_name: "WC" }, NOW, 2332).product_set_id).toBe(2332)
  })
})

describe("one pack, one row (NWSL #1065, 2026-11-22)", () => {
  // The two shapes captured from the NWSL drop page on 11-22: packDetails (with __pack_id) and the
  // marketplace stats (no __pack_id, has pack_sku). Both carry Panini's numeric pack_id.
  const details = { pack_id: 1065, __pack_id: "1065", __source: "packDetails", collection_name: "2026 Panini NFT Prizm Black NWSL Soccer", subpack_price: 10 }
  const market = { pack_id: 1065, pack_sku: "850176BC-NWSL-PZM-BLK-1", collection_name: "2026 Panini NFT Prizm Black NWSL Soccer", total_pack_qty: 13000, market_stats: { floor_price: 20, unopen_pack_count: 4396 } }
  it("a capture with no __pack_id takes Panini's numeric pack_id, not its pack_sku", () => {
    expect(toPackRow(market, NOW).id).toBe("1065")
    expect(toPackRow(details, NOW).id).toBe("1065")
  })
  it("still falls back to pack_sku when there is no numeric pack_id", () => {
    expect(toPackRow({ pack_sku: "1038" }, NOW).id).toBe("1038")
    expect(toPackRow({ pack_id: "not-a-number", pack_sku: "X-1" }, NOW).id).toBe("X-1")
  })
  it("merges the two captures per field: the primary price AND the market floor survive, either order", () => {
    for (const order of [[details, market], [market, details]]) {
      const rows = mergePackRowsById(order.map((p) => toPackRow(p, NOW)))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: "1065", price_usd: 10, floor_usd: 20, packs_remaining: 4396, packs_total: 13000 })
      expect((rows[0].raw as any).pack_sku).toBe("850176BC-NWSL-PZM-BLK-1")
    }
  })
  it("leaves distinct ids alone", () => {
    expect(mergePackRowsById([{ id: "1", a: 1 }, { id: "2", a: null }])).toEqual([{ id: "1", a: 1 }, { id: "2", a: null }])
  })
})

describe("toPackRow from a DROP page (packDetails, 2026-09-29)", () => {
  // Shape read from the WNBA FOTL (1055) packDetails sample: Panini's own primary listing.
  const drop = { pack_id: 1055, __pack_id: "1055", __source: "packDetails", pack_name: "2026 Panini NFT Prizm WNBA FOTL Packs", collection_name: "2026 Panini NFT Prizm WNBA", sport: "WOMENS BASKETBALL", subpack_price: 150, in_stock: true }
  it("keeps Panini's primary price, the product, and FOTL; no market stats are invented", () => {
    const r = toPackRow(drop, NOW, null)
    expect(r).toMatchObject({ id: "1055", price_usd: 150, pack_type: "fotl", product_name: "2026 Panini NFT Prizm WNBA", sport: "WOMENS BASKETBALL", product_set_id: null })
    expect(r.floor_usd).toBeNull()
    expect(r.avg_sale_usd).toBeNull()
    expect(r.packs_remaining).toBeNull()
  })
  it("a marketplace payload (no subpack_price) still carries no primary price", () => {
    expect(toPackRow({ __pack_id: "1038", market_stats: { floor_price: 144 } }, NOW).price_usd).toBeNull()
  })
})

// panini-1.4.0 (2026-10-24): the arms are 1.3.1's — only the stamp differs. The INPUT switch happens in the
// route (which read it hands in), so this pins that the function changes nothing but the label.
import { toFmvRowV14 as _v14, toFmvRowV131 as _v131 } from "@/lib/chains/panini/ingest-normalize"
describe("toFmvRowV14 (panini-1.4.0)", () => {
  const now = "2026-10-24T15:00:00.000Z"
  const card = { sku: "p1", market_stats: { volume_txns: 4, recent_sale: 10, avg_sale: 12, floor_price: 9, for_sale_count: 2 } }
  it("is 1.3.1's row re-stamped panini-1.4.0 — same price, same label, every arm", () => {
    const cases: Array<[any, any, any, any]> = [
      [{ fmv_usd: 11, n_recent: 3 }, null, { n_sales: 3, min_usd: 10, max_usd: 12 }, null],            // HIGH, tight
      [{ fmv_usd: 770, n_recent: 1 }, null, { n_sales: 2, min_usd: 1, max_usd: 770 }, { prior_median_usd: 1, n_prior: 5 }], // spike guard fires
      [null, { fmv_usd: 4, n_sales: 2 }, { n_sales: 2, min_usd: 3, max_usd: 5 }, null],               // LOW from last sales
      [null, null, null, null],                                                                         // lifetime avg_sale, LOW
    ]
    for (const [r, l, sp, pr] of cases) {
      const a = _v131(card as any, now, r, l, sp, pr)!
      const b = _v14(card as any, now, r, l, sp, pr)!
      expect(b).toEqual({ ...a, algo_version: "panini-1.4.0" })
      expect(a.algo_version).toBe("panini-1.3.1")
    }
  })
  it("returns null exactly when 1.3.1 does", () => {
    const noData = { sku: "p2", market_stats: { volume_txns: 0 } }
    expect(_v14(noData as any, now, null, null, null, null)).toBeNull()
    expect(_v131(noData as any, now, null, null, null, null)).toBeNull()
  })
})

// panini-1.4.2 (2026-11-09, signup-wave P1): HIGH needs ≥ 3 sales in the 30-day feed, else MEDIUM. Measured:
// thin HIGH scored ~47.6 % within ±25 % / WAPE ~50 vs deep HIGH 59.6 / 26.4 and MEDIUM 38.7 / 53.8.
import { toFmvRowV142 as _v142 } from "@/lib/chains/panini/ingest-normalize"
describe("toFmvRowV142 (panini-1.4.2)", () => {
  const now = "2026-11-09T15:00:00.000Z"
  const card = { sku: "p1", market_stats: { volume_txns: 4, recent_sale: 10, avg_sale: 12, floor_price: 9, for_sale_count: 2 } }
  const tight = { n_sales: 3, min_usd: 10, max_usd: 12 }
  it("keeps HIGH when the 30-day feed holds 3+ sales", () => {
    const r = _v142(card as any, now, { fmv_usd: 11, n_recent: 3 }, null, tight, null)!
    expect(r.confidence).toBe("HIGH")
    expect(r.algo_version).toBe("panini-1.4.2")
  })
  it("⚠ demotes a TIGHT but THIN HIGH to MEDIUM — 1 or 2 recent sales, or none (any-age last sales)", () => {
    const thin: Array<[any, any]> = [
      [{ fmv_usd: 11, n_recent: 2 }, null],
      [{ fmv_usd: 11, n_recent: 1 }, null],
      [null, { fmv_usd: 11, n_sales: 3 }],
    ]
    for (const [recent, last] of thin) {
      const before = _v14(card as any, now, recent, last, { n_sales: 2, min_usd: 10, max_usd: 12 }, null)!
      expect(before.confidence).toBe("HIGH") // the 1.4.0 grade this rule exists to change
      const after = _v142(card as any, now, recent, last, { n_sales: 2, min_usd: 10, max_usd: 12 }, null)!
      expect(after.confidence).toBe("MEDIUM")
      // the PRICE is untouched — only the label moves
      expect(after.fmv_usd).toBe(before.fmv_usd)
    }
  })
  it("never touches a non-HIGH label, and returns null exactly when 1.4.0 does", () => {
    const low = _v142(card as any, now, null, null, null, null)!
    expect(low.confidence).toBe(_v14(card as any, now, null, null, null, null)!.confidence)
    const noData = { sku: "p2", market_stats: { volume_txns: 0 } }
    expect(_v142(noData as any, now, null, null, null, null)).toBeNull()
  })
})

// panini-1.5.0 (2026-12-29): a MEDIUM price of $5 or more is cut by a quarter; nothing else moves.
import { toFmvRowV15 as _v15 } from "@/lib/chains/panini/ingest-normalize"
describe("toFmvRowV15 (panini-1.5.0)", () => {
  const now = "2026-12-29T18:00:00.000Z"
  const card = { sku: "p1", market_stats: { volume_txns: 4, recent_sale: 10, avg_sale: 12, floor_price: 9, for_sale_count: 2 } }
  const tight = { n_sales: 3, min_usd: 10, max_usd: 12 }
  const wide = { n_sales: 3, min_usd: 4, max_usd: 10 }
  const both = (usd: number, spread: typeof tight, n = 3) => {
    const recent = { fmv_usd: usd, n_recent: n }
    return [_v142(card as any, now, recent, null, spread, null)!, _v15(card as any, now, recent, null, spread, null)!] as const
  }
  it("cuts a MEDIUM price of $5 or more by a quarter, marks it, and keeps the label", () => {
    for (const [usd, want] of [[5, 3.75], [11, 8.25], [10_000, 7_500]]) {
      const [before, after] = both(usd, wide)
      expect(before).toMatchObject({ confidence: "MEDIUM", fmv_usd: usd })
      expect(after).toEqual({ ...before, fmv_usd: want, algo_version: "panini-1.5.0_thintrim" })
    }
  })
  it("leaves a MEDIUM price under $5, and one above the $10,000 withhold ceiling, exactly as 1.4.2 has it", () => {
    for (const usd of [4.99, 0.5, 10_000.01]) {
      const [before, after] = both(usd, wide)
      expect(before.confidence).toBe("MEDIUM")
      expect(after).toEqual({ ...before, algo_version: "panini-1.5.0" })
    }
  })
  it("cuts a HIGH that 1.4.2 demoted for thin sales, and never a HIGH", () => {
    const [deepBefore, deep] = both(11, tight, 3)
    expect(deepBefore.confidence).toBe("HIGH")
    expect(deep).toEqual({ ...deepBefore, algo_version: "panini-1.5.0" })
    const [thinBefore, thin] = both(11, tight, 2)
    expect(thinBefore.confidence).toBe("MEDIUM")
    expect(thin.fmv_usd).toBe(8.25)
  })
  it("never touches a LOW or ask-based price, and returns null exactly when 1.4.2 does", () => {
    for (const last of [{ fmv_usd: 40, n_sales: 1 }, null]) {
      const before = _v142(card as any, now, null, last, null, null)!
      expect(["LOW", "ASK_ONLY"]).toContain(before.confidence)
      expect(_v15(card as any, now, null, last, null, null)).toEqual({ ...before, algo_version: "panini-1.5.0" })
    }
    expect(_v15({ sku: "p2", market_stats: { volume_txns: 0 } } as any, now, null, null, null, null)).toBeNull()
  })
})
