import { describe, it, expect } from "vitest"
import { backfillPackSaleProducts, packCollectionOf, PACK_COLLECTION_UNKNOWN } from "@/lib/candy/pack-sale-products"
import type { CoreChainAsset } from "@/lib/chains/solana/core-chain"
import type { DasAsset } from "@/lib/chains/solana/das"

// lib/candy/pack-sale-products.ts — which Candy product a recorded pack sale belongs to (2026-12-06).
// candy_pack_sales held every product's pack sales with no product on the row; the Base pack page published
// a Batman comic pack as its own last sale.

const COLL_A = "YTAPbbkLY6cqskMCtBfQXtN1x1a8smiKiM99svzQAvX"
const COLL_B = "G5c6svnCG5c6svnCG5c6svnCG5c6svnCG5c6svnCG5c6"
const asset = (id: string, collection: string | null): CoreChainAsset => ({ id, owner: "o", collection, name: "n", uri: "u" })

type Update = { value: unknown; mints: string[]; onlyNull: boolean }
function db(opts: { pending: string[]; readError?: string; updateError?: string }) {
  const updates: Update[] = []
  const reads: Array<{ nullOnly: boolean; limit: number }> = []
  return {
    updates,
    reads,
    from: () => ({
      select: () => {
        const q = { nullOnly: false, limit: 0 }
        const b = {
          is: (c: string, v: unknown) => { if (c === "pack_collection" && v === null) q.nullOnly = true; return b },
          order: () => b,
          limit: async (n: number) => { q.limit = n; reads.push(q); return opts.readError ? { data: null, error: { message: opts.readError } } : { data: opts.pending.map((token_mint) => ({ token_mint })), error: null } },
        }
        return b
      },
      update: (patch: { pack_collection: unknown }) => {
        const u: Update = { value: patch.pack_collection, mints: [], onlyNull: false }
        const b = {
          in: (_c: string, mints: string[]) => { u.mints = mints; return b },
          is: (c: string, v: unknown) => { if (c === "pack_collection" && v === null) u.onlyNull = true; return b },
          select: async () => { updates.push(u); return opts.updateError ? { data: null, error: { message: opts.updateError } } : { data: u.mints.map((token_mint) => ({ token_mint })), error: null } },
        }
        return b
      },
    }),
  }
}

describe("packCollectionOf", () => {
  it("reads the asset's own collection, and null when it carries none", () => {
    expect(packCollectionOf({ id: "x", grouping: [{ group_key: "collection", group_value: COLL_A }] } as DasAsset)).toBe(COLL_A)
    expect(packCollectionOf({ id: "x" } as DasAsset)).toBeNull()
    expect(packCollectionOf({ id: "x", grouping: [{ group_key: "collection", group_value: "" }] } as DasAsset)).toBeNull()
    expect(packCollectionOf(null)).toBeNull()
  })
})

describe("backfillPackSaleProducts", () => {
  it("attributes each token to its collection, one update per product, only over rows still NULL", async () => {
    const d = db({ pending: ["m1", "m1", "m2", "m3"] })
    const r = await backfillPackSaleProducts(d, { fetchById: async (ids) => new Map(ids.map((id) => [id, asset(id, id === "m3" ? COLL_B : COLL_A)])) })
    expect(r).toEqual({ asked: 3, attributed: 3, unknown: 0, rows_updated: 3, error: null })
    expect(d.reads[0].nullOnly).toBe(true)
    expect(d.updates.map((u) => [u.value, u.mints, u.onlyNull])).toEqual([[COLL_A, ["m1", "m2"], true], [COLL_B, ["m3"], true]])
  })

  it("a token with no account any more is stamped unknown, so it is not asked again", async () => {
    const d = db({ pending: ["gone", "live"] })
    const r = await backfillPackSaleProducts(d, { fetchById: async () => new Map<string, CoreChainAsset | null>([["gone", null], ["live", asset("live", COLL_A)]]) })
    expect(r).toMatchObject({ attributed: 1, unknown: 1 })
    expect(d.updates.find((u) => u.value === PACK_COLLECTION_UNKNOWN)?.mints).toEqual(["gone"])
  })

  it("a FAILED chain read stamps nothing — never unknown out of an error", async () => {
    const d = db({ pending: ["m1"] })
    const r = await backfillPackSaleProducts(d, { fetchById: async () => { throw new Error("chain getMultipleAccounts HTTP 429") } })
    expect(d.updates).toEqual([])
    expect(r).toMatchObject({ asked: 1, attributed: 0, unknown: 0, rows_updated: 0 })
    expect(r.error).toMatch(/HTTP 429/)
  })

  it("a token missing from the answer is left for the next run", async () => {
    const d = db({ pending: ["m1", "m2"] })
    const r = await backfillPackSaleProducts(d, { fetchById: async () => new Map([["m1", asset("m1", COLL_A)]]) })
    expect(d.updates.flatMap((u) => u.mints)).toEqual(["m1"])
    expect(r.unknown).toBe(0)
  })

  it("asks at most 100 tokens a run, and nothing when none is pending", async () => {
    const d = db({ pending: Array.from({ length: 250 }, (_, i) => `m${i}`) })
    let asked = 0
    await backfillPackSaleProducts(d, { fetchById: async (ids) => { asked = ids.length; return new Map(ids.map((id) => [id, asset(id, COLL_A)])) } })
    expect(asked).toBe(100)
    const e = db({ pending: [] })
    let called = false
    const r = await backfillPackSaleProducts(e, { fetchById: async () => { called = true; return new Map() } })
    expect(called).toBe(false)
    expect(r).toEqual({ asked: 0, attributed: 0, unknown: 0, rows_updated: 0, error: null })
  })

  it("reports a read or write error instead of throwing (the lane it rides must not fail on it)", async () => {
    expect((await backfillPackSaleProducts(db({ pending: [], readError: "boom" }))).error).toMatch(/read: boom/)
    const r = await backfillPackSaleProducts(db({ pending: ["m1"], updateError: "denied" }), { fetchById: async (ids) => new Map(ids.map((id) => [id, asset(id, COLL_A)])) })
    expect(r.error).toMatch(/update: denied/)
    expect(r.rows_updated).toBe(0)
  })
})
