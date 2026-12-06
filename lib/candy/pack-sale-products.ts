// lib/candy/pack-sale-products.ts
//
// Which Candy PRODUCT a recorded pack sale belongs to (2026-12-06).
//
// candy_pack_sales is filled by two sales indexers with every asset whose metadata says Item Type = Pack,
// in any of Candy's ~400 collections. Until 12-06 it carried no product, and /candy-mlb/packs — the 2026
// Base Series pack — published all of it as that pack's sales (its "last sale" was a Batman comic pack).
// `pack_collection` is the pack asset's own Core collection address; candy_collections names it.
//
//   - new rows: the writers pass packCollectionOf(asset) (they already hold the asset).
//   - old rows: backfillPackSaleProducts reads up to 100 unattributed tokens a run from the chain in one
//     getMultipleAccounts call. A token with no account any more (burned) is stamped PACK_COLLECTION_UNKNOWN
//     so it is not asked again; a FAILED read stamps nothing.

import { fetchCoreAssetsById } from "@/lib/chains/solana/core-chain"
import type { DasAsset } from "@/lib/chains/solana/das"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Stamped on a sale whose token no longer has a Core account: its product cannot be read. Joins nothing. */
export const PACK_COLLECTION_UNKNOWN = "unknown"

const BACKFILL_BATCH = 100

/** The Core collection a pack asset belongs to, or null when the asset does not say. */
export function packCollectionOf(asset: DasAsset | null | undefined): string | null {
  const v = asset?.grouping?.find((g) => g.group_key === "collection")?.group_value
  return typeof v === "string" && v.length >= 32 ? v : null
}

export interface PackSaleProductBackfill {
  /** unattributed tokens asked this run */
  asked: number
  attributed: number
  unknown: number
  rows_updated: number
  error: string | null
}

export async function backfillPackSaleProducts(
  db: Db,
  opts: { limit?: number; fetchById?: typeof fetchCoreAssetsById } = {},
): Promise<PackSaleProductBackfill> {
  const r: PackSaleProductBackfill = { asked: 0, attributed: 0, unknown: 0, rows_updated: 0, error: null }
  const limit = Math.min(opts.limit ?? BACKFILL_BATCH, BACKFILL_BATCH)
  try {
    const { data, error } = await db
      .from("candy_pack_sales")
      .select("token_mint")
      .is("pack_collection", null)
      .order("token_mint", { ascending: true })
      .limit(limit * 3)
    if (error) throw new Error(`candy_pack_sales read: ${error.message}`)
    const mints = [...new Set(((data ?? []) as Array<{ token_mint: string }>).map((x) => x.token_mint))].slice(0, limit)
    r.asked = mints.length
    if (mints.length === 0) return r
    const assets = await (opts.fetchById ?? fetchCoreAssetsById)(mints)
    const byValue = new Map<string, string[]>()
    for (const m of mints) {
      // Not in the answer at all = not read; leave it for the next run.
      if (!assets.has(m)) continue
      const coll = assets.get(m)?.collection ?? null
      const value = coll ?? PACK_COLLECTION_UNKNOWN
      if (coll) r.attributed++
      else r.unknown++
      byValue.set(value, [...(byValue.get(value) ?? []), m])
    }
    for (const [value, group] of byValue) {
      const { data: upd, error: ue } = await db
        .from("candy_pack_sales")
        .update({ pack_collection: value })
        .in("token_mint", group)
        .is("pack_collection", null)
        .select("token_mint")
      if (ue) throw new Error(`candy_pack_sales update: ${ue.message}`)
      r.rows_updated += (upd ?? []).length
    }
  } catch (e) {
    r.error = (e instanceof Error ? e.message : String(e)).slice(0, 300)
  }
  return r
}
