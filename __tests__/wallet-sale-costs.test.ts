import { describe, expect, it } from "vitest"
import { attachSaleCosts, packCost, pickMomentCost, saleCostText, saleProfit, type AcquisitionRow, type BuyRow } from "@/lib/wallet/sale-costs"

const TS = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const AD = "dee28451-5d62-409e-a1ad-a83f763ac070"
const acq = (o: Partial<AcquisitionRow>): AcquisitionRow => ({
  nft_id: "1", collection_id: TS, acquisition_method: "marketplace", buy_price: 1, loan_principal: null, acquired_date: "2026-01-01T00:00:00Z", ...o,
})
const buy = (o: Partial<BuyRow>): BuyRow => ({ nft_id: "1", collection_id: TS, price_usd: 1, sold_at: "2026-01-01T00:00:00Z", ...o })
const SOLD = "2026-12-31T01:18:35Z"

describe("pickMomentCost", () => {
  it("Herbert Jones #10102: bought at $0.34 in Dec 2024", () => {
    const c = pickMomentCost(SOLD, [acq({ buy_price: 0.34, acquired_date: "2024-12-08T06:08:58Z" })], [])
    expect(c).toEqual({ kind: "paid", usd: 0.34, acquired_at: "2024-12-08T06:08:58Z" })
    expect(saleProfit({ amount_usd: 0.97, cost: c })).toBe(0.63)
  })
  it("uses the wallet's own purchase row when no acquisition is on file", () => {
    expect(pickMomentCost(SOLD, [], [buy({ price_usd: "2.10" })])).toMatchObject({ kind: "paid", usd: 2.1 })
  })
  it("bought twice: the newest purchase before the sale, never a later one", () => {
    const buys = [buy({ price_usd: 5, sold_at: "2025-01-01T00:00:00Z" }), buy({ price_usd: 7, sold_at: "2026-06-01T00:00:00Z" }), buy({ price_usd: 99, sold_at: "2027-01-01T00:00:00Z" })]
    expect(pickMomentCost(SOLD, [], buys).usd).toBe(7)
    expect(pickMomentCost("2025-03-01T00:00:00Z", [], buys).usd).toBe(5)
    expect(pickMomentCost("2024-03-01T00:00:00Z", [], buys)).toEqual({ kind: "unknown", usd: null, acquired_at: null })
  })
  it("a Moment sold, then pulled again from a pack, is a pull and not its old price", () => {
    const c = pickMomentCost(SOLD, [acq({ acquisition_method: "pack_pull", buy_price: 0, acquired_date: "2026-05-01T00:00:00Z" })], [buy({ price_usd: 5 })])
    expect(c).toMatchObject({ kind: "pack", usd: null })
    expect(saleProfit({ amount_usd: 9, cost: c })).toBeNull()
  })
  it("a loan default costs its principal; a reward, a gift and a stated price of 0 claim no dollars", () => {
    expect(pickMomentCost(SOLD, [acq({ acquisition_method: "loan_default", buy_price: 80, loan_principal: 99 })], [])).toMatchObject({ kind: "loan", usd: 99 })
    expect(pickMomentCost(SOLD, [acq({ acquisition_method: "challenge_reward", buy_price: 0 })], [])).toMatchObject({ kind: "reward", usd: null })
    expect(pickMomentCost(SOLD, [acq({ acquisition_method: "gift", buy_price: null })], [])).toMatchObject({ kind: "gift", usd: null })
    expect(pickMomentCost(SOLD, [acq({ buy_price: 0 })], []).kind).toBe("unknown")
  })
  it("an 'unknown' acquisition gives way to the purchase row; an undated one is not used", () => {
    expect(pickMomentCost(SOLD, [acq({ acquisition_method: "unknown", acquired_date: "2026-02-01T00:00:00Z" })], [buy({ price_usd: 3 })]).usd).toBe(3)
    expect(pickMomentCost(SOLD, [acq({ acquired_date: null })], []).kind).toBe("unknown")
  })
  it("a Moment another wallet sent says so, from any of the three records, and claims no price", () => {
    const at = "2026-03-01T00:00:00Z"
    const sent = { kind: "transfer", usd: null, acquired_at: at }
    expect(pickMomentCost(SOLD, [acq({ acquisition_method: "unknown", buy_price: null, source: "chain_arrival_transfer", acquired_date: at })], [])).toEqual(sent)
    expect(pickMomentCost(SOLD, [], [], [{ nft_id: "1", collection_id: TS, kind: "T", price_usd: null, occurred_at: at }])).toEqual(sent)
    const own = (acquisition_type: string, deposited_at: string | null = at) => pickMomentCost(SOLD, [], [], [], [{ nft_id: "1", collection_id: TS, acquisition_type, deposited_at }])
    expect(own("ACQUISITION_TYPE_TRANSFER")).toEqual(sent)
    expect(own("ACQUISITION_TYPE_UNSPECIFIED").kind).toBe("unknown")
    expect(own("ACQUISITION_TYPE_TRANSFER", "2027-02-01T00:00:00Z").kind).toBe("unknown")
    expect(saleProfit({ amount_usd: 9, cost: own("ACQUISITION_TYPE_TRANSFER") })).toBeNull()
  })
  it("bought, sent away, then sent back: still what was paid", () => {
    const c = pickMomentCost(SOLD, [], [buy({ price_usd: 6 })], [{ nft_id: "1", collection_id: TS, kind: "T", price_usd: null, occurred_at: "2026-06-01T00:00:00Z" }])
    expect(c).toMatchObject({ kind: "paid", usd: 6 })
  })
  it("reads the older on-chain ledger last, and never prices a transfer or a non-dollar trade", () => {
    const c = (kind: string, price: number | null) => pickMomentCost(SOLD, [], [], [{ nft_id: "1", collection_id: TS, kind, price_usd: price, occurred_at: "2021-01-01T00:00:00Z" }])
    expect(c("MP", 12)).toMatchObject({ kind: "paid", usd: 12 })
    expect(c("P", null).kind).toBe("pack")
    expect(c("T", null)).toMatchObject({ kind: "transfer", usd: null })
    expect(c("X", null).kind).toBe("unknown")
  })
})

