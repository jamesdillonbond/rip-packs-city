import { describe, it, expect } from "vitest"
import { isPackListing, syncProductPackAsks } from "@/lib/candy/product-pack-asks"

// lib/candy/product-pack-asks.ts — a Magic Eden pack ask is an ask only while the chain shows the pack in
// Magic Eden's escrow. "ME serves it" is not evidence: 14 of 16 on one product and 19 of 19 Base pack asks
// were leftovers on 2026-12-06.
const ESCROW = "1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix"
const pack = (pda: string, mint: string, price = 0.4, seller: string | null = "S") => ({ pdaAddress: pda, tokenMint: mint, price, seller, token: { attributes: [{ trait_type: "Item Type", value: "Pack" }] } })
const asset = (id: string, owner: string, collection = "COL") => ({ id, owner, collection, name: "p", uri: "" })

function harness(chain: Record<string, any>, opts: { chainError?: Error; writeError?: { message: string } } = {}) {
  const rpcs: any[] = []
  const chainCalls: string[][] = []
  return {
    rpcs, chainCalls,
    db: { rpc: async (name: string, args: any) => { rpcs.push({ name, args }); return { data: null, error: opts.writeError ?? null } } },
    fetchAssetsById: async (ids: string[]) => {
      chainCalls.push(ids)
      if (opts.chainError) throw opts.chainError
      return new Map(ids.map((id) => [id, chain[id] ?? null]))
    },
  }
}

describe("isPackListing", () => {
  it("is the Item Type = Pack trait, case-insensitively, and nothing else", () => {
    expect(isPackListing(pack("a", "b"))).toBe(true)
    expect(isPackListing({ token: { attributes: [{ trait_type: "Item Type", value: " pack " }] } })).toBe(true)
    expect(isPackListing({ token: { attributes: [{ trait_type: "Item Type", value: "Collectible" }] } })).toBe(false)
    expect(isPackListing({ token: { attributes: [{ trait_type: "Set", value: "Super Power Packs" }] } })).toBe(false)
    expect(isPackListing({})).toBe(false)
  })
})

describe("syncProductPackAsks", () => {
  it("writes only escrow-held packs of THIS collection; a moved, seller-held, foreign or burned pack is not an ask", async () => {
    const h = harness({
      PK1: asset("PK1", ESCROW),
      PK2: asset("PK2", "SOME_OTHER_WALLET"),
      PK3: asset("PK3", "S"),
      PK5: asset("PK5", ESCROW, "OTHER_COLLECTION"),
    })
    const r = await syncProductPackAsks(h.db, {
      address: "COL", solRate: 150, seenAt: "2026-12-07T02:00:00.000Z", fetchAssetsById: h.fetchAssetsById as any,
      asks: [pack("K1", "PK1", 0.4, "SELLER"), pack("K2", "PK2"), pack("K3", "PK3"), pack("K4", "PK4"), pack("K5", "PK5")],
    })
    expect(r).toEqual({ seen: 5, live: 1 })
    expect(h.rpcs).toEqual([{ name: "candy_sync_product_pack_asks", args: { p_pack_collection: "COL", p_seen_at: "2026-12-07T02:00:00.000Z", p_rows: [{ pda_address: "K1", token_mint: "PK1", seller: "SELLER", price_sol: 0.4, price_usd: 60 }] } }])
  })

  it("no ask at all still syncs (empty rows retire what stood and stamp the product) with no chain call", async () => {
    const h = harness({})
    expect(await syncProductPackAsks(h.db, { address: "COL", asks: [], solRate: 150, seenAt: "t", fetchAssetsById: h.fetchAssetsById as any })).toEqual({ seen: 0, live: 0 })
    expect(h.chainCalls).toEqual([])
    expect(h.rpcs[0].args.p_rows).toEqual([])
  })

  it("an unknown SOL rate leaves price_usd NULL, never 0", async () => {
    const h = harness({ PK1: asset("PK1", ESCROW) })
    await syncProductPackAsks(h.db, { address: "COL", asks: [pack("K1", "PK1")], solRate: null, seenAt: "t", fetchAssetsById: h.fetchAssetsById as any })
    expect(h.rpcs[0].args.p_rows[0].price_usd).toBeNull()
  })

  it("a duplicated pda is offered once; an ask with no price, mint or pda is dropped", async () => {
    const h = harness({ PK1: asset("PK1", ESCROW) })
    await syncProductPackAsks(h.db, { address: "COL", solRate: 150, seenAt: "t", fetchAssetsById: h.fetchAssetsById as any,
      asks: [pack("K1", "PK1"), pack("K1", "PK1"), { ...pack("K9", "PK1"), price: 0 }, { ...pack("", "PK1") }, { ...pack("K8", "") }] })
    expect(h.rpcs[0].args.p_rows.map((r: any) => r.pda_address)).toEqual(["K1"])
  })

  it("reads the chain 100 ids a call", async () => {
    const chain: Record<string, any> = {}
    const asks = Array.from({ length: 150 }, (_, i) => { chain[`M${i}`] = asset(`M${i}`, ESCROW); return pack(`P${i}`, `M${i}`) })
    const h = harness(chain)
    const r = await syncProductPackAsks(h.db, { address: "COL", asks, solRate: 150, seenAt: "t", fetchAssetsById: h.fetchAssetsById as any })
    expect(h.chainCalls.map((c) => c.length)).toEqual([100, 50])
    expect(r.live).toBe(150)
  })

  it("a failed chain read throws and writes NOTHING (no sync call: nothing retired, no stamp)", async () => {
    const h = harness({}, { chainError: new Error("chain getMultipleAccounts HTTP 429") })
    await expect(syncProductPackAsks(h.db, { address: "COL", asks: [pack("K1", "PK1")], solRate: 150, seenAt: "t", fetchAssetsById: h.fetchAssetsById as any }))
      .rejects.toThrow(/pack asks chain read: chain getMultipleAccounts HTTP 429/)
    expect(h.rpcs).toEqual([])
  })

  it("a failed write throws", async () => {
    const h = harness({ PK1: asset("PK1", ESCROW) }, { writeError: { message: "boom" } })
    await expect(syncProductPackAsks(h.db, { address: "COL", asks: [pack("K1", "PK1")], solRate: 150, seenAt: "t", fetchAssetsById: h.fetchAssetsById as any }))
      .rejects.toThrow(/pack asks write: boom/)
  })
})
