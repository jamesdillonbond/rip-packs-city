// lib/insights/allday-supply.ts
//
// NFL All Day supply per tier, from the daily ledger (allday_supply_daily, written by
// record_allday_supply_daily() after each morning's Atlas supply read). Read through
// get_allday_supply_summary(p_days) — service role only.
//
// All Day is a closed catalogue (lib/allday-final-supply.ts), so these counts can only move by
// burns, locks and sealed packs being opened. The ledger started 2026-12-11: until a second day
// exists `hasHistory` is false and the panel must say so, never print "0 burned since …".
//
// Three states: the read THROWS on failure; an empty row set is "no ledger day yet" (null);
// otherwise the rows.

import { supabaseAdmin } from "@/lib/supabase"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export interface AllDaySupplyRow {
  tier: string
  day: string
  editions: number
  minted: number
  burned: number
  locked: number
  in_packs: number
  collector_held: number
  read_at: string | null
  base_day: string | null
  base_burned: number | null
  base_in_packs: number | null
  base_collector_held: number | null
}

export interface AllDaySupply {
  rows: AllDaySupplyRow[]
  /** The 'ALL' row. */
  total: AllDaySupplyRow
  /** True only when the comparison day is an EARLIER ledger day than the newest one. */
  hasHistory: boolean
}

function req(v: unknown, what: string): number {
  const n = Number(v)
  if (v === null || v === undefined || !Number.isFinite(n)) throw new Error(`allday-supply: non-numeric ${what}`)
  return n
}
function opt(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function shapeAllDaySupply(data: unknown): AllDaySupply | null {
  if (!Array.isArray(data)) throw new Error("allday-supply: RPC returned no row set")
  if (data.length === 0) return null
  const rows: AllDaySupplyRow[] = (data as Record<string, unknown>[]).map((r) => ({
    tier: String(r.tier ?? ""),
    day: String(r.day ?? ""),
    editions: req(r.editions, "editions"),
    minted: req(r.minted, "minted"),
    burned: req(r.burned, "burned"),
    locked: req(r.locked, "locked"),
    in_packs: req(r.in_packs, "in_packs"),
    collector_held: req(r.collector_held, "collector_held"),
    read_at: r.read_at == null ? null : String(r.read_at),
    base_day: r.base_day == null ? null : String(r.base_day),
    base_burned: opt(r.base_burned),
    base_in_packs: opt(r.base_in_packs),
    base_collector_held: opt(r.base_collector_held),
  }))
  const total = rows.find((r) => r.tier === "ALL")
  if (!total) throw new Error("allday-supply: no collection-total row")
  const hasHistory = total.base_day != null && total.base_day < total.day && total.base_burned != null
  return { rows, total, hasHistory }
}

export async function fetchAllDaySupply(
  supabase: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  days = 30,
): Promise<AllDaySupply | null> {
  const { data, error } = await supabase.rpc("get_allday_supply_summary", { p_days: days })
  if (error) throw errorKeepingCode(error)
  return shapeAllDaySupply(data)
}

const TIER_LABEL: Record<string, string> = {
  ALL: "All tiers",
  COMMON: "Common",
  UNCOMMON: "Uncommon",
  RARE: "Rare",
  LEGENDARY: "Legendary",
  ULTIMATE: "Ultimate",
}
export function tierLabel(t: string): string {
  return TIER_LABEL[t] ?? t.charAt(0) + t.slice(1).toLowerCase()
}

export function pctOf(part: number, whole: number): string {
  if (!(whole > 0)) return "—"
  return `${((part / whole) * 100).toFixed(1)}%`
}

/** The page's read: the service-role client, 30-day comparison window. THROWS on failure. */
export function loadAllDaySupply(): Promise<AllDaySupply | null> {
  return fetchAllDaySupply(supabaseAdmin, 30)
}
