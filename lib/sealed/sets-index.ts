// lib/sealed/sets-index.ts
//
// /sealed/sets (2026-12-21, Trevor: "Keep going"): every set of a game with a sealed product priced $5+ within the
// board's stale cut (get_sealed_sets), newest release first — the way into /sealed/set/<id> for a visitor and a crawler.
// A failed read is ok:false (the page says so), never an empty list.

import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { SEALED_CACHE_SECONDS } from "@/lib/sealed/public-board"
import { sealedNum } from "@/lib/sealed/public-board-shape"
import type { SealedGame } from "@/lib/sealed/release-alert"

export type SealedSetRow = { group_id: number; name: string; released_on: string | null; products: number; with_msrp: number; top_market: number | null }
export type SealedSetsIndex = { ok: true; game: SealedGame; sets: SealedSetRow[] } | { ok: false; game: SealedGame }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedSets(game: SealedGame, db: any = supabaseAdmin): Promise<SealedSetsIndex> {
  try {
    const res = await withBoardBudget(
      Promise.resolve(db.rpc("get_sealed_sets", { p_game: game })) as Promise<{ data: unknown; error: { message: string } | null }>,
      "sealed_sets",
      10_000,
      "sealed/",
    )
    if (res.error || !Array.isArray(res.data)) {
      console.error("[sealed] sets read", res.error?.message ?? "not an array")
      return { ok: false, game }
    }
    const sets: SealedSetRow[] = []
    for (const r of res.data as Record<string, unknown>[]) {
      const id = Number(r.group_id)
      const products = Number(r.products)
      if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(products) || products <= 0) continue
      sets.push({
        group_id: id,
        name: String(r.group_name ?? ""),
        released_on: typeof r.released_on === "string" ? r.released_on.slice(0, 10) : null,
        products,
        with_msrp: Number(r.with_msrp) || 0,
        top_market: sealedNum(r.top_market),
      })
    }
    return { ok: true, game, sets }
  } catch (e) {
    console.error("[sealed] sets bound", e instanceof Error ? e.message : e)
    return { ok: false, game }
  }
}

class SetsReadFailed extends Error {}

const cachedSets = unstable_cache(
  async (game: SealedGame) => {
    const s = await fetchSealedSets(game)
    if (!s.ok) throw new SetsReadFailed("sets")
    return s
  },
  ["sealed-sets-index-v1"],
  { revalidate: SEALED_CACHE_SECONDS, tags: ["sealed-board"] },
)

export async function fetchSealedSetsCached(game: SealedGame): Promise<SealedSetsIndex> {
  try {
    return await cachedSets(game)
  } catch (e) {
    if (!(e instanceof SetsReadFailed)) console.error("[sealed] cached sets", e instanceof Error ? e.message : e)
    return { ok: false, game }
  }
}
