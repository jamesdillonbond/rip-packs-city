// lib/candy/magic-eden-card-ask-chain.ts
//
// Is a Magic Eden CARD ask live? Ask the chain, in the same sweep that reads the ask (2026-12-09).
//
// A live Magic Eden ask holds its card in Magic Eden's listing escrow (lib/chains/solana/escrow.ts).
// Magic Eden keeps serving asks whose card left the seller in Candy's October wallet migration, and
// RPC retired those only once a census walk that ran AFTER the ask was first seen showed another
// holder (candy_retire_listings_owner_moved) — up to a full census lap later (~8 h), and never for a
// holding the census does not re-write. Measured 2026-12-09 ~10:40 PM PT: of 2,019 active Magic Eden
// card asks, the census put 74 in a wallet that is neither the seller nor the escrow; the chain
// (getMultipleAccounts) put 69 of those 74 outside the escrow — 34 of them were the edition's
// published confirmed floor — and 5 in the escrow (the census copy was the stale one there).
//
// The rule, deliberately one-sided:
//   - a decoded Metaplex Core asset whose owner IS the escrow  → live (this also lifts a wrong
//     owner-moved mark: the caller writes it active again);
//   - a decoded Core asset whose owner is ANY other wallet      → dead: not written, and marked;
//   - null (no account, burned, or not a Core asset — Candy's older collections may not be Core)
//     → unknown: the ask is treated exactly as before this rule;
//   - a failed read → nothing is judged; every ask is treated exactly as before, and the error is
//     returned for the run's report (never "no dead asks").
//
// OpenSea asks are NOT judged here: an OpenSea ask escrows the card in its own ListState account,
// and its lane already confirms that (lib/candy/opensea-chain-listings.ts).

import { MAGIC_EDEN_SOLANA_ESCROW } from "@/lib/chains/solana/escrow"
import { fetchCoreAssetsById, type CoreChainAsset } from "@/lib/chains/solana/core-chain"

/** Reads Core assets by id from the chain (≤100 a call); null = no decodable Core asset; throws on a failed read. */
export type FetchCardAssetsById = (ids: string[]) => Promise<Map<string, CoreChainAsset | null>>

export interface CardAskChainVerdict {
  /** Mints whose card is in Magic Eden's escrow now. */
  live: Set<string>
  /** Mints whose card is a Core asset held by a wallet other than the escrow — the ask cannot be filled. */
  dead: Set<string>
  /** Mints the chain could not judge (null answer). */
  unknown: number
  /** getMultipleAccounts calls made. */
  calls: number
  /** Set when a read failed: live/dead are then EMPTY and nothing may be concluded. */
  error: string | null
}

export async function judgeMagicEdenCardAsksOnChain(
  mints: readonly string[],
  fetchById: FetchCardAssetsById = (ids) => fetchCoreAssetsById(ids),
): Promise<CardAskChainVerdict> {
  const ids = [...new Set(mints.filter((m) => typeof m === "string" && m.length > 0))]
  const live = new Set<string>()
  const dead = new Set<string>()
  let unknown = 0
  let calls = 0
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const slice = ids.slice(i, i + 100)
      calls++
      const got = await fetchById(slice)
      for (const id of slice) {
        const a = got.get(id)
        if (!a) unknown++
        else if (a.owner === MAGIC_EDEN_SOLANA_ESCROW) live.add(id)
        else dead.add(id)
      }
    }
  } catch (e) {
    return { live: new Set(), dead: new Set(), unknown: ids.length, calls, error: `card asks chain read: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200) }
  }
  return { live, dead, unknown, calls, error: null }
}
