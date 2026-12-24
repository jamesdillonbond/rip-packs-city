// lib/insights/pinnacle-pack-reality-default.ts
//
// The /insights/pinnacle-pack-reality page's server read in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-21): the page read get_pinnacle_pack_reality live under a 25 s budget, and
// board-census named it on two consecutive production deploys (3:49 and 3:54 PM PT 12-21,
// "1 of 1 section could not be loaded", age=0s, both outside any storage stall), while the
// function measured 1.9 s that same hour (~53k buffers, 1.7 s of it disk). A build prerender
// that loses the race bakes the notice into ISR for the page's whole hour (#33). The standing
// rule is to move a board census names onto the ladder.
//
// What is cached: only a read that RETURNED a well-shaped payload. A thrown read (an RPC error,
// a statement timeout, a body that is not the function's shape) is ok:false with `drops: null` —
// never an empty board — so the page can tell "no drop qualifies yet" from "we could not read".

import { supabaseAdmin } from "@/lib/supabase"
import { fetchPinnacleReality, type PinnacleBundle, type PinnacleDropReality } from "@/lib/insights/pinnacle-pack-reality-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

export type PinnaclePackRealityBoardPayload = {
  since: string
  min_opens: number
  /** null = the read FAILED (never an empty board). */
  drops: PinnacleDropReality[] | null
  /** Calendars, Collector Packs and Boxes (2026-12-24); absent on an older snapshot. */
  bundles?: PinnacleBundle[]
  /** When we asked; null unless the read returned. */
  fetchedAt: string | null
}

export async function fetchPinnaclePackRealityDefault(): Promise<BoardLiveResult<PinnaclePackRealityBoardPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const r = await fetchPinnacleReality(supabaseAdmin)
    return {
      payload: { since: r.since, min_opens: r.min_opens, drops: r.drops, bundles: r.bundles, fetchedAt: askedAt },
      ok: true,
      rowCount: r.drops.length,
    }
  } catch (e) {
    return {
      payload: { since: "", min_opens: 25, drops: null, fetchedAt: null },
      ok: false,
      rowCount: null,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
