// lib/insights/mfl-player-prices.ts
//
// MFL Player Prices (2026-12-24): how rating, age and a recent pull each move what an MFL Player sells for.
// One read for the /insights/mfl-player-prices page and its JSON twin. Every number comes from the ladders the
// Player pages and the Binder already price from (lib/flow-items/read.ts); nothing here is a second price model.
//
// Honesty rules:
//   * each section is null when its read failed, [] when it read fine with too few sales — never the same thing;
//   * a price needs MIN_SALES sales; the count travels with it;
//   * "just pulled" is compared like for like: the same mix of ratings and positions on both sides. Pulled Players
//     are also younger on average, and the page says so: the gap is not all freshness.

import { AGE_MULTIPLIER_MIN_SALES, FRESH_DAYS, readMflAgeMultipliers, readMflDailyActivity, readPlayerCompsLive, type AgeCompRow, type AgeMultiplier, type CompRow, type MflDailyRow } from "@/lib/flow-items/read"
import { MFL_WINDOW_OPENED, mflSeasonNow, windowPace } from "@/lib/flow-items/mfl-season"

export const PRICE_DAYS = 30
/** A median is shown only with this many sales behind it. */
export const MIN_SALES = 5
/** A rating group is compared only when this many rating + position pairs have both sides. */
export const MIN_PAIRS = 3
/** public.mfl_age_at_mint_band: a pulled Player's age when it was minted. */
export const MINT_AGE_LABELS = ["18 or under", "19–21", "22–24", "25–27", "28 or over"] as const
/** public.mfl_current_age_band: a Player's age when it sold. */
export const SALE_AGE_LABELS = ["22 or under", "23–25", "26–28", "29–31", "32 or over"] as const

const TIERS: ReadonlyArray<{ label: string; from: number; to: number }> = [
  { label: "75 and up", from: 75, to: 99 },
  { label: "65–74", from: 65, to: 74 },
  { label: "55–64", from: 55, to: 64 },
  { label: "45–54", from: 45, to: 54 },
]

export interface PulledPremium { tier: string; pairs: number; pulled_usd: number; pulled_sales: number; other_usd: number; other_sales: number; ratio: number }
export interface AgePriceCell { sales: number; median_usd: number }
export interface AgePriceRow { overall: number; cells: Array<AgePriceCell | null> }
export interface AgeEffect { age: string; sales: number; ratio: number }
export interface WindowPace { open: number; open_from: string; open_to: string; closed: number; closed_from: string; closed_to: string; reopens: string | null }

export interface MflPlayerPrices {
  days: number
  min_sales: number
  pulled_days: number
  /** null = not read this time. */
  pulled_vs_others: PulledPremium[] | null
  mint_ages: readonly string[]
  pulled_by_age: AgePriceRow[] | null
  age_effect: AgeEffect[] | null
  /** null = not read, or there is no closed spell inside the 30 days to compare. `pace_read` tells them apart. */
  pace: WindowPace | null
  pace_read: boolean
}

const cents = (n: number) => Math.round(n * 100) / 100

/** Pure: pulled against everyone else, each rating + position pair weighted the same on both sides. */
export function pulledPremiums(fresh: CompRow[], nonFresh: CompRow[]): PulledPremium[] {
  const other = new Map(nonFresh.map((r) => [`${r.overall}|${r.position_group}`, r]))
  const out: PulledPremium[] = []
  for (const t of TIERS) {
    let w = 0, f = 0, o = 0, pairs = 0, fs = 0, os = 0
    for (const a of fresh) {
      if (a.overall < t.from || a.overall > t.to || a.position_group === null || a.sales < MIN_SALES) continue
      const b = other.get(`${a.overall}|${a.position_group}`)
      if (!b || b.sales < MIN_SALES) continue
      const weight = a.sales + b.sales
      w += weight
      f += weight * a.median_usd
      o += weight * b.median_usd
      fs += a.sales
      os += b.sales
      pairs++
    }
    if (pairs < MIN_PAIRS || w === 0 || o <= 0) continue
    out.push({ tier: t.label, pairs, pulled_usd: cents(f / w), pulled_sales: fs, other_usd: cents(o / w), other_sales: os, ratio: Math.round((f / o) * 10) / 10 })
  }
  return out
}

