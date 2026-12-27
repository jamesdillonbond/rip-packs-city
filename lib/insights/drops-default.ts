// lib/insights/drops-default.ts
//
// The /insights/drops board ("Pack drops this week") in the board-cache shape
// (lib/insights/board-cache.ts), so the page gets the fresh → live → last-good ladder.
//
// Why (2026-12-06): the page read the pack calendar live on every render, including the
// deploy's BUILD prerender. Two consecutive production builds that evening (5:04 and
// 5:16 PM PT) baked the board's "could not be loaded" notice into the served page —
// `board-census` named /insights/drops both times. A build-time read failure is in no
// runtime log; the standing rule is to move a board census names onto the ladder.
//
// What is cached: any read that RETURNED. A calendar whose walk of one source is
// incomplete (`complete: false`) still returns, and its payload carries `complete_at`,
// from which the page names the unread source ("Not read this time …") — the same
// disclosure it rendered before the ladder, now travelling with the snapshot. A read
// that THROWS (a pack_distributions error, a timeout) is ok:false: never cached, and
// the reader falls back to the last snapshot under its own `fetchedAt`.

import { supabaseAdmin } from "@/lib/supabase"
import { fetchDropsBoard, type DropsBoard, type DropsBoardOptions } from "@/lib/insights/drops-board"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

export type DropsPayload = { board: DropsBoard | null; fetchedAt: string | null }

/**
 * `opts` is for the refresh job only (it waits longer for one slow read; see DropsBoardOptions). A page's
 * live read passes nothing and keeps the visitor's budget.
 */
export async function fetchDropsDefault(opts: DropsBoardOptions = {}): Promise<BoardLiveResult<DropsPayload>> {
  // Stamped before the read: when we asked, carried only on the ok branch (R95).
  const askedAt = new Date().toISOString()
  try {
    const board = await fetchDropsBoard(supabaseAdmin, undefined, undefined, undefined, undefined, opts)
    return { payload: { board, fetchedAt: askedAt }, ok: true, rowCount: board.drops.length }
  } catch (e) {
    return {
      payload: { board: null, fetchedAt: null },
      ok: false,
      rowCount: null,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}
