// lib/flow-items/player-comps-default.ts
//
// The three MFL price ladders in the board-cache shape (lib/insights/board-cache.ts), so the warm job
// can store one complete read an hour. Why, and who reads the copy: lib/flow-items/player-comps-store.ts.
//
// ⚠ `ok` means EVERY ladder was read, the age ladder included. readPlayerCompsLive answers ok:true with
// an empty age ladder when only that one failed; storing that would hand every Player page a ladder
// that prices fresh pulls by rating and position for the next hour, with nothing saying so.
// ⚠ Reads the DATABASE (readPlayerCompsLiveDetailed), never the stored copy it is about to replace.

import { readPlayerCompsLiveDetailed, type PlayerComps } from "@/lib/flow-items/read"
import { PLAYER_COMPS_STORED_DAYS } from "@/lib/flow-items/player-comps-store"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

export type MflPlayerCompsPayload = {
  /** null unless every ladder was read. */
  comps: PlayerComps | null
  days: number
  /** When the database was asked; null unless every ladder was read. */
  fetchedAt: string | null
}

const unread = (error: string): BoardLiveResult<MflPlayerCompsPayload> => ({
  payload: { comps: null, days: PLAYER_COMPS_STORED_DAYS, fetchedAt: null },
  ok: false,
  rowCount: null,
  error,
})

/** `laddersTimeoutMs`: the warm job's wait for each ladder (it is this function's only caller). */
export async function fetchMflPlayerCompsDefault(opts: { laddersTimeoutMs?: number } = {}): Promise<BoardLiveResult<MflPlayerCompsPayload>> {
  try {
    const { read, complete, readAt } = await readPlayerCompsLiveDetailed(PLAYER_COMPS_STORED_DAYS, Date.now, { timeoutMs: opts.laddersTimeoutMs })
    if (!read.ok) return unread(read.error)
    if (!complete) return unread("not read: the fresh-pull age ladder")
    const c = read.value
    // An empty main ladder is not a quiet market (Players sell every day); the reader would refuse it too.
    if (c.all.length === 0) return unread("the rating and position ladder came back empty")
    const rows = c.all.length + c.fresh.length + c.nonFresh.length + (c.freshByAge?.length ?? 0)
    return {
      payload: { comps: { all: c.all, fresh: c.fresh, nonFresh: c.nonFresh, freshByAge: c.freshByAge ?? [] }, days: PLAYER_COMPS_STORED_DAYS, fetchedAt: new Date(readAt).toISOString() },
      ok: true,
      rowCount: rows,
    }
  } catch (e) {
    return unread(e instanceof Error ? e.message : String(e))
  }
}
