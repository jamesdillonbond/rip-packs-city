// lib/flow-items/mfl-squad-value.ts
//
// An MFL squad's estimated value, once a day (2026-12-24): the twin of the other collections' portfolio value by
// day. The estimate is the Binder's own (compValueForPlayer's `mean_usd`, summed). To keep ONE model, the daily
// job prices every rating / position / fresh-pull / age combination with that function and hands SQL a price list;
// mfl_squad_values_apply only looks prices up and adds.
//
// Honesty rules: no day is written from an incomplete price list (a failed or missing ladder would show up as a
// squad losing value overnight); a squad with no priced Player is stored as 0 of N priced, and readers say so
// rather than "$0"; nothing exists before the first day recorded.

import { supabaseAdmin } from "@/lib/supabase"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { compValueForPlayer, readPlayerComps, type PlayerComps, type Read } from "@/lib/flow-items/read"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** The first Pacific day recorded. */
export const MFL_SQUAD_VALUE_SINCE = "2026-12-24"

const GROUPS = ["GK", "DEF", "MID", "FWD", null] as const
/** One age inside each age-at-mint band (public.mfl_age_at_mint_band); 0 = age not known. */
const AGE_IN_BAND: ReadonlyArray<[number, number | null]> = [[0, null], [1, 18], [2, 21], [3, 24], [4, 27], [5, 30]]

/** Pure: the Binder's price for every kind of Player, keyed as mfl_squad_values_apply expects: rating|group or -|n or age band. */
export function squadPriceList(comps: PlayerComps): Record<string, number> {
  const out: Record<string, number> = {}
  const ratings = new Set([...comps.all, ...comps.fresh, ...comps.nonFresh, ...(comps.freshByAge ?? [])].map((r) => r.overall))
  for (const overall of ratings) {
    for (const g of GROUPS) {
      const held = compValueForPlayer(comps, overall, g, false)
      if (held) out[`${overall}|${g ?? "-"}|n`] = held.mean_usd
      for (const [band, age] of AGE_IN_BAND) {
        const fresh = compValueForPlayer(comps, overall, g, true, age)
        if (fresh) out[`${overall}|${g ?? "-"}|${band}`] = fresh.mean_usd
      }
    }
  }
  return out
}

/** The Pacific calendar day of a moment, YYYY-MM-DD. */
export const pacificDay = (iso: string): string => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })

export interface SquadValueRun { squads: number; players: number; priced: number; day: string }

/** Records today's value for every squad. Throws on anything short of a complete price list and a written day. */
export async function recordSquadValues(db: Db, nowIso: string): Promise<SquadValueRun> {
  const comps = await readPlayerComps(30)
  if (!comps.ok) throw new Error(`comparable sales: ${comps.error}`)
  // Without the age ladder fresh pulls fall back to other comparables: fine for one page, a false jump in a daily series.
  if (!comps.value.freshByAge?.length) throw new Error("comparable sales by age were not read")
  const prices = squadPriceList(comps.value)
  if (Object.keys(prices).length === 0) throw new Error("no comparable price")
  const day = pacificDay(nowIso)
  const { data, error } = await db.rpc("mfl_squad_values_apply", { p_prices: prices, p_day: day, p_now: nowIso })
  if (error) throw errorKeepingCode(error)
  const d = (data ?? {}) as Record<string, unknown>
  const [squads, players, priced] = [Number(d.squads), Number(d.players), Number(d.priced)]
  if (!Number.isInteger(squads) || squads <= 0 || !Number.isInteger(priced) || priced <= 0) throw new Error(`wrote ${String(d.squads)} squads, ${String(d.priced)} priced Players`)
  return { squads, players, priced, day }
}

export interface SquadValueDay { day: string; value_usd: number; players: number; priced: number }

/** A wallet's recorded days, newest first. ok + [] = none recorded yet. */
export async function readSquadValueDays(address: string, limit = 90): Promise<Read<SquadValueDay[]>> {
  try {
    const { data, error } = await boundedRead(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any).from("mfl_squad_value_daily").select("day,value_usd,players,priced").eq("address", address).order("day", { ascending: false }).limit(limit),
      "flow-items/mfl-squad-value",
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return { ok: true, value: (data as Array<Record<string, unknown>>).map((r) => ({ day: String(r.day), value_usd: Number(r.value_usd), players: Number(r.players), priced: Number(r.priced) })) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface SquadWeek { from_day: string; to_day: string; change_usd: number; players_from: number; players_to: number }

/**
 * Pure: the squad estimate's move over a week, stored day against stored day (2026-12-24, the dashboard tile).
 * Null until a recorded day sits 7 to 9 days before the newest one, and null when the newest is itself over
 * three days old: a stopped recorder must not read as "no change this week".
 */
export function squadWeek(days: SquadValueDay[], now: number = Date.now()): SquadWeek | null {
  const at = (d: string) => Date.parse(`${d}T12:00:00Z`)
  const sorted = [...days].filter((d) => Number.isFinite(at(d.day)) && Number.isFinite(d.value_usd)).sort((a, b) => at(b.day) - at(a.day))
  const last = sorted[0]
  if (!last || now - at(last.day) > 3 * 86_400_000) return null
  const gap = (d: SquadValueDay) => Math.round((at(last.day) - at(d.day)) / 86_400_000)
  const then = sorted.find((d) => gap(d) >= 7 && gap(d) <= 9)
  if (!then) return null
  return { from_day: then.day, to_day: last.day, change_usd: Math.round((last.value_usd - then.value_usd) * 100) / 100, players_from: then.players, players_to: last.players }
}