describe("packCost", () => {
  it("follows the pack history's own source", () => {
    const p = (buy_usd: number | null, buy_price_source: string | null) => packCost({ pack_nft_id: "9", collection_id: TS, buy_usd, buy_price_source })
    expect(p(9, "retail")).toMatchObject({ kind: "paid", usd: 9 })
    expect(p(0, "reward")).toMatchObject({ kind: "reward", usd: null })
    expect(p(0, "retail")).toMatchObject({ kind: "reward", usd: null })
    expect(p(null, "box")).toMatchObject({ kind: "box", usd: null })
    expect(p(4.5, "trade_tickets")).toMatchObject({ kind: "tickets", usd: 4.5 })
    expect(p(null, null).kind).toBe("unknown")
    expect(packCost(undefined).kind).toBe("unknown")
  })
})

describe("saleCostText", () => {
  const $ = (n: number) => `$${n.toFixed(2)}`
  it("says what is known and never a $0 that is not", () => {
    expect(saleCostText({ kind: "paid", usd: 0.34, acquired_at: null }, $)).toBe("Paid $0.34")
    expect(saleCostText({ kind: "unknown", usd: null, acquired_at: null }, $)).toBe("Cost not on file")
    expect(saleCostText({ kind: "pack", usd: null, acquired_at: null }, $)).toBe("From a pack")
    expect(saleCostText({ kind: "transfer", usd: null, acquired_at: null }, $)).toBe("Transferred in")
    // a points purchase has no dollar cost, and was not bought with tickets
    expect(saleCostText({ kind: "tickets", usd: null, acquired_at: null }, $)).toBe("From the rewards store")
    expect(saleCostText(undefined, $)).toBeNull()
  })
})

