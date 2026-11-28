// lib/fast-break/historic.ts
//
// Top Shot Fast Break HISTORIC (nbatopshot.com/fastbreak?league=simulation, read 2026-11-28):
// simulated games between franchise legends. Pick five legends whose Roster Points total at most
// 350; the highest Fast Break Points total wins the night. Owning a Moment of a legend cuts his
// Roster Points (Common/Fandom 5 %, Rare 10 %, Legendary 15 %, Ultimate 20 %) — the RP the page
// shows the collector already carries that discount, so RPC takes it as read.
//
// Fast Break Points per player = PTS + REB + 2·AST + 3·STL + 3·BLK. Fitted to all 45 cards on the
// 11-28 page (PTS/REB/AST/STL/BLK against the card's AVG): exact, residual 0.0 on every card.
//
// The pool is only tonight's franchises (the page lists the legends of tonight's real NBA
// matchups). A legend already in the collector's saved lineup is shown without STL/BLK, so his
// points are a lower bound (PTS + REB + 2·AST) until he is taken out of the lineup on Top Shot.

export const HISTORIC_BUDGET = 350
export const HISTORIC_LINEUP_SIZE = 5

export type HistoricLegend = {
  name: string
  rp: number
  pts: number
  reb: number
  ast: number
  stl: number | null
  blk: number | null
  /** In the collector's saved lineup on Top Shot (STL/BLK not shown there). */
  inLineup?: boolean
}

export function fastBreakPoints(p: Pick<HistoricLegend, "pts" | "reb" | "ast" | "stl" | "blk">): number {
  return p.pts + p.reb + 2 * p.ast + 3 * (p.stl ?? 0) + 3 * (p.blk ?? 0)
}

export type HistoricLineup = {
  players: Array<HistoricLegend & { fbp: number; fbpIsLowerBound: boolean }>
  rpUsed: number
  projectedPoints: number
  /** True when any pick's points are a lower bound (saved-lineup legend without STL/BLK). */
  projectedIsLowerBound: boolean
}

/**
 * Highest projected Fast Break Points total of exactly `size` legends within `budget` Roster
 * Points. Exact (dynamic programme over count × RP), ties broken by fewer RP then name order, so
 * the same pool always gives the same lineup.
 */
export function bestHistoricLineup(
  pool: HistoricLegend[],
  budget = HISTORIC_BUDGET,
  size = HISTORIC_LINEUP_SIZE,
): HistoricLineup | null {
  const legends = pool
    .filter(p => Number.isFinite(p.rp) && p.rp > 0 && p.rp <= budget)
    .slice()
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  if (legends.length < size) return null
  const val = legends.map(fastBreakPoints)
  const rp = legends.map(p => Math.round(p.rp))
  // best[k][c] = best points using k legends with exactly c RP; keep the chosen set as a bitmask
  // string of indexes (pool is ~50, so a small array is fine).
  type Cell = { v: number; picks: number[] } | null
  const best: Cell[][] = Array.from({ length: size + 1 }, () => Array<Cell>(budget + 1).fill(null))
  best[0][0] = { v: 0, picks: [] }
  for (let i = 0; i < legends.length; i++) {
    for (let k = Math.min(size, i + 1); k >= 1; k--) {
      for (let c = budget; c >= rp[i]; c--) {
        const prev = best[k - 1][c - rp[i]]
        if (!prev) continue
        const v = prev.v + val[i]
        const cur = best[k][c]
        if (!cur || v > cur.v + 1e-9) best[k][c] = { v, picks: [...prev.picks, i] }
      }
    }
  }
  let pick: { v: number; picks: number[]; c: number } | null = null
  for (let c = 0; c <= budget; c++) {
    const cell = best[size][c]
    if (cell && (!pick || cell.v > pick.v + 1e-9)) pick = { ...cell, c }
  }
  if (!pick) return null
  const players = pick.picks.map(i => ({
    ...legends[i],
    fbp: Math.round(val[i] * 10) / 10,
    fbpIsLowerBound: legends[i].stl == null || legends[i].blk == null,
  }))
  players.sort((a, b) => b.fbp - a.fbp)
  return {
    players,
    rpUsed: pick.c,
    projectedPoints: Math.round(pick.v * 10) / 10,
    projectedIsLowerBound: players.some(p => p.fbpIsLowerBound),
  }
}
