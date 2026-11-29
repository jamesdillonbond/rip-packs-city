import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cdc, cdcEvent } from "./helpers/flow-cdc-fixture"

// The I/O half of lib/flow-items/ingest.ts (2026-11-28), with the chain mocked. Its header
// states the honesty rules these tests hold:
//   * a failed event window is never an empty one: scanSales reports the FIRST failed
//     window so the caller holds its cursor there;
//   * a sale whose price is not certain, or is paid in a non-$1 vault, is NOT written, and
//     every drop is counted by reason;
//   * traits *_at_sale are NULL unless read from the buyer in this run;
//   * a write error THROWS, so a failed write is never a logged success.

const chain = vi.hoisted(() => ({ fetchEventRange: vi.fn(), fetchTxEvents: vi.fn(), readFromHolders: vi.fn() }))
const v1 = vi.hoisted(() => ({ attributeV1MultiSalePrices: vi.fn() }))
vi.mock("@/lib/flow-items/chain", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/chain")>()), ...chain }))
vi.mock("@/lib/chains/flow/dapper-v1-tx-decode", () => v1)

import { OFFER_COMPLETED, V1_COMPLETED, V2_COMPLETED, resolveSales, scanSales, writeIngest, type Candidate } from "@/lib/flow-items/ingest"
import { FLOW_ITEM_TYPES, MFL_PUBLISHER_WALLETS } from "@/lib/flow-items/registry"

const PLAYER = FLOW_ITEM_TYPES.find((t) => t.kind === "player")!
const BALLER = FLOW_ITEM_TYPES.find((t) => t.kind === "baller")!
const DUC = "A.ead892083b3e2c6c.DapperUtilityCoin.Vault"
const FUT = "A.ead892083b3e2c6c.FlowUtilityToken.Vault"
const PUBLISHER = [...MFL_PUBLISHER_WALLETS][0]
const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64")

function saleEvent(fields: Record<string, unknown>) {
  return { type: "x", transaction_id: "tx1", event_index: 0, payload: enc(cdcEvent("E", fields)) }
}
const block = (events: unknown[]) => ({ block_id: "b", block_height: "100", block_timestamp: "2026-11-28T10:00:00Z", events })

beforeEach(() => {
  Object.values(chain).forEach((f) => f.mockReset())
  v1.attributeV1MultiSalePrices.mockReset()
  // scanSales backs off 400 ms × 2^attempt between retries; run the waits immediately.
  vi.stubGlobal("setTimeout", (fn: () => void) => {
    fn()
    return 0
  })
})
afterEach(() => vi.unstubAllGlobals())

describe("scanSales", () => {
  it("keeps purchased item-type sales and counts everything it skips", async () => {
    chain.fetchEventRange.mockImplementation(async (event: string) => {
      if (event !== V2_COMPLETED) return []
      return [
        block([
          saleEvent({ nftType: cdc.nftType(PLAYER.nftTypeId), purchased: cdc.bool(true), nftID: cdc.uint64(42), salePrice: cdc.ufix64("12.50"), salePaymentVaultType: cdc.nftType(DUC) }),
          saleEvent({ nftType: cdc.nftType("A.0b2a3299cc857e29.TopShot.NFT"), purchased: cdc.bool(true), nftID: cdc.uint64(1) }),
          saleEvent({ nftType: cdc.nftType(PLAYER.nftTypeId), purchased: cdc.bool(false), nftID: cdc.uint64(2) }),
          { type: "x", transaction_id: "t", event_index: 1, payload: "not-base64-json" },
        ]),
      ]
    })
    const r = await scanSales(1, 250)
    expect(r.firstFailed).toBeNull()
    expect(r.counts).toEqual({ windows: 3, events_seen: 4, not_item_type: 1, not_purchased: 1 })
    expect(r.candidates).toEqual([
      { venue: "dapper_storefront_v2", type: PLAYER, nftId: "42", txId: "tx1", height: 100, soldAt: "2026-11-28T10:00:00.000Z", eventPrice: 12.5, eventVault: DUC },
    ])
  })

  it("reports the FIRST failed window (so the cursor holds there) after retries, never an empty window", async () => {
    chain.fetchEventRange.mockImplementation(async (_e: string, start: number) => {
      if (start >= 251) throw new Error(`HTTP 429 at ${start}`)
      return []
    })
    const r = await scanSales(1, 750, 1)
    expect(r.firstFailed).toBe(251)
    expect(r.firstError).toMatch(/HTTP 429 at 251/)
    // 4 attempts on each failing window (2 windows × 3 events), 1 on each good one (3)
    expect(chain.fetchEventRange).toHaveBeenCalledTimes(3 + 6 * 4)
  })

  it("a window that fails once and then reads is not reported as failed", async () => {
    let n = 0
    chain.fetchEventRange.mockImplementation(async () => {
      if (n++ === 0) throw new Error("blip")
      return []
    })
    expect((await scanSales(1, 10, 1)).firstFailed).toBeNull()
  })
})

const cand = (over: Partial<Candidate>): Candidate => ({
  venue: "dapper_storefront_v2",
  type: PLAYER,
  nftId: "42",
  txId: "tx1",
  height: 100,
  soldAt: "2026-11-28T10:00:00.000Z",
  eventPrice: 12.345,
  eventVault: DUC,
  ...over,
})
const nftEv = (kind: "Withdrawn" | "Deposited", typeId: string, id: string, addr: string) => ({
  type: `A.1d7e57aa55817448.NonFungibleToken.${kind}`,
  event_index: 0,
  payload: enc(cdcEvent("E", { id: cdc.uint64(id), type: cdc.string(typeId), [kind === "Withdrawn" ? "from" : "to"]: cdc.string(addr) })),
})
const ftWithdrawn = (amount: string, vault: string) => ({
  type: "A.f233dcee88fe0abe.FungibleToken.Withdrawn",
  event_index: 0,
  payload: enc(cdcEvent("E", { amount: cdc.ufix64(amount), type: cdc.string(vault) })),
})

describe("resolveSales", () => {
  it("writes a certain v2 sale with buyer-read traits and marks a publisher sale primary", async () => {
    chain.fetchTxEvents.mockResolvedValue([nftEv("Withdrawn", PLAYER.nftTypeId, "42", PUBLISHER), nftEv("Deposited", PLAYER.nftTypeId, "42", "0x00000000000000bb")])
    chain.readFromHolders.mockResolvedValue([{ id: "42", found: true, name: "P", img: "i", traits: { overall: "84", positions: "ST", division: "2" }, extra: {} }])
    const r = await resolveSales([cand({})], "NOW")
    expect(r.sales).toHaveLength(1)
    expect(r.sales[0]).toMatchObject({ price_usd: 12.35, is_primary: true, seller_address: PUBLISHER, buyer_address: "0x00000000000000bb", overall_at_sale: 84, positions_at_sale: ["ST"], traits_source: "buyer_read_at_ingest" })
    expect(r.items[0]).toMatchObject({ nft_id: 42, holder_address: "0x00000000000000bb", traits_read_at: "NOW" })
  })

  it("drops and COUNTS: a failed tx read, a non-USD vault, an uncertain v1 price, a missing price", async () => {
    chain.fetchTxEvents.mockImplementation(async (tx: string) => (tx === "bad" ? null : [ftWithdrawn("5.00", FUT)]))
    v1.attributeV1MultiSalePrices.mockReturnValue({ ok: true, perNft: new Map([["7", { priceCertain: false, priceDuc: 3 }]]) })
    chain.readFromHolders.mockResolvedValue([])
    const r = await resolveSales(
      [
        cand({ txId: "bad" }),
        cand({ txId: "t2", eventVault: FUT }),
        cand({ txId: "t3", venue: "dapper_storefront_v1", nftId: "7", eventPrice: null, eventVault: null }),
        cand({ txId: "t4", venue: "dapper_offers_v2", eventPrice: 5 }),
        cand({ txId: "t5", eventPrice: null }),
      ],
      "NOW",
    )
    expect(r.sales).toEqual([])
    expect(r.counts).toMatchObject({ tx_read_failed: 1, non_usd_vault: 2, price_uncertain: 2 })
  })

  it("retries a tx read before dropping it, and reports the LOWEST block of a sale it still had to drop (2026-11-28)", async () => {
    let tries = 0
    chain.fetchTxEvents.mockImplementation(async (tx: string) => {
      if (tx === "flaky") return ++tries < 3 ? null : [ftWithdrawn("5.00", DUC)]
      return tx === "gone" ? null : [ftWithdrawn("5.00", DUC)]
    })
    chain.readFromHolders.mockResolvedValue([])
    const r = await resolveSales(
      [
        cand({ txId: "flaky", venue: "dapper_offers_v2", eventPrice: 5, height: 300 }),
        cand({ txId: "gone", venue: "dapper_offers_v2", eventPrice: 5, height: 250 }),
        cand({ txId: "gone2", venue: "dapper_offers_v2", eventPrice: 5, height: 400 }),
      ].map((c, i) => (i === 2 ? { ...c, txId: "gone" } : c)),
      "NOW",
    )
    expect(tries).toBe(3)
    expect(r.sales).toHaveLength(1)
    expect(r.counts.tx_read_failed).toBe(2)
    expect(r.firstTxFailedHeight).toBe(250)
    // A clean run reports none.
    chain.fetchTxEvents.mockResolvedValue([ftWithdrawn("5.00", DUC)])
    const ok = await resolveSales([cand({ txId: "t9", venue: "dapper_offers_v2", eventPrice: 5 })], "NOW")
    expect(ok.firstTxFailedHeight).toBeNull()
  })

  it("an OffersV2 sale is priced only when a $1 vault paid exactly the offer amount", async () => {
    chain.fetchTxEvents.mockResolvedValue([ftWithdrawn("5.00", DUC)])
    chain.readFromHolders.mockResolvedValue([])
    const r = await resolveSales([cand({ venue: "dapper_offers_v2", eventPrice: 5, eventVault: null })], "NOW")
    expect(r.sales).toHaveLength(1)
    // No buyer in the tx → no holder read → traits stay NULL, never a default.
    expect(r.sales[0]).toMatchObject({ price_usd: 5, buyer_address: null, overall_at_sale: null, traits_source: null })
    expect(chain.readFromHolders).not.toHaveBeenCalled()
  })

  it("prices a certain v1 sale from the decoder, preferring its parties", async () => {
    chain.fetchTxEvents.mockResolvedValue([])
    v1.attributeV1MultiSalePrices.mockReturnValue({ ok: true, perNft: new Map([["7", { priceCertain: true, priceDuc: 9.999, seller: "0x00000000000000aa", buyer: "0x00000000000000cc" }]]) })
    chain.readFromHolders.mockRejectedValue(new Error("script 500"))
    const r = await resolveSales([cand({ venue: "dapper_storefront_v1", nftId: "7", eventPrice: null, eventVault: null })], "NOW")
    expect(r.sales[0]).toMatchObject({ price_usd: 10, seller_address: "0x00000000000000aa", buyer_address: "0x00000000000000cc", traits_source: null })
    // A failed holder read is counted, and writes no item row.
    expect(r.counts.holder_read_failed).toBe(1)
    expect(r.items).toEqual([])
  })

  it("a Gaia sale counts as BALLERZ only when its set is read as 1-3", async () => {
    chain.fetchTxEvents.mockResolvedValue([nftEv("Deposited", BALLER.nftTypeId, "42", "0x00000000000000bb")])
    chain.readFromHolders.mockResolvedValue([{ id: "42", found: true, traits: {}, extra: { setID: 9 } }])
    const r = await resolveSales([cand({ type: BALLER })], "NOW")
    expect(r.sales).toEqual([])
    expect(r.counts.not_ballerz_set).toBe(1)
  })

  it("a buyer who no longer holds it is counted, and the sale is kept without traits", async () => {
    chain.fetchTxEvents.mockResolvedValue([nftEv("Deposited", PLAYER.nftTypeId, "42", "0x00000000000000bb")])
    chain.readFromHolders.mockResolvedValue([{ id: "42", found: false }])
    const r = await resolveSales([cand({})], "NOW")
    expect(r.counts.holder_not_found).toBe(1)
    expect(r.sales[0]).toMatchObject({ overall_at_sale: null, traits_source: null })
    expect(r.items).toEqual([])
  })
})

describe("writeIngest — a write error THROWS", () => {
  const fakeDb = (results: Array<{ data: unknown; error: { message: string } | null }>) => {
    const calls: string[] = []
    return {
      calls,
      from: (t: string) => ({
        upsert: () => ({
          select: async () => {
            calls.push(t)
            return results.shift()!
          },
        }),
      }),
    }
  }

  it("counts rows newly written, ignoring duplicates", async () => {
    const db = fakeDb([{ data: [{ id: 1 }], error: null }, { data: [{ nft_id: 1 }, { nft_id: 2 }], error: null }])
    const sale = { transaction_hash: "h" } as never
    const item = { nft_id: 1 } as never
    await expect(writeIngest(db, [sale, sale], [item])).resolves.toEqual({ written: 1, itemsWritten: 2 })
    expect(db.calls).toEqual(["flow_item_sales", "flow_items"])
  })

  it("throws on a sales write error and on an items write error", async () => {
    await expect(writeIngest(fakeDb([{ data: null, error: { message: "duplicate key" } }]), [{} as never], [])).rejects.toThrow(/flow_item_sales write: duplicate key/)
    await expect(writeIngest(fakeDb([{ data: null, error: { message: "fk" } }]), [], [{} as never])).rejects.toThrow(/flow_items write: fk/)
  })

  it("nothing to write is zero rows and no call", async () => {
    const db = fakeDb([])
    await expect(writeIngest(db, [], [])).resolves.toEqual({ written: 0, itemsWritten: 0 })
    expect(db.calls).toEqual([])
  })
})

it("scans exactly the three Dapper sale events", () => {
  expect([V1_COMPLETED, V2_COMPLETED, OFFER_COMPLETED].every((e) => /^A\.[0-9a-f]+\./.test(e))).toBe(true)
})
