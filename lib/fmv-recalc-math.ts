// Core FMV price-math primitives, lifted verbatim out of app/api/fmv-recalc/route.ts
// so they can be unit-tested (the route body is a 1,900-line ops handler that can't
// be driven cleanly). These functions decide the DISPLAYED fair-market value of every
// edition — a regression here mis-prices the whole platform — yet they are pure and
// deterministic, so every branch is worth pinning. No I/O, no globals.

// WAP outlier/decay + serial-premium tuning constants (values verbatim from the route).
export const GRAIL_SERIAL_MAX = 10
export const TYPICAL_SERIAL_MIN = 3 // need >= 3 typical sales to base FMV on them
export const LOW_SERIAL_FLOOR_ABS = 15 // serials 1..15 are premium regardless of circ
export const LOW_SERIAL_PCT = 0.1 // ...plus the bottom 10% of the print run
export const LOW_SERIAL_CAP_PCT = 0.25 // ...but never call more than the bottom 25% "premium-low"

export interface DatedSale {
  price: number
  soldAt: Date
}

export interface SerialSale {
  price: number
  soldAt: Date
  serial: number | null
}

// 10%-trimmed median; for <=2 prices falls back to the plain median.
export function trimmedMedian(prices: number[]): number {
  if (prices.length === 0) return 0
  if (prices.length <= 2) {
    const sorted = [...prices].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  }

  const sorted = [...prices].sort((a, b) => a - b)
  const trimCount = Math.max(1, Math.floor(sorted.length * 0.1))
  const trimmed = sorted.slice(trimCount, sorted.length - trimCount)

  const mid = Math.floor(trimmed.length / 2)
  return trimmed.length % 2 === 0 ? (trimmed[mid - 1] + trimmed[mid]) / 2 : trimmed[mid]
}

// Recency-weighted average price with tiered decay:
//   0-7 days: weight 3.0, 7-14 days: weight 2.0, 14-30 days: weight 1.0
export function weightedAveragePrice(sales: DatedSale[], now: Date): number {
  if (sales.length === 0) return 0
  let weightedSum = 0
  let totalWeight = 0
  for (const sale of sales) {
    const ageDays = (now.getTime() - sale.soldAt.getTime()) / (1000 * 60 * 60 * 24)
    const weight = ageDays <= 7 ? 3.0 : ageDays <= 14 ? 2.0 : 1.0
    weightedSum += sale.price * weight
    totalWeight += weight
  }
  return totalWeight > 0 ? weightedSum / totalWeight : 0
}

// Liquidity rating on a 0–5 scale based on the count of sales in the window.
export function liquidityRating(salesCount: number): number {
  if (salesCount === 0) return 0
  if (salesCount <= 5) return 1
  if (salesCount <= 20) return 2
  if (salesCount <= 50) return 3
  if (salesCount <= 100) return 4
  return 5
}

// LiveToken averageWithoutWackos equivalent: drop sales >5x or <0.2x the median
// price, then run the weighted-average over what's left.
export function wapWithoutOutliers(sales: DatedSale[], now: Date): number {
  if (sales.length === 0) return 0
  const prices = sales.map(s => s.price).sort((a, b) => a - b)
  const mid = Math.floor(prices.length / 2)
  const median = prices.length % 2 === 0 ? (prices[mid - 1] + prices[mid]) / 2 : prices[mid]
  if (median <= 0) return weightedAveragePrice(sales, now)
  const filtered = sales.filter(s => s.price >= median * 0.2 && s.price <= median * 5)
  if (filtered.length === 0) return weightedAveragePrice(sales, now)
  return weightedAveragePrice(filtered, now)
}