// A stand-in client: `tables[name]` is the read's answer; the filters it was given are recorded.
function client(tables: Record<string, { data: unknown; error: unknown }>, packs: { data: unknown; error: unknown } = { data: { packs: [] }, error: null }) {
  const calls: Array<{ table: string; filters: unknown[][] }> = []
  const rpcs: unknown[] = []
  return {
    calls, rpcs,
    from(table: string) {
      const call = { table, filters: [] as unknown[][] }
      calls.push(call)
      const b: Record<string, unknown> = { select: () => b }
      for (const m of ["eq", "in"]) b[m] = (...a: unknown[]) => { call.filters.push([m, ...a]); return b }
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(ok)
      return b
    },
    rpc(name: string, args: unknown) { rpcs.push([name, args]); return Promise.resolve(packs) },
  }
}
const sell = (o: object = {}) => ({ kind: "moment_sell", occurred_at: SOLD, collection_id: TS, nft_id: "1", amount_usd: 0.97, ...o })
const FAIL = { data: null, error: { message: "canceling statement due to statement timeout" } }

describe("attachSaleCosts", () => {
  it("reads nothing when the page has no sells", async () => {
    const c = client({})
    const events = [{ kind: "moment_buy", nft_id: "1", collection_id: TS }]
    expect(await attachSaleCosts(c, "0xme", events)).toEqual({ events, failed: false })
    expect(c.calls).toHaveLength(0)
  })
  it("scopes every id read to the wallet and to the page's collections", async () => {
    const c = client({ sales: { data: [buy({ price_usd: 0.34 })], error: null } })
    const r = await attachSaleCosts(c, "0xme", [sell()])
    expect(r.failed).toBe(false)
    expect((r.events[0] as { cost?: unknown }).cost).toMatchObject({ kind: "paid", usd: 0.34 })
    expect(c.calls.map((x) => x.table).sort()).toEqual(["moment_acquisitions", "sales"])
    for (const x of c.calls) {
      expect(x.filters).toContainEqual(["in", "collection_id", [TS]])
      expect(x.filters.some((f) => f[2] === "0xme")).toBe(true)
    }
  })
  it("the same id in another collection is another Moment", async () => {
    const c = client({ sales: { data: [buy({ collection_id: AD, price_usd: 500 })], error: null } })
    const r = await attachSaleCosts(c, "0xme", [sell()])
    expect((r.events[0] as { cost?: { kind: string } }).cost?.kind).toBe("unknown")
  })
  it("a failed purchase read claims no Moment cost at all, not even from the source that answered", async () => {
    const c = client({ sales: FAIL, moment_acquisitions: { data: [acq({ buy_price: 3 })], error: null } })
    const r = await attachSaleCosts(c, "0xme", [sell()])
    expect(r.failed).toBe(true)
    expect(r.events[0]).not.toHaveProperty("cost")
  })
  it("a failed older-ledger read leaves only the open row blank", async () => {
    const c = client({ wallet_chain_history: FAIL, sales: { data: [buy({ price_usd: 2 })], error: null } })
    const r = await attachSaleCosts(c, "0xme", [sell(), sell({ nft_id: "2" })])
    expect(r.failed).toBe(true)
    expect((r.events[0] as { cost?: { usd: number } }).cost?.usd).toBe(2)
    expect(r.events[1]).not.toHaveProperty("cost")
  })
  it("a purchase only Top Shot's own history has prices the sale, scoped by wallet and product", async () => {
    const c = client({ atlas_wallet_purchases: { data: [
      { product: "nfl", nft_id: "1", price_usd: 500, completed_at: "2022-01-01T00:00:00Z" },
      { product: "nba", nft_id: "1", price_usd: 4.25, completed_at: "2021-01-01T00:00:00Z" },
    ], error: null } })
    const r = await attachSaleCosts(c, "0xme", [sell()])
    expect((r.events[0] as { cost?: unknown }).cost).toMatchObject({ kind: "paid", usd: 4.25 })
    const f = c.calls.find((x) => x.table === "atlas_wallet_purchases")!.filters
    expect(f).toContainEqual(["eq", "wallet", "0xme"])
    expect(f).toContainEqual(["in", "product", ["nba"]])
  })
  it("a transfer is not claimed while a purchase source is unread", async () => {
    const t = { data: [{ nft_id: "1", collection_id: TS, kind: "T", price_usd: null, occurred_at: "2026-01-01T00:00:00Z" }], error: null }
    const ok = await attachSaleCosts(client({ wallet_chain_history: t }), "0xme", [sell()])
    expect((ok.events[0] as { cost?: { kind: string } }).cost?.kind).toBe("transfer")
    const bad = await attachSaleCosts(client({ wallet_chain_history: t, atlas_wallet_purchases: FAIL }), "0xme", [sell()])
    expect(bad.failed).toBe(true)
    expect(bad.events[0]).not.toHaveProperty("cost")
  })
  it("prices sold packs from the pack history, and skips them when told to", async () => {
    const pack = { kind: "pack_sell", occurred_at: SOLD, collection_id: TS, pack_nft_id: "9", amount_usd: 39.97 }
    const packs = { data: { packs: [{ pack_nft_id: "9", collection_id: TS, buy_usd: 9, buy_price_source: "retail" }] }, error: null }
    const c = client({}, packs)
    const r = await attachSaleCosts(c, "0xme", [pack])
    expect(saleProfit(r.events[0] as never)).toBe(30.97)
    expect(c.rpcs).toHaveLength(1)
    const off = client({}, packs)
    expect((await attachSaleCosts(off, "0xme", [pack], { packs: false })).events[0]).not.toHaveProperty("cost")
    expect(off.rpcs).toHaveLength(0)
  })
  it("asks for the packs by id, 100 at a time, so an old sale is found like a new one", async () => {
    const c = client({}, { data: { packs: [{ pack_nft_id: "249", collection_id: TS, buy_usd: 9, buy_price_source: "retail" }] }, error: null })
    const r = await attachSaleCosts(c, "0xme", Array.from({ length: 250 }, (_, i) => ({ kind: "pack_sell", occurred_at: SOLD, collection_id: TS, pack_nft_id: String(i) })))
    const asked = c.rpcs.map((x) => (x as [string, { p_wallet: string; p_status: string; p_limit: number; p_pack_ids: string[] }])[1])
    expect(asked.map((a) => a.p_pack_ids.length)).toEqual([100, 100, 50])
    expect(asked.every((a) => a.p_wallet === "0xme" && a.p_status === "sold_any" && a.p_limit >= a.p_pack_ids.length)).toBe(true)
    expect((r.events[249] as { cost?: { usd: number } }).cost?.usd).toBe(9)
    // read, and not there: this one really is not on file
    expect((r.events[0] as { cost?: { kind: string } }).cost?.kind).toBe("unknown")
    expect(r.failed).toBe(false)
  })
  it("an answer with no pack list is a failure, not packs that are missing", async () => {
    const r = await attachSaleCosts(client({}, { data: { error: "wallet required" }, error: null }), "0xme", [{ kind: "pack_sell", occurred_at: SOLD, collection_id: TS, pack_nft_id: "9" }])
    expect(r.failed).toBe(true)
    expect(r.events[0]).not.toHaveProperty("cost")
  })
  it("a failed pack read is a failure, not an unknown cost", async () => {
    const r = await attachSaleCosts(client({}, FAIL), "0xme", [{ kind: "pack_sell", occurred_at: SOLD, collection_id: TS, pack_nft_id: "9" }])
    expect(r.failed).toBe(true)
    expect(r.events[0]).not.toHaveProperty("cost")
  })
})
