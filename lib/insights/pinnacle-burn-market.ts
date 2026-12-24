// lib/insights/pinnacle-burn-market.ts
//
// What the Disney Pinnacle burning did to cheap pins (2026-12-24): the second read behind /insights/pinnacle-burns, its
// JSON twin and the concierge, over get_pinnacle_burn_market().
//
// ⛔ Timing, not cause. Every recastable pin that asked $1 on 12-15 has had copies burned, so there is no unburned $1
//    pin to compare with. Copy says what happened after the burning took off, never that burning raised a price.
// ⛔ The Forge decides pin by pin ("not every digital pin is eligible"), and Disney Pinnacle publishes no Prism values:
//    the shelf is what the edition types its rules leave open cost today, never what a pin is worth in Prisms.
// THROWS on a failed read or an unexpected body.

import { supabaseAdmin } from "@/lib/supabase"
import { num } from "@/lib/insights/pinnacle-boards"

/** Bands of the lowest ask a pin had before the burning took off, as the SQL numbers them. */
export const ASK_BANDS: Record<number, string> = { 1: "$1", 2: "$2", 3: "$3–$5", 4: "$6–$20", 5: "Over $20" }

export interface BurnMarketBand { band: number; label: string; pins: number; up: number; down: number; unlisted: number; same: number; median_now_usd: number | null }
export interface BurnMarketShelfRow { edition_type: string; finish: string | null; lowest_usd: number; at_2_or_less: number; listings: number; pins: number; burned: number }
export interface PinnacleBurnMarket {
  before_at: string
  since: string
  /** When the live asks were last swept; null when nothing is listed. */
  asks_read_at: string | null
  bought_and_burned: { pins: number; spent_usd: number; median_price_usd: number | null; median_minutes: number | null }
  cheap_buys: { pins: number; by_burners: number; by_burners_not_burned: number }
  days: { day: string; pins_at_1: number }[]
  bands: BurnMarketBand[]
  shelf: BurnMarketShelfRow[]
}

export function shapeBurnMarket(raw: unknown): PinnacleBurnMarket {
  const r = raw as Record<string, unknown> | null
  const b = r?.bought_and_burned as Record<string, unknown> | undefined
  const c = r?.cheap_buys as Record<string, unknown> | undefined
  if (!r || !b || !c || num(b.pins) == null || num(c.pins) == null || !Array.isArray(r.days) || !Array.isArray(r.bands) || !Array.isArray(r.shelf)) {
    throw new Error("pinnacle burn market: unexpected payload")
  }
  const rows = (v: unknown) => v as Record<string, unknown>[]
  return {
    before_at: String(r.before_at),
    since: String(r.since),
    asks_read_at: typeof r.asks_read_at === "string" ? r.asks_read_at : null,
    bought_and_burned: { pins: Number(b.pins), spent_usd: Number(b.spent_usd ?? 0), median_price_usd: num(b.median_price_usd), median_minutes: num(b.median_minutes) },
    cheap_buys: { pins: Number(c.pins), by_burners: Number(c.by_burners ?? 0), by_burners_not_burned: Number(c.by_burners_not_burned ?? 0) },
    days: rows(r.days).map((d) => ({ day: String(d.day), pins_at_1: Number(d.pins_at_1) })),
    bands: rows(r.bands).map((x) => {
      const [pins, up, down, unlisted] = [x.pins, x.up, x.down, x.unlisted].map(Number)
      return { band: Number(x.band), label: ASK_BANDS[Number(x.band)] ?? "Other", pins, up, down, unlisted, same: pins - up - down - unlisted, median_now_usd: num(x.median_now_usd) }
    }),
    shelf: rows(r.shelf).map((x) => ({
      edition_type: String(x.edition_type), finish: typeof x.finish === "string" && x.finish ? x.finish : null, lowest_usd: Number(x.lowest_usd),
      at_2_or_less: Number(x.at_2_or_less), listings: Number(x.listings), pins: Number(x.pins), burned: Number(x.burned),
    })),
  }
}

/** "3 minutes" · "5 hours" · "2 days"; null when nothing was bought and burned. */
export function burnDelayLabel(minutes: number | null): string | null {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return null
  const say = (v: number, unit: string) => `${v} ${unit}${v === 1 ? "" : "s"}`
  if (minutes < 1) return "under a minute"
  if (minutes < 90) return say(Math.round(minutes), "minute")
  if (minutes < 48 * 60) return say(Math.round(minutes / 60), "hour")
  return say(Math.round(minutes / 1440), "day")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchPinnacleBurnMarket(db: any = supabaseAdmin): Promise<PinnacleBurnMarket> {
  const { data, error } = await db.rpc("get_pinnacle_burn_market")
  if (error) throw new Error(`pinnacle burn market: ${error.message}`)
  return shapeBurnMarket(data)
}
