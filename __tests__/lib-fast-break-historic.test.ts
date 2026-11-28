import { describe, it, expect } from "vitest"
import { bestHistoricLineup, fastBreakPoints, type HistoricLegend } from "@/lib/fast-break/historic"

// Fast Break Historic: pick 5 legends ≤ 350 Roster Points, maximise PTS+REB+2·AST+3·STL+3·BLK.

const L = (name: string, rp: number, pts: number, reb = 0, ast = 0, stl: number | null = 0, blk: number | null = 0): HistoricLegend =>
  ({ name, rp, pts, reb, ast, stl, blk })

function brute(pool: HistoricLegend[], budget: number) {
  let best = -1
  const n = pool.length
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
    for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      const pick = [a, b, c, d, e].map(i => pool[i])
      if (pick.reduce((s, p) => s + p.rp, 0) > budget) continue
      best = Math.max(best, pick.reduce((s, p) => s + fastBreakPoints(p), 0))
    }
  return best
}

describe("Fast Break Historic optimizer", () => {
  it("scores a card exactly as Top Shot does", () => {
    expect(fastBreakPoints(L("A B", 50, 30, 10, 5, 2, 1))).toBe(30 + 10 + 10 + 6 + 3)
  })

  it("matches brute force and never spends past the budget", () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280)
    for (let t = 0; t < 20; t++) {
      const pool = Array.from({ length: 14 }, (_, i) => L(`P ${i}`, 30 + Math.floor(rnd() * 70), Math.floor(rnd() * 35), Math.floor(rnd() * 12), Math.floor(rnd() * 10), Math.floor(rnd() * 3), Math.floor(rnd() * 3)))
      const r = bestHistoricLineup(pool, 300)
      const b = brute(pool, 300)
      if (b < 0) { expect(r).toBeNull(); continue }
      expect(r!.players).toHaveLength(5)
      expect(r!.rpUsed).toBeLessThanOrEqual(300)
      expect(r!.projectedPoints).toBeCloseTo(b, 6)
    }
  })

  it("prefers a cheaper legend when the star breaks the budget", () => {
    const pool = [L("Star Big", 200, 60), L("A A", 70, 30), L("B B", 70, 29), L("C C", 70, 28), L("D D", 70, 27), L("E E", 70, 26)]
    const r = bestHistoricLineup(pool, 350)!
    expect(r.players.map(p => p.name)).not.toContain("Star Big")
  })

  it("flags a lineup whose legends are missing steals/blocks as a LOWER BOUND, not an exact total", () => {
    const pool = [L("A A", 60, 30, 5, 5, null, null), L("B B", 60, 20), L("C C", 60, 20), L("D D", 60, 20), L("E E", 60, 20)]
    const r = bestHistoricLineup(pool, 350)!
    expect(r.projectedIsLowerBound).toBe(true)
    expect(r.players.find(p => p.name === "A A")!.fbpIsLowerBound).toBe(true)
  })

  it("returns null when fewer than five legends fit", () => {
    expect(bestHistoricLineup([L("A A", 60, 1), L("B B", 60, 1)], 350)).toBeNull()
    expect(bestHistoricLineup(Array.from({ length: 6 }, (_, i) => L(`X ${i}`, 100, 5)), 350)).toBeNull()
  })
})
