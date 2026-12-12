// lib/candy/printing-premiums.ts
//
// Candy "Printing Premiums" (2026-12-11, Trevor: "Do it all") — the Candy twin of Top Shot's Parallel Premiums,
// Panini's parallel premiums and All Day's version premiums, shown on a Candy set page. A 2026 All-Star Game ICON
// is printed at /225, /125, /50, five Rainbow colours and Home Run Derby at /15, and /10; nothing on RPC said
// what each printing sells for against the common one.
//
// WHAT IS MEASURED (sales, not FMV): for each player, the median sale of each printing over the last 90 days
// against the median sale of that player's widest printing (largest circulation) — a per-player ratio — then
// the median of those ratios across players, per printing. Serial #1 sales are left out (their own premium);
// Candy's own buyback wallets are already out of sales_market. A player counts when the printing has ≥ 2 sales
// and the widest printing ≥ 3. A printing is shown only with ≥ 5 players compared, so one hot player cannot
// make the number.
//
// Measured 12-11 ~7:40 PM PT (2026 All-Star Game): /125 1.98× (middle half 1.44–2.41, 60 players), /50 9.38×
// (7.36–12.26, 59), the /15 colours 36–72×, /10 63× (5 players). Every other set has too few sales to show.
//
// COST: the set's editions, then its sales by edition id in chunks of 150 (index on edition_id, sold_at —
// 3.5k buffers / ~100 ms for the busiest set). Sets over MAX_EDITIONS are not computed (2022 Leadoff ICONs,
// 2,149 printings, has 5 printings with 3+ sales — nothing to show for a lot of reads).
//
// Pure (types + compute) so a component can import it; the reads are in printing-premiums-server.ts.
//
// HONESTY: a failed or truncated read returns { ok: false } and the section says it couldn't load; a set
// with nothing to compare returns ok + no rows and the section is left out (that is not a claim). Never
// called an FMV, never a buy call.

export const CANDY_COLLECTION_ID = "209ade70-32c5-4470-bc7c-4793d660f713"
export const PRINTING_PREMIUM_WINDOW_DAYS = 90
export const MIN_PLAYERS_COMPARED = 5
const MIN_PRINTING_SALES = 2
const MIN_BASE_SALES = 3
export const MAX_EDITIONS = 600
export const CHUNK = 150

export interface CandyPrintingPremiumRow {
  /** "Standard", or the printing's name (a colour, "Home Run Derby"). */
  label: string
  circulation: number
  printings: number
  playersCompared: number
  medianMultiple: number
  p25: number
  p75: number
  sales: number
}

export interface CandyPrintingPremiums {
  rows: CandyPrintingPremiumRow[]
  /** The widest printing's circulation when every player shares one (e.g. 225), else null. */
  baseCirculation: number | null
}

export type CandyPrintingPremiumsRead = { ok: true; premiums: CandyPrintingPremiums } | { ok: false }

export interface Ed {
  id: string
  player_id: string | null
  name: string | null
  circulation_count: number | null
}

export interface SaleRow {
  edition_id: string
  price_usd: number | string | null
  serial_number: number | null
}

/** "Aaron Judge - BLUE" → "BLUE"; no suffix → "Standard". */
export function printingLabel(name: string | null): string {
  const m = /\s-\s(.+)$/.exec(name ?? "")
  const s = m?.[1]?.trim()
  return s ? s : "Standard"
}

function median(xs: number[]): number {
  return quantile(xs, 0.5)
}

/** Linear-interpolated quantile, the percentile_cont the SQL measurement used. */
export function quantile(xs: number[], q: number): number {
  const a = [...xs].sort((x, y) => x - y)
  if (a.length === 0) return NaN
  const pos = (a.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return a[lo] + (a[hi] - a[lo]) * (pos - lo)
}

/** Pure: editions + sales → rows. Exported for tests. */
export function computeCandyPrintingPremiums(editions: Ed[], sales: SaleRow[]): CandyPrintingPremiums {
  const prices = new Map<string, number[]>()
  for (const s of sales) {
    const p = Number(s.price_usd)
    if (!Number.isFinite(p) || p <= 0 || s.serial_number === 1) continue
    const list = prices.get(s.edition_id) ?? []
    list.push(p)
    prices.set(s.edition_id, list)
  }
  const byPlayer = new Map<string, Ed[]>()
  for (const e of editions) {
    if (!e.player_id || e.circulation_count == null || e.circulation_count <= 0) continue
    const l = byPlayer.get(e.player_id) ?? []
    l.push(e)
    byPlayer.set(e.player_id, l)
  }
  type Acc = { label: string; circulation: number; printings: number; ratios: number[]; sales: number }
  const acc = new Map<string, Acc>()
  const baseCircs = new Set<number>()
  for (const eds of byPlayer.values()) {
    const cmax = Math.max(...eds.map((e) => e.circulation_count as number))
    const widest = eds.filter((e) => e.circulation_count === cmax)
    // The widest printing with the most sales is the base (two Standard /225 rows for one player would be a
    // catalogue duplicate; take the better-sold one rather than guess).
    const base = widest.sort((a, b) => (prices.get(b.id)?.length ?? 0) - (prices.get(a.id)?.length ?? 0))[0]
    baseCircs.add(cmax)
    const bp = prices.get(base.id) ?? []
    const bMed = bp.length >= MIN_BASE_SALES ? median(bp) : null
    for (const e of eds) {
      const c = e.circulation_count as number
      if (c >= cmax) continue
      const label = printingLabel(e.name)
      const key = `${label}|${c}`
      const a = acc.get(key) ?? { label, circulation: c, printings: 0, ratios: [], sales: 0 }
      a.printings++
      const ep = prices.get(e.id) ?? []
      a.sales += ep.length
      if (bMed !== null && bMed > 0 && ep.length >= MIN_PRINTING_SALES) a.ratios.push(median(ep) / bMed)
      acc.set(key, a)
    }
  }
  const round2 = (n: number) => Math.round(n * 100) / 100
  const rows = [...acc.values()]
    .filter((a) => a.ratios.length >= MIN_PLAYERS_COMPARED)
    .map((a) => ({
      label: a.label,
      circulation: a.circulation,
      printings: a.printings,
      playersCompared: a.ratios.length,
      medianMultiple: round2(median(a.ratios)),
      p25: round2(quantile(a.ratios, 0.25)),
      p75: round2(quantile(a.ratios, 0.75)),
      sales: a.sales,
    }))
    .sort((x, y) => y.circulation - x.circulation || x.medianMultiple - y.medianMultiple || x.label.localeCompare(y.label))
  return { rows, baseCirculation: baseCircs.size === 1 ? [...baseCircs][0] : null }
}
