// lib/insights/mfl-player-prices-default.ts
//
// The /insights/mfl-player-prices board in the board-cache shape (lib/insights/board-cache.ts), so the
// page has a LAST-GOOD board to fall back to (known-issues #33's class).
//
// Why the board needed it (2026-12-26): the page read its three ladders live under the 8 s board budget
// with `revalidate = 600`. The ladders are about 30k buffers between them, and get_mfl_fresh_age_ladder
// alone averages 1.65 s (pg_stat_statements, 18,148 calls). The 11:08 AM PT production build met them
// cold: the age ladder overran, and the build served the board with "prices by rating and age" unread
// until the page regenerated (post-deploy `board-census`, red).
//
// These are 30-day medians and a 75-day age table, so the board is warmed HOURLY and the page reads the
// stored copy first: a render or a build no longer runs the ladders at all while the copy is fresh.
//
// ⚠ `ok` means EVERY part was read. A partial read is never stored, and the reader falls back to the
// last complete board; the partial answer is shown (with its notice) only when no stored copy exists.

import { fetchMflPlayerPrices, unreadParts, type MflPlayerPrices } from "@/lib/insights/mfl-player-prices"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

export type MflPlayerPricesPayload = {
  /** null = nothing at all was read. A part that was not read is null INSIDE it (see unreadParts). */
  prices: MflPlayerPrices | null
  /** When we asked; null unless every part was read. */
  fetchedAt: string | null
}

/** `laddersTimeoutMs`: the warm job's longer wait for the three ladders. A page's live read passes nothing. */
export async function fetchMflPlayerPricesDefault(opts: { laddersTimeoutMs?: number } = {}): Promise<BoardLiveResult<MflPlayerPricesPayload>> {
  // Stamped before the reads: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const prices = await fetchMflPlayerPrices(Date.now(), opts)
    const notRead = unreadParts(prices)
    if (notRead.length > 0) {
      return { payload: { prices, fetchedAt: null }, ok: false, rowCount: null, error: `not read: ${notRead.join(", ")}` }
    }
    const rows = (prices.pulled_vs_others?.length ?? 0) + (prices.pulled_by_age?.length ?? 0) + (prices.age_effect?.length ?? 0)
    return { payload: { prices, fetchedAt: askedAt }, ok: true, rowCount: rows }
  } catch (e) {
    // fetchMflPlayerPrices throws only when nothing was read. ok:false is never stored.
    return { payload: { prices: null, fetchedAt: null }, ok: false, rowCount: null, error: e instanceof Error ? e.message : String(e) }
  }
}
