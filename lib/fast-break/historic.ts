// lib/fast-break/historic.ts
//
// Top Shot Fast Break HISTORIC (nbatopshot.com/fastbreak?league=simulation): simulated games
// between franchise legends, built from career averages with variance. Pick five legends whose
// Roster Points total at most 350; the daily contest is "Score the most Fast Break Points" (prizes
// for the top 20 each night, top 100 for the run; tied entrants share the places they cover).
//
// Rules as Top Shot's own page states them (read 2026-11-28 ~3:40 PM PT):
//   * Scoring: Point +1 · Rebound +1 · Assist +2 · Steal +3 · Block +3 · Turnover −1 ·
//     Three-pointer made +0.5 · Double-double +5 · Triple-double +10.
//   * Collector discount: the best tier you own of a legend sets his rate — Common/Fandom 5 %,
//     Rare 10 %, Legendary 15 %, Ultimate 20 % — for that legend only. The card shows both
//     ("89 Roster Points, down from 99 with a 10% Collector discount"); every card read fits
//     discounted = base − round(base × rate).
//   * Games lock one by one through the evening; a card whose game has started reads
//     "Game started" and can no longer be picked or swapped out.
//
// The card's AVG is PTS + REB + 2·AST + 3·STL + 3·BLK (exact on all 45 cards read 11-28) — it
// leaves out turnovers, threes and the double-/triple-double bonuses. The cards show no TOV or 3PM,
// so neither is modelled per legend (the CALIBRATION below covers them on average); the bonuses are estimated from PTS/REB/AST/STL/BLK
// (each stat Poisson around its average, independent). ⚠ Whether a triple-double also earns the
// double-double +5 is not stated; RPC assumes it does (stacked) — at these averages it moves a
// projection by well under a point.
//
// CALIBRATION (2027-01-01, Trevor: "Figure it out"). Over 130 legend-nights Nov 26 - Jan 1 (every legend Trevor
// fielded on a night whose cards were synced), a legend scored 1.5 below his card AVG on average, and 4.3 below
// card AVG + the bonus above (SE 0.95; 4.45 and 4.19 in the two halves). The simulation pays what the card
// does not show (turnovers at -1, threes at +0.5) and double-doubles less often than independent Poisson stats
// predict, and together that nets to about -4.3 a legend. So RPC's projection adds HISTORIC_UNSHOWN_PER_LEGEND.
// It is the same for every legend, so it never changes which five the optimiser picks, the gap a keep check
// shows, or what a discount upgrade gains; it only makes the total honest (the page read "26.6 fewer points
// than RPC projected" over 10 nights before it). A per-assist turnover term was tried (-3.09 - 0.39 x AST):
// error 8.68 vs 8.71 for the flat term, not worth a ranking change on this sample. Re-measure with
// SQL on fast_break_historic_results x fast_break_historic_pool once the sample doubles.
//
// A legend already in the saved lineup can show without STL/BLK (the lineup panel lists only
// PTS/REB/AST); his points are then a lower bound.

export const HISTORIC_BUDGET = 350
export const HISTORIC_LINEUP_SIZE = 5
export const DOUBLE_DOUBLE_BONUS = 5
export const TRIPLE_DOUBLE_BONUS = 10
/** What the simulation paid per legend beyond card AVG + expected bonus, measured 2027-01-01 (see header). */
export const HISTORIC_UNSHOWN_PER_LEGEND = -4.3
/** Collector-discount rate by the best tier owned (percent). */
export const DISCOUNT_TIERS: Array<{ tier: string; pct: number }> = [
  { tier: "Common or Fandom", pct: 5 },
  { tier: "Rare", pct: 10 },
  { tier: "Legendary", pct: 15 },
  { tier: "Ultimate", pct: 20 },
]