// ── Sales-only FMV = median of the N most recent typical sales (1.8.0, 2026-10-03) ──
// Measured OUT OF SAMPLE (register R125; `fmv_sales_backtest()`): against every
// realized Top Shot sale over five PT weeks, the published recency-weighted
// average (wapWithoutOutliers) trailed a plain median of the edition's most
// recent sales in every week — median abs error 14.8–24.8 % vs 12.5–18.4 %, and
// it ran 4–20 % HIGH in a falling market (median published/price 1.045–1.200 vs
// 1.000). The weighted average's lag is structural: a 29-day-old sale still
// carries a third of today's weight, and a mean is pulled by every high print
// the grail guard leaves. The median of the last N sales has an effective
// horizon of hours on a liquid edition and tolerates up to (N-1)/2 bad prints.
// N = 3, 5, 7 and 10 measured identically (13.0 % / ratio 1.000 on 4,194 sales,
// 14 d); 7 is chosen for robustness and because it is the HIGH-confidence sales
// floor, so a HIGH edition's price is the median of its last seven typical sales.
// Fewer than N sales → the median of what there is. `asp_usd` /
// `asp_without_outliers` still publish the two averages so `fmv / asp` stays a
// readable diagnostic of what the change did.
export const FMV_RECENT_SALES_N = 7
// ── 1.8.1 (2026-10-10): the N most recent sales, but only those within
// FMV_RECENT_SPAN_DAYS of the NEWEST one, never fewer than FMV_RECENT_MIN_N.
// On a liquid edition the last seven sales already sit inside a few days, so
// nothing changes there (identical in every backtest cell). On a THIN edition
// the last seven could span months, and the median kept quoting a market that
// had moved: Candy's Murakami Green /15 read $296.56 after prints of 732 → 724
// → 296 → 203 → 194 → 36 over ten weeks. Backtest 2026-10-10 (sales_market, 45 d,
// predicting each sale from the edition's prior sales; editions with < 7 sales
// in the prior 30 d): Top Shot n=1,788 MdAPE 26.9 % → 24.1 %, median
// estimate/price 1.167 → 1.100, within ±25 % 45.9 % → 51.4 %; All Day n=821
// 33.3 % → 32.4 %; liquid editions and Candy unchanged. A plain last-3 median
// scored better still on Top Shot thin (20.0 %) but tolerates one bad print
// where this keeps up to seven, so the time bound was chosen.
export const FMV_RECENT_SPAN_DAYS = 30
export const FMV_RECENT_MIN_N = 3
// ── 1.8.2 (2026-10-17): labels only, no price change — MEDIUM needs at least one
// sale in the true 30-day window (gateMediumToRecentSale, lib/fmv-confidence.ts).
// ── 1.8.3 (2026-10-18): labels only — that recent sale must be one the PRICE can
// use (survives the grail-spike dampener); a stripped spike no longer earns MEDIUM.
// The algo_version every fmv-recalc snapshot is stamped with; the OG cards print it.
// ── 1.9.0 (2026-12-28): Top Shot counts one sale per buyer inside a burst instead of
// dropping the whole burst (oneVotePerBuyerInBursts, below).
// ── 1.9.1 (2026-12-28): NFL All Day editions under $0.25 with 7+ typical sales take the
// median of the last 3 sales, not 7 (typicalSalesPrice, below).
export const FMV_ALGO_VERSION = "1.9.1"

export function medianOfMostRecent(sales: DatedSale[], n: number): number {
  if (sales.length === 0 || n <= 0) return 0
  const recent = [...sales].sort((a, b) => b.soldAt.getTime() - a.soldAt.getTime()).slice(0, n)
  const newest = recent[0].soldAt.getTime()
  const spanFloor = newest - FMV_RECENT_SPAN_DAYS * 24 * 60 * 60 * 1000
  const bounded = recent.filter((s, i) => i < FMV_RECENT_MIN_N || s.soldAt.getTime() >= spanFloor)
  return medianOf(bounded.map(s => s.price))
}

// ── All Day's cent-level Moments: the last 3 sales, not 7 (2026-12-28) ──────────────
// At $0.05 to $0.25 a market move of two cents is 20 %, and seven sales trail it in both
// directions. Found in the weekly backtest: All Day HIGH was within 25 % on 75.0 % of 604
// sales over 21 days where a last-3 median scored 80.5 %. Snapshot age was not the cause
// (same gap with no sale since the snapshot), nor was the burst filter (+0.9 points at most).
//
// Backtest (All Day, last-7 median under $0.25, 7+ typical sales in 30 days, first sale of
// each run of trading, predicted from sales a day older or more; standard errors clustered
// by edition):
//                                      last 7   last 3   gain
//   prices falling (n 3,596)             47.0     50.8   +3.75 (se 0.86)   ratio 1.182 to 1.100
//   prices rising  (n 1,792)             64.7     70.3   +5.52 (se 1.10)   ratio 0.900 to 0.939
//   with the ask cap applied (n 1,261)   65.7     72.5   +6.8              WAPE 0.370 to 0.343
// From $0.25 up nothing is gained at $1 and over, and the $0.25 to $1 cells disagree with
// each other, so those keep 7. Under 7 sales was not tested and keeps the rule it has.
export const CENTS_MAX_USD = 0.25
export const CENTS_SALES_N = 3

export function typicalSalesPrice(sales: DatedSale[], shortWindowForCents: boolean): number {
  const usual = medianOfMostRecent(sales, FMV_RECENT_SALES_N)
  if (!shortWindowForCents || sales.length < FMV_RECENT_SALES_N || usual >= CENTS_MAX_USD) return usual
  return medianOfMostRecent(sales, CENTS_SALES_N)
}

// Plain median of a price array (no trimming). Returns 0 for an empty array.
export function medianOf(prices: number[]): number {
  if (prices.length === 0) return 0
  const s = [...prices].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid]
}

