// lib/candy/collection-index.ts
//
// The server read behind /candy-mlb/browse, the league / brand pages and a set page's previous / next bar
// (2026-12-24): get_candy_collection_index(), every Candy collection with a card page in one jsonb
// (migration 20261224155052; 62.8k buffers, ~1.2 s cold), shared by all of them through one 30-minute cache.
// `{ ok:false }` = the read failed: callers say so or render nothing — never an empty catalogue stated as fact.

import { cache } from "react"
import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { toCandyCollectionIndex, type CandyCollectionIndex } from "@/lib/candy/collection-browse"

export type CandyCollectionIndexRead = { ok: true; index: CandyCollectionIndex } | { ok: false; index: null }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readCandyCollectionIndex(db: any = supabaseAdmin): Promise<CandyCollectionIndexRead> {
  try {
    const res = await withBoardBudget(
      Promise.resolve(db.rpc("get_candy_collection_index")) as Promise<{ data: unknown; error: { message: string } | null }>,
      "candy_collection_index",
      8_000,
      "candy/",
    )
    if (res.error) {
      console.error("[candy] collection index read", res.error.message)
      return { ok: false, index: null }
    }
    const index = toCandyCollectionIndex(res.data)
    if (!index) console.error("[candy] collection index unexpected shape")
    return index ? { ok: true, index } : { ok: false, index: null }
  } catch (e) {
    console.error("[candy] collection index bound", e instanceof Error ? e.message : e)
    return { ok: false, index: null }
  }
}

class IndexReadFailed extends Error {}

// A failed read THROWS out of the cache, so a failure is never stored as the answer for 30 minutes.
const cached = unstable_cache(
  async (): Promise<CandyCollectionIndex> => {
    const r = await readCandyCollectionIndex()
    if (!r.ok) throw new IndexReadFailed("candy collection index")
    return r.index
  },
  ["candy-collection-index-v1"],
  { revalidate: 1800, tags: ["candy-collection-index"] },
)

export const fetchCandyCollectionIndex = cache(async (): Promise<CandyCollectionIndexRead> => {
  try {
    return { ok: true, index: await cached() }
  } catch (e) {
    if (!(e instanceof IndexReadFailed)) console.error("[candy] collection index cache", e instanceof Error ? e.message : e)
    return { ok: false, index: null }
  }
})