export type HistoricLegend = {
  name: string
  rp: number
  pts: number
  reb: number
  ast: number
  stl: number | null
  blk: number | null
  /** In the collector's saved lineup on Top Shot. */
  inLineup?: boolean
  /** Roster Points before the collector discount (null when the reader did not send it). */
  baseRp?: number | null
  /** The discount the collector already gets on this legend, percent. */
  discountPct?: number | null
  /** His simulated game has started: he cannot be picked, and if in the lineup cannot leave it. */
  started?: boolean | null
}

/** The card's AVG: PTS + REB + 2·AST + 3·STL + 3·BLK (a missing STL/BLK counts 0). */
export function fastBreakPoints(p: Pick<HistoricLegend, "pts" | "reb" | "ast" | "stl" | "blk">): number {
  return p.pts + p.reb + 2 * p.ast + 3 * (p.stl ?? 0) + 3 * (p.blk ?? 0)
}

/** P(X ≥ k) for X ~ Poisson(mean). */
function poissonAtLeast(mean: number, k: number): number {
  if (!(mean > 0)) return 0
  let term = Math.exp(-mean)
  let below = 0
  for (let i = 0; i < k; i++) {
    below += term
    term *= mean / (i + 1)
  }
  return Math.min(1, Math.max(0, 1 - below))
}

/** Expected double-/triple-double bonus from a legend's averages (see header). */
export function bonusPoints(p: Pick<HistoricLegend, "pts" | "reb" | "ast" | "stl" | "blk">): number {
  const q = [p.pts, p.reb, p.ast, p.stl ?? 0, p.blk ?? 0].map(m => poissonAtLeast(m, 10))
  // Distribution of how many categories reach 10 (independent Bernoullis).
  let dist = [1]
  for (const x of q) {
    const next = Array(dist.length + 1).fill(0)
    dist.forEach((v, i) => {
      next[i] += v * (1 - x)
      next[i + 1] += v * x
    })
    dist = next
  }
  const atLeast = (n: number) => dist.slice(n).reduce((a, b) => a + b, 0)
  return DOUBLE_DOUBLE_BONUS * atLeast(2) + TRIPLE_DOUBLE_BONUS * atLeast(3)
}

/** RPC's projection for one legend: the card's AVG, plus the expected bonus, plus the measured unshown term. */
export function projectedPoints(p: HistoricLegend): number {
  return fastBreakPoints(p) + bonusPoints(p) + HISTORIC_UNSHOWN_PER_LEGEND
}

/** Discounted Roster Points as Top Shot computes them: base − round(base × rate). */
export function discountedRp(baseRp: number, pct: number): number {
  return baseRp - Math.round((baseRp * pct) / 100)
}

export type HistoricPick = HistoricLegend & {
  /** Card AVG (no bonuses). */
  fbp: number
  /** fbp + expected double-/triple-double bonus + HISTORIC_UNSHOWN_PER_LEGEND. */
  projected: number
  fbpIsLowerBound: boolean
  /** Already in the lineup and his game has started — Top Shot keeps him there. */
  locked: boolean
}

export type HistoricLineup = {
  players: HistoricPick[]
  rpUsed: number
  projectedPoints: number
  /** True when any pick's points are a lower bound (saved-lineup legend without STL/BLK). */
  projectedIsLowerBound: boolean
}

/**
 * Highest projected total of exactly `size` legends within `budget` Roster Points, honouring
 * what has already locked: a legend whose game started is unavailable unless he is in the saved
 * lineup, in which case he is kept. Exact (dynamic programme over count × RP over the free
 * legends); ties broken by fewer RP then name order, so the same pool always gives the same lineup.
 */
