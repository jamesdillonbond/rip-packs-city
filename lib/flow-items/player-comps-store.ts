// lib/flow-items/player-comps-store.ts
//
// The stored hourly copy of the three MFL price ladders (2026-12-26).
//
// WHY. `readPlayerComps` (lib/flow-items/read.ts) prices every MFL Player page, the holdings read,
// the squad value and the concierge from three collection-wide ladders that take no Player argument.
// A serverless instance kept a complete read for ten minutes, so every cold instance and every
// expiry read all three again. Measured 2026-12-26 (pg_stat_statements, totals at 2:37 PM PT):
//
//     get_mfl_fresh_age_ladder   18,426 calls   1.64 s mean   ~15,000 blocks a call
//     get_mfl_comp_ladder_fresh  20,128 calls   0.78 s mean    ~8,000 blocks a call
//     get_mfl_comp_ladder        21,872 calls   0.58 s mean    ~5,600 blocks a call
//
// The age ladder was called 278 times in the three hours to that read (93 an hour, across several
// deploys) and 9 times in the 8 minutes after it (65 an hour, no deploy): about 3 s of database time
// and 28,600 blocks each time, almost all of it crawler renders of Player pages. The age ladder ran
// past the 8 s bound 14 times in the 23 hours before (Vercel error lines, most of them on a cold
// instance right after a deploy).
//
// The ladders are 30 days of sales, so the warm job (/api/cron/refresh-insights-cache) now stores one
// COMPLETE read an hour in public_board_snapshots under PLAYER_COMPS_BOARD_KEY, and the reader asks
// for that one row first. Order in readPlayerComps: this instance's kept answer, a fresh stored copy,
// a live read, and only when the live read FAILED a stored copy no older than the ceiling below.
//
// ⚠ ONLY A COMPLETE READ IS STORED (all three ladders, the age ladder included), and the reader checks
// the stored shape again: a row it cannot read as a complete ladder is treated as absent, never as an
// empty ladder. An empty ladder would price every Player as "no comparable sales".
// ⚠ The board that STAMPS a read time (/insights/mfl-player-prices) does not read this copy: it reads
// the ladders live (readPlayerCompsLive), so its "Prices read" time stays the time of a database read.

import { startDeadline } from "@/lib/analytics/late-deadline"
import { readBoardSnapshot } from "@/lib/insights/board-cache"
import type { PlayerComps } from "@/lib/flow-items/read"

export const PLAYER_COMPS_BOARD_KEY = "mfl-player-comps" as const
/** The only window every caller uses, and so the only one stored. */
export const PLAYER_COMPS_STORED_DAYS = 30
/**
 * How old a stored copy may be and still stand in for a live read that FAILED. Past this the reader
 * answers the failure. Six hours of a 30-day median is a small shift; a copy of any age is not a price.
 */
export const PLAYER_COMPS_STALE_CEILING_MS = 6 * 60 * 60_000
/** The stored copy is one primary-key row; it cannot throw but it can hang, and it runs before the live read. */
export const PLAYER_COMPS_STORE_TIMEOUT_MS = 3_000

export interface StoredPlayerComps {
  value: PlayerComps
  /** Age of the stored row. */
  ageMs: number
  /** Older than the warm interval allows: the reader tries a live read first. */
  stale: boolean
}

function isLadder(rows: unknown, needsPosition: boolean): boolean {
  if (!Array.isArray(rows)) return false
  for (const r of rows) {
    if (!r || typeof r !== "object") return false
    const o = r as Record<string, unknown>
    if (typeof o.overall !== "number" || !Number.isFinite(o.overall)) return false
    if (typeof o.sales !== "number" || !Number.isFinite(o.sales)) return false
    if (typeof o.median_usd !== "number" || !Number.isFinite(o.median_usd)) return false
    if (needsPosition ? !("position_group" in o) : typeof o.age_band !== "number") return false
  }
  return true
}

/**
 * Pure. The stored payload as a complete ladder, or null when it is anything else: another window, a
 * missing or half-written part, an empty main ladder. Null means "no stored copy", never "no sales".
 */
export function parseStoredPlayerComps(payload: unknown): PlayerComps | null {
  if (!payload || typeof payload !== "object") return null
  const p = payload as Record<string, unknown>
  if (p.days !== PLAYER_COMPS_STORED_DAYS) return null
  if (typeof p.fetchedAt !== "string" || !Number.isFinite(Date.parse(p.fetchedAt))) return null
  const c = p.comps as Record<string, unknown> | null | undefined
  if (!c || typeof c !== "object") return null
  if (!isLadder(c.all, true) || !isLadder(c.fresh, true) || !isLadder(c.nonFresh, true) || !isLadder(c.freshByAge, false)) return null
  // Players sell every day; a main ladder with no rows is a broken row, not a quiet market.
  if ((c.all as unknown[]).length === 0) return null
  return {
    all: c.all as PlayerComps["all"],
    fresh: c.fresh as PlayerComps["fresh"],
    nonFresh: c.nonFresh as PlayerComps["nonFresh"],
    freshByAge: c.freshByAge as NonNullable<PlayerComps["freshByAge"]>,
  }
}

/** The stored ladders, or null when there is no usable copy (absent, unreadable, slow, malformed). Never throws. */
export async function readStoredPlayerComps(): Promise<StoredPlayerComps | null> {
  let stopDeadline = () => {}
  try {
    const snap = await Promise.race([
      readBoardSnapshot(PLAYER_COMPS_BOARD_KEY),
      new Promise<null>((resolve) => {
        stopDeadline = startDeadline(PLAYER_COMPS_STORE_TIMEOUT_MS, () => resolve(null))
      }),
    ])
    if (!snap) return null
    const value = parseStoredPlayerComps(snap.payload)
    if (!value) return null
    return { value, ageMs: snap.ageMs, stale: snap.stale }
  } catch {
    return null
  } finally {
    stopDeadline()
  }
}