// Circulation-scaled low-serial cutoff. For unknown/zero circulation only the
// absolute floor applies (no print run to take a percentage of).
//
// `absoluteBand` (Candy, 2026-12-06): the band is serials 1..15 alone — no bottom-10 %-of-the-run band.
// On Candy that band carries no premium and excluding it starves thin editions of their only recent
// sales: over 46–100 days back, 177 sales of serials INSIDE the 10 % band (serial > 25) closed at 0.947 ×
// the typical-serial median built without them. With the band on, "Batman: The Legacy Cowl #1" (run
// ~11,000, band = serials ≤ ~1,100) published $6.18 for five days from September sales while #589 and
// #506 sold at $15.02 and $9.12. Simulated on Candy sales (each predicted from the edition's prior
// sales, serial > 25), abs-15 vs the 10 % band: last 45 d, in-band sales n 44 — MdAPE 57.4 % → 40.6 %,
// within ±25 % 11.4 % → 40.9 %; typical sales n 688 — 47.3 % → 46.3 %, 29.7 % → 30.5 %; 46–100 d back,
// typical n 5,646 — 45.0 % → 44.9 %; in-band n 177 — 47.5 % → 45.5 %. No cell got worse. The 25 % cap for
// small runs still applies, so a run of ≤ 150 is unchanged. No algo_version bump (one collection's
// parameter, like the 11-27 haircut exemption).
export function lowSerialThreshold(circ: number | null, absoluteBand = false): number {
  if (!circ || circ <= 0) return LOW_SERIAL_FLOOR_ABS
  const band = absoluteBand ? LOW_SERIAL_FLOOR_ABS : Math.max(LOW_SERIAL_FLOOR_ABS, Math.ceil(circ * LOW_SERIAL_PCT))
  const cap = Math.max(1, Math.floor(circ * LOW_SERIAL_CAP_PCT))
  return Math.min(band, cap)
}

// True when a sale's serial carries an outsized collector premium and must not
// set the typical-serial base. Null serials are treated as typical (kept).
export function isPremiumSerial(serial: number | null, circ: number | null, jersey: number | null, absoluteBand = false): boolean {
  if (serial == null) return false
  if (serial === 1) return true
  if (circ != null && circ > 0 && serial === circ) return true
  if (jersey != null && jersey > 0 && serial === jersey) return true
  return serial <= lowSerialThreshold(circ, absoluteBand)
}

// ── Sale bursts: 3+ sales of one edition inside 10 minutes ──────────────────────────
export const BURST_WINDOW_MS = 10 * 60 * 1000
export const BURST_MIN_SALES = 3

export interface BuyerSale extends SerialSale {
  buyer: string | null
}

// Indices of every sale that sits in a burst. `sorted` must be oldest first.
export function burstIndices(sorted: DatedSale[]): Set<number> {
  const inBurst = new Set<number>()
  for (let i = 0; i < sorted.length; i++) {
    const windowEnd = sorted[i].soldAt.getTime() + BURST_WINDOW_MS
    let end = i
    while (end < sorted.length && sorted[end].soldAt.getTime() <= windowEnd) end++
    if (end - i >= BURST_MIN_SALES) for (let j = i; j < end; j++) inBurst.add(j)
  }
  return inBurst
}