export function bestHistoricLineup(
  pool: HistoricLegend[],
  budget = HISTORIC_BUDGET,
  size = HISTORIC_LINEUP_SIZE,
): HistoricLineup | null {
  const ok = pool.filter(p => Number.isFinite(p.rp) && p.rp > 0 && p.rp <= budget)
  const locked = ok.filter(p => p.started && p.inLineup)
  const free = ok
    .filter(p => !p.started)
    .slice()
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const lockedRp = locked.reduce((a, p) => a + Math.round(p.rp), 0)
  const slots = size - locked.length
  const left = budget - lockedRp
  if (slots < 0 || left < 0 || free.length < slots) return null
  const val = free.map(projectedPoints)
  const rp = free.map(p => Math.round(p.rp))
  type Cell = { v: number; picks: number[] } | null
  const best: Cell[][] = Array.from({ length: slots + 1 }, () => Array<Cell>(left + 1).fill(null))
  best[0][0] = { v: 0, picks: [] }
  for (let i = 0; i < free.length; i++) {
    for (let k = Math.min(slots, i + 1); k >= 1; k--) {
      for (let c = left; c >= rp[i]; c--) {
        const prev = best[k - 1][c - rp[i]]
        if (!prev) continue
        const v = prev.v + val[i]
        const cur = best[k][c]
        if (!cur || v > cur.v + 1e-9) best[k][c] = { v, picks: [...prev.picks, i] }
      }
    }
  }
  let pick: { v: number; picks: number[]; c: number } | null = null
  for (let c = 0; c <= left; c++) {
    const cell = best[slots][c]
    if (cell && (!pick || cell.v > pick.v + 1e-9)) pick = { ...cell, c }
  }
  if (!pick) return null
  const toPick = (p: HistoricLegend, isLocked: boolean): HistoricPick => ({
    ...p,
    fbp: Math.round(fastBreakPoints(p) * 10) / 10,
    projected: Math.round(projectedPoints(p) * 10) / 10,
    fbpIsLowerBound: p.stl == null || p.blk == null,
    locked: isLocked,
  })
  const players = [...locked.map(p => toPick(p, true)), ...pick.picks.map(i => toPick(free[i], false))]
  players.sort((a, b) => b.projected - a.projected)
  const total = locked.reduce((a, p) => a + projectedPoints(p), 0) + pick.v
  return {
    players,
    rpUsed: lockedRp + pick.c,
    projectedPoints: Math.round(total * 10) / 10,
    projectedIsLowerBound: players.some(p => p.fbpIsLowerBound),
  }
}

export type DiscountUpgrade = {
  name: string
  /** The tier to own (its rate beats the collector's current one). */
  tier: string
  pct: number
  rpNow: number
  rpAfter: number
  /** Projected points the best lineup gains with that discount. */
  gain: number
}

/**
 * Which single Moment upgrade would most improve tonight's best lineup: for every legend still
 * pickable whose undiscounted RP is known, try each better discount tier from the cheapest up,
 * re-run the optimizer with his lowered RP, and keep the FIRST (cheapest-to-own) tier that gains
 * at least `minGain` points — a Common of a player costs far less than his Ultimate. Returns at
 * most `limit` legends, largest gain first.
 */
export function discountUpgrades(
  pool: HistoricLegend[],
  { budget = HISTORIC_BUDGET, size = HISTORIC_LINEUP_SIZE, limit = 3, minGain = 0.5 } = {},
): DiscountUpgrade[] {
  const base = bestHistoricLineup(pool, budget, size)
  if (!base) return []
  const out: DiscountUpgrade[] = []
  pool.forEach((p, idx) => {
    if (p.started || p.baseRp == null) return
    const now = p.discountPct ?? 0
    let bestFor: DiscountUpgrade | null = null
    for (const t of DISCOUNT_TIERS) {
      if (t.pct <= now) continue
      const rpAfter = discountedRp(p.baseRp, t.pct)
      if (rpAfter >= p.rp) continue
      const trial = pool.map((q, j) => (j === idx ? { ...q, rp: rpAfter } : q))
      const lu = bestHistoricLineup(trial, budget, size)
      if (!lu) continue
      const gain = Math.round((lu.projectedPoints - base.projectedPoints) * 10) / 10
      if (gain >= minGain) {
        bestFor = { name: p.name, tier: t.tier, pct: t.pct, rpNow: p.rp, rpAfter, gain }
        break
      }
    }
    if (bestFor) out.push(bestFor)
  })
  return out.sort((a, b) => b.gain - a.gain || (a.name < b.name ? -1 : 1)).slice(0, limit)
}