/** Pure: a pulled Player's median sale by rating and age, highest rating first; a cell under MIN_SALES is null. */
export function pulledByAge(rows: AgeCompRow[]): AgePriceRow[] {
  const by = new Map<number, Array<AgePriceCell | null>>()
  for (const r of rows) {
    if (r.sales < MIN_SALES || r.age_band < 1 || r.age_band > MINT_AGE_LABELS.length) continue
    const cells = by.get(r.overall) ?? MINT_AGE_LABELS.map(() => null)
    cells[r.age_band - 1] = { sales: r.sales, median_usd: r.median_usd }
    by.set(r.overall, cells)
  }
  return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([overall, cells]) => ({ overall, cells }))
}

/** Pure: price by age against the same rating and position. A band without enough sales is left out, never shown as ×1. */
export function ageEffects(rows: AgeMultiplier[]): AgeEffect[] {
  return rows
    .filter((r) => r.multiplier !== null && r.multiplier > 0 && r.sales >= AGE_MULTIPLIER_MIN_SALES && r.age_band >= 1 && r.age_band <= SALE_AGE_LABELS.length)
    .sort((a, b) => a.age_band - b.age_band)
    .map((r) => ({ age: SALE_AGE_LABELS[r.age_band - 1], sales: r.sales, ratio: Math.round((r.multiplier as number) * 100) / 100 }))
}

function paceFrom(daily: MflDailyRow[], now: number): WindowPace | null {
  const season = mflSeasonNow(now)
  const p = season ? windowPace(daily, season, MFL_WINDOW_OPENED) : null
  if (!season || !p) return null
  const reopens = season.dates.find((d) => d.id === "window-opens" && d.state !== "past")?.date ?? null
  return { open: p.open, open_from: p.openFrom, open_to: p.openTo, closed: p.closed, closed_from: p.closedFrom, closed_to: p.closedTo, reopens }
}

/** What the page calls the parts that were not read, for its notice. */
export function unreadParts(p: MflPlayerPrices): string[] {
  const out: string[] = []
  if (p.pulled_vs_others === null) out.push("pulled Players against the rest")
  if (p.pulled_by_age === null) out.push("prices by rating and age")
  if (p.age_effect === null) out.push("what age does to a price")
  if (!p.pace_read) out.push("sales a day")
  return out
}

export const EMPTY_MFL_PLAYER_PRICES: MflPlayerPrices = {
  days: PRICE_DAYS, min_sales: MIN_SALES, pulled_days: FRESH_DAYS, pulled_vs_others: null, mint_ages: MINT_AGE_LABELS, pulled_by_age: null, age_effect: null, pace: null, pace_read: false,
}

/** Throws only when nothing at all was read: one failed part is that part's null, not the board's outage. */
export async function fetchMflPlayerPrices(now: number = Date.now(), opts: { laddersTimeoutMs?: number } = {}): Promise<MflPlayerPrices> {
  // readPlayerCompsLive, not readPlayerComps: this board shows WHEN its prices were read, so it reads the
  // database and never the stored hourly ladders (2026-12-26, lib/flow-items/player-comps-store.ts).
  const [comps, ages, daily] = await Promise.all([
    // `laddersTimeoutMs` comes from the warm job only (lib/flow-items/read.ts, LiveLadderOptions); a page passes none.
    readPlayerCompsLive(PRICE_DAYS, Date.now, { timeoutMs: opts.laddersTimeoutMs }),
    readMflAgeMultipliers(),
    readMflDailyActivity(PRICE_DAYS),
  ])
  if (!comps.ok && !ages.ok && !daily.ok) throw new Error(`mfl player prices: ${comps.error}`)
  // readPlayerCompsLive answers [] when only the age ladder failed; the ladder is never truly empty while Players sell.
  const byAge = comps.ok && comps.value.freshByAge?.length ? comps.value.freshByAge : null
  return {
    ...EMPTY_MFL_PLAYER_PRICES,
    pulled_vs_others: comps.ok ? pulledPremiums(comps.value.fresh, comps.value.nonFresh) : null,
    pulled_by_age: byAge ? pulledByAge(byAge) : null,
    age_effect: ages.ok ? ageEffects(ages.value) : null,
    pace: daily.ok ? paceFrom(daily.value, now) : null,
    pace_read: daily.ok,
  }
}
