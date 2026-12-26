// lib/flow-items/mfl-changes.ts
//
// What changed in an MFL squad (2026-12-24): Players whose rating moved and Clubs that changed division, from
// the changes the two morning jobs log (mfl_player_rating_changes, mfl_club_division_changes). The Binder's
// "Changed this week" reads it for the items just read from Flow; the squad alerts (dispatch_mfl_squad_alerts)
// read the same function for the squad the daily census found, so the two can never word a change differently.
//
// Honesty rules: RPC re-reads a Player once a week, so a change is dated by when it was SEEN, never "today";
// a failed read is not "nothing changed"; a Player that ended where it started is not a change.

import { supabaseAdmin } from "@/lib/supabase"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import type { Read } from "@/lib/flow-items/read"

export interface MflItemChange { id: number; name: string | null; positions?: string[] | null; from: number; to: number; read_before: string | null; seen_at: string }

/** `players` and `clubs` carry the first `limit`; the *_changed counts are the full ones. */
export interface MflItemChanges {
  players_changed: number
  players_up: number
  clubs_changed: number
  /** Division 1 is the top one: a promotion is a LOWER number. */
  clubs_promoted: number
  players: MflItemChange[]
  clubs: MflItemChange[]
}

export const SQUAD_CHANGE_DAYS = 7

function row(r: unknown): MflItemChange | null {
  const d = (r ?? {}) as Record<string, unknown>
  const [id, from, to] = [Number(d.id), Number(d.from), Number(d.to)]
  if (!Number.isSafeInteger(id) || !Number.isInteger(from) || !Number.isInteger(to) || typeof d.seen_at !== "string") return null
  return {
    id, from, to, seen_at: d.seen_at,
    name: typeof d.name === "string" && d.name !== "" ? d.name : null,
    positions: Array.isArray(d.positions) ? (d.positions as string[]) : null,
    read_before: typeof d.read_before === "string" ? d.read_before : null,
  }
}

/** Pure: the function's answer, or null when it is not the shape expected (a failed read, never "no change"). */
export function parseItemChanges(data: unknown): MflItemChanges | null {
  const d = (data ?? {}) as Record<string, unknown>
  const counts = [d.players_changed, d.players_up, d.clubs_changed, d.clubs_promoted]
  if (!counts.every((n) => typeof n === "number" && Number.isInteger(n)) || !Array.isArray(d.players) || !Array.isArray(d.clubs)) return null
  const players = d.players.map(row), clubs = d.clubs.map(row)
  if ([...players, ...clubs].some((x) => x === null)) return null
  const [players_changed, players_up, clubs_changed, clubs_promoted] = counts as number[]
  return { players_changed, players_up, clubs_changed, clubs_promoted, players: players as MflItemChange[], clubs: clubs as MflItemChange[] }
}

/** The changes seen in the last `days` among these Players and Clubs. */
export async function readMflItemChanges(playerIds: number[], clubIds: number[], days = SQUAD_CHANGE_DAYS, limit = 20): Promise<Read<MflItemChanges>> {
  try {
    const now = Date.now()
    const { data, error } = await boundedRead(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any).rpc("get_mfl_item_changes", {
        p_player_ids: playerIds, p_club_ids: clubIds, p_limit: limit,
        p_since: new Date(now - days * 86_400_000).toISOString(), p_until: new Date(now).toISOString(),
      }),
      "flow-items/mfl-changes",
    )
    if (error) return { ok: false, error: String(error.message ?? error) }
    const value = parseItemChanges(data)
    return value ? { ok: true, value } : { ok: false, error: "squad changes: unexpected shape" }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