export type KeepCheck = {
  name: string
  /** RPC's pick minus the best lineup that keeps him (projected points, his STL/BLK counted as 0). */
  gap: number
  /** Steals + blocks per game at which keeping him matches RPC's pick (each is worth 3). */
  breakEvenStlBlk: number
}

/**
 * For each saved-lineup legend RPC would DROP whose steals/blocks Top Shot did not show (a lineup
 * slot hides them): how much better RPC's pick is than the best lineup that keeps him, and the
 * steals + blocks per game he would need to close that gap. RPC cannot see those two stats for
 * him, so this is the honest form of the advice — never a recommendation built on a zero.
 */
export function keepChecks(pool: HistoricLegend[], budget = HISTORIC_BUDGET, size = HISTORIC_LINEUP_SIZE): KeepCheck[] {
  const best = bestHistoricLineup(pool, budget, size)
  if (!best) return []
  const picked = new Set(best.players.map(p => p.name))
  const out: KeepCheck[] = []
  for (const p of pool) {
    if (!p.inLineup || p.started || picked.has(p.name)) continue
    if (p.stl != null && p.blk != null) continue
    // "Keep him" = treat him as locked into the lineup and fill the rest optimally.
    const forced = bestHistoricLineup(pool.map(q => (q.name === p.name ? { ...q, started: true, inLineup: true } : q)), budget, size)
    if (!forced) continue
    const gap = Math.round((best.projectedPoints - forced.projectedPoints) * 10) / 10
    out.push({ name: p.name, gap, breakEvenStlBlk: Math.round((gap / 3) * 10) / 10 })
  }
  return out.sort((a, b) => a.gap - b.gap)
}

/** A finished Historic night as Top Shot showed it (fast_break_historic_results, 2026-11-28). */
export type HistoricResult = {
  date: string
  rank: number | null
  points: number | null
  winnerPoints: number | null
  bestPossible: number | null
  legends: Array<{ name: string; points: number }>
}

export type ScoredHistoricNight = {
  date: string
  rank: number | null
  points: number | null
  winnerPoints: number | null
  bestPossible: number | null
  /** RPC's projection for the five the collector fielded, from that night's synced cards. */
  projected: number | null
  /** Some legend had no STL/BLK (or no synced card): the projection is a floor. */
  projectedIsLowerBound: boolean
  /** Per legend, actual vs RPC's projection (null projection = his card was never synced). */
  legends: Array<{ name: string; points: number; projected: number | null }>
}

/**
 * Score finished nights against RPC's projection (2026-11-28). The projection is rebuilt from the
 * cards synced for THAT night (`poolByDate`), never from a later night's, so it is what RPC could
 * have said before tip-off. A night with no synced card for any of its legends has projected null.
 */
export function scoreHistoricNights(
  results: HistoricResult[],
  poolByDate: Map<string, HistoricLegend[]>,
): ScoredHistoricNight[] {
  return results.map(r => {
    const pool = new Map((poolByDate.get(r.date) ?? []).map(p => [p.name, p]))
    let projected = 0
    let found = 0
    let lowerBound = false
    const legends = r.legends.map(l => {
      const p = pool.get(l.name)
      if (!p) { lowerBound = true; return { name: l.name, points: l.points, projected: null } }
      const v = projectedPoints(p)
      if (p.stl == null || p.blk == null) lowerBound = true
      projected += v
      found++
      return { name: l.name, points: l.points, projected: Math.round(v * 10) / 10 }
    })
    return {
      date: r.date,
      rank: r.rank,
      points: r.points,
      winnerPoints: r.winnerPoints,
      bestPossible: r.bestPossible,
      projected: found ? Math.round(projected * 10) / 10 : null,
      projectedIsLowerBound: lowerBound,
      legends,
    }
  })
}
