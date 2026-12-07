// lib/candy/product-pack-asks.ts
//
// Confirmed asks for the sealed packs of a Candy product other than the 2026 Base Series pack
// (2026-12-06). The Base pack has its own registry and book (candy_packs / candy_pack_listings →
// candy_pack_market); these go to candy_product_pack_listings, keyed by the product's Core collection.
//
// ⚠ "Magic Eden serves the ask" is NOT evidence the ask stands. A live Magic Eden ask holds its
// asset in Magic Eden's listing escrow (lib/chains/solana/escrow.ts). ME keeps serving asks whose
// asset left the seller in Candy's October wallet migration — measured 12-06 ~5:40 PM PT: 14 of 16
// pack asks on Action Comics #23 and 19 of 19 on the Base pack sat in a wallet that is neither the
// seller nor the escrow. So the chain is asked, and only an escrow-held pack of THIS collection is
// an ask.
//
// One call judges one product from ONE COMPLETE read of its book: the caller passes every pack ask
// that read returned (possibly none). The sync writes the live ones, retires what it did not
// confirm and stamps the product as judged — in one transaction (candy_sync_product_pack_asks).
// A failed chain read or write throws: nothing is written or retired and the product keeps its
// last judged state and its old stamp.

import { MAGIC_EDEN_SOLANA_ESCROW } from "@/lib/chains/solana/escrow"
import { fetchCoreAssetsById, type CoreChainAsset } from "@/lib/chains/solana/core-chain"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Reads Core assets by id from the chain (≤100 a call); null = no such asset; throws on a failed read. */
export type FetchAssetsById = (ids: string[]) => Promise<Map<string, CoreChainAsset | null>>

export interface PackAskListing {
  pdaAddress?: string
  tokenMint?: string
  seller?: string | null
  price?: number
  token?: { attributes?: Array<{ trait_type?: string; value?: unknown }> }
}

/** Candy stamps every asset with an "Item Type" trait; a sealed pack's is "Pack". */
export function isPackListing(l: PackAskListing): boolean {
  return (l.token?.attributes ?? []).some((a) => a?.trait_type === "Item Type" && /^pack$/i.test(String(a?.value ?? "").trim()))
}

export async function syncProductPackAsks(
  db: Db,
  opts: {
    /** The product's Core collection address (candy_collections.address). */
    address: string
    /** Every pack ask one complete read of the product's book returned. */
    asks: PackAskListing[]
    solRate: number | null
    seenAt: string
    fetchAssetsById?: FetchAssetsById
  },
): Promise<{ seen: number; live: number }> {
  const fetchById: FetchAssetsById = opts.fetchAssetsById ?? ((ids) => fetchCoreAssetsById(ids))
  const byPda = new Map<string, PackAskListing>()
  for (const l of opts.asks) {
    if (!l.pdaAddress || !l.tokenMint || typeof l.price !== "number" || !(l.price > 0)) continue
    if (!byPda.has(l.pdaAddress)) byPda.set(l.pdaAddress, l)
  }
  const mints = [...new Set([...byPda.values()].map((l) => l.tokenMint as string))]
  const onChain = new Map<string, CoreChainAsset | null>()
  try {
    for (let i = 0; i < mints.length; i += 100) {
      for (const [id, a] of await fetchById(mints.slice(i, i + 100))) onChain.set(id, a)
    }
  } catch (e) {
    throw new Error(`pack asks chain read: ${e instanceof Error ? e.message : String(e)}`)
  }
  const live = [...byPda.values()].filter((l) => {
    const a = onChain.get(l.tokenMint as string)
    return !!a && a.owner === MAGIC_EDEN_SOLANA_ESCROW && a.collection === opts.address
  })
  const { error } = await db.rpc("candy_sync_product_pack_asks", {
    p_pack_collection: opts.address,
    p_rows: live.map((l) => ({
      pda_address: l.pdaAddress,
      token_mint: l.tokenMint,
      seller: l.seller ?? null,
      price_sol: l.price,
      // The LISTED price, as the Base pack's asks are: a pack ask is only compared with pack sales.
      price_usd: opts.solRate != null ? Number(((l.price as number) * opts.solRate).toFixed(2)) : null,
    })),
    p_seen_at: opts.seenAt,
  })
  if (error) throw new Error(`pack asks write: ${error.message}`)
  return { seen: byPda.size, live: live.length }
}