// One sale per buyer inside each burst; every sale outside a burst is kept.
//
// Why (2026-12-28, a collector's report): fmv-recalc dropped EVERY sale in a burst as a
// suspected wash trade without looking at who traded, so the busier an edition got, the less
// of its market the price could see. Herbert Jones S3 Base (51:2006) published $0.30, the
// median of 5 leftovers, while 34 of its 42 sales in 30 days were ignored and it was selling
// at $0.85-$1.00. Top Shot, 30 days to 12-28: 24 % of sales (27,243 of 115,227) were dropped,
// in 4,611 bursts; 68 of those bursts (1.5 %) had one address on both sides.
//
// Backtest (Top Shot, 30 days; the first typical sale of each run of trading, predicted from
// sales at least an hour older, editions with a burst in the window, n 28,090):
//                          within 25 %   WAPE    priced < 0.75x   > 1.25x
//   drop the burst             74.6      0.132        11.1          14.3
//   keep every sale            74.3      0.129         8.4          17.3   (n 28,172)
//   one sale per buyer         75.4      0.127        10.6          14.1
// Keeping every sale is not the fix: one buyer sweeping the order book pays more for each
// copy, so the last prints of a sweep run high. The buyer's sale used is the median of what
// they paid in that burst: a REAL sale (the lower middle one), so its serial stays true.
// A sale with no known buyer counts on its own. TOP SHOT ONLY: All Day was inconclusive
// (+0.5 pts, interval -0.7 to +1.6) and no other collection was tested.
export function oneVotePerBuyerInBursts<T extends BuyerSale>(sales: T[]): T[] {
  const sorted = [...sales].sort((a, b) => a.soldAt.getTime() - b.soldAt.getTime())
  const inBurst = burstIndices(sorted)
  if (inBurst.size === 0) return sorted
  const kept: T[] = []
  let burst: T[] = []
  const closeBurst = () => {
    const byBuyer = new Map<string, T[]>()
    for (const s of burst) {
      if (!s.buyer) { kept.push(s); continue }
      const list = byBuyer.get(s.buyer)
      if (list) list.push(s)
      else byBuyer.set(s.buyer, [s])
    }
    for (const list of byBuyer.values()) {
      list.sort((a, b) => a.price - b.price || a.soldAt.getTime() - b.soldAt.getTime())
      kept.push(list[Math.floor((list.length - 1) / 2)])
    }
    burst = []
  }
  for (let i = 0; i < sorted.length; i++) {
    if (!inBurst.has(i)) {
      closeBurst()
      kept.push(sorted[i])
      continue
    }
    // Two bursts can sit side by side with no quiet sale between them.
    if (burst.length > 0 && sorted[i].soldAt.getTime() - burst[burst.length - 1].soldAt.getTime() > BURST_WINDOW_MS) closeBurst()
    burst.push(sorted[i])
  }
  closeBurst()
  return kept.sort((a, b) => a.soldAt.getTime() - b.soldAt.getTime())
}

// Thin-window grail guard (audit 2026-06-09 — the "$9,000 S1 Jokić" class).
// Removes grail-serial / fat-finger spikes before WAP/median so the published FMV
// reflects the real market. capValue = 3x the survivor median; the caller applies
// it only when the cleaned set is too thin (< 2 sales) to trust the raw WAP.
//
// Every step here targets the HIGH side. There is deliberately NO absolute low-price
// floor: the 2026-08-02 audit (docs/fmv-dust-filter-decision-2026-08-02.md) removed a
// `price >= $0.50` drop that ran here as step 1. It discarded 46% of Top Shot and 76%
// of All Day 30d transactions — the real bottom of both order books, not noise (1,094
// distinct TS buyers below $0.50 in 30d, zero self-trades, and a price histogram that
// is continuous straight through the cut, whose mode is the $0.25 marketplace minimum)
// — and inflated published FMV to 1.55x (partially cut) / 2.28x (fully cut) the
// edition's own realized median, against 1.03x where it happened not to bite. The
// downside protection it was assumed to provide already exists in wapWithoutOutliers'
// 0.2x-median relative band; the high side is covered by steps 1-3 below. Do not
// reintroduce an absolute floor here — use a relative one if it is ever needed.
export function dampenGrailSpike(
  sales: SerialSale[],
  opts: { isCommonish: boolean },
): { cleaned: SerialSale[]; capValue: number } {
  let cleaned = sales.slice()
  if (cleaned.length <= 1) {
    const m = medianOf(cleaned.map(s => s.price))
    return { cleaned, capValue: m > 0 ? m * 3 : 0 }
  }

  // 1. Low-serial grail removal.
  for (let guard = 0; guard < 5 && cleaned.length >= 2; guard++) {
    let maxIdx = 0
    for (let i = 1; i < cleaned.length; i++) if (cleaned[i].price > cleaned[maxIdx].price) maxIdx = i
    const top = cleaned[maxIdx]
    const rest = cleaned.filter((_, i) => i !== maxIdx)
    const restMedian = medianOf(rest.map(s => s.price))
    if (top.serial != null && top.serial <= GRAIL_SERIAL_MAX && restMedian > 0 && top.price > restMedian * 3) {
      cleaned = rest
    } else {
      break
    }
  }

  // 2. Generic high-outlier removal with >= 3 corroborating normal sales.
  {
    const survivorMedian = medianOf(cleaned.map(s => s.price))
    if (survivorMedian > 0) {
      const normal = cleaned.filter(s => s.price <= survivorMedian * 5)
      if (normal.length >= 3 && normal.length < cleaned.length) cleaned = normal
    }
  }

  // 3. Commonish-tier thin-window safeguard.
  if (opts.isCommonish && cleaned.length >= 2 && cleaned.length <= 4) {
    const asc = [...cleaned].sort((a, b) => a.price - b.price)
    const lo = asc[0].price
    const hi = asc[asc.length - 1].price
    if (lo > 0 && hi > lo * 5) cleaned = asc.slice(0, asc.length - 1)
  }

  const finalMedian = medianOf(cleaned.map(s => s.price))
  return { cleaned, capValue: finalMedian > 0 ? finalMedian * 3 : 0 }
}
