import { describe, it, expect } from "vitest"
import { HISTORIC_UNSHOWN_PER_LEGEND, bestHistoricLineup, bonusPoints, keepChecks, discountUpgrades, discountedRp, fastBreakPoints, projectedPoints, type HistoricLegend } from "@/lib/fast-break/historic"
import { scoreHistoricNights } from "@/lib/fast-break/historic"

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
      best = Math.max(best, pick.reduce((s, p) => s + projectedPoints(p), 0))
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
      expect(Math.abs(r!.projectedPoints - b)).toBeLessThan(0.051) // published total is rounded to 0.1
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

  it("adds Top Shot's double-double bonus: a 20-and-11 big projects above his card average", () => {
    const big = L("Big Man", 80, 21.8, 11.1, 2.5, 1.7, 3.1)
    expect(fastBreakPoints(big)).toBeCloseTo(52.3, 6) // the card's AVG
    expect(bonusPoints(big)).toBeGreaterThan(2.5)
    expect(bonusPoints(L("Guard Two", 60, 12, 3, 3, 1, 0))).toBeLessThan(0.3)
  })

  it("never picks a legend whose game has started, and keeps a started legend already in the lineup", () => {
    const pool = [
      L("Gone Early", 60, 40), // best on paper, but his game started and he is not in the lineup
      { ...L("Kept Inline", 80, 5), inLineup: true, started: true },
      L("A A", 60, 20), L("B B", 60, 19), L("C C", 60, 18), L("D D", 60, 17), L("E E", 60, 16),
    ].map(p => (p.name === "Gone Early" ? { ...p, started: true } : p))
    const r = bestHistoricLineup(pool, 350)!
    const names = r.players.map(p => p.name)
    expect(names).not.toContain("Gone Early")
    expect(names).toContain("Kept Inline")
    expect(r.players.find(p => p.name === "Kept Inline")!.locked).toBe(true)
    expect(r.rpUsed).toBeLessThanOrEqual(350)
  })

  it("computes a discounted price the way Top Shot's cards show it", () => {
    // Read off the 11-28 page: 99→89 (10 %), 84→76 (10 %), 75→67 (10 %), 76→72 (5 %), 70→63 (10 %).
    expect([discountedRp(99, 10), discountedRp(84, 10), discountedRp(75, 10), discountedRp(76, 5), discountedRp(70, 10)]).toEqual([89, 76, 67, 72, 63])
  })

  it("names the Moment upgrade that would unlock a better lineup", () => {
    // With the star, the cheapest lineup is 100 + 4×63 = 352 RP — 2 over; any discount brings him under the cap.
    const pool = [
      { ...L("Star Big", 100, 60), baseRp: 100, discountPct: 0 },
      L("A A", 63, 20), L("B B", 63, 19), L("C C", 63, 18), L("D D", 63, 17), L("E E", 63, 5),
    ]
    const before = bestHistoricLineup(pool, 350)!
    expect(before.players.map(p => p.name)).not.toContain("Star Big")
    const ups = discountUpgrades(pool, { budget: 350 })
    expect(ups[0]).toMatchObject({ name: "Star Big", rpNow: 100 })
    expect(ups[0].rpAfter).toBeLessThanOrEqual(98)
    expect(ups[0].gain).toBeGreaterThan(0)
    // The cheapest tier that gives a real gain is named, not the most expensive.
    expect(ups[0].pct).toBe(5)
  })
})


describe("keepChecks — advice about a lineup legend whose steals/blocks are hidden", () => {
  it("gives the steals+blocks a dropped lineup legend needs to match RPC's pick", () => {
    const pool = [
      { ...L("Guard Inline", 80, 14, 3, 4, null, null), inLineup: true }, // stats hidden in the slot
      L("Big One", 80, 30, 10, 3, 1, 1),
      L("A A", 60, 20, 5, 4, 1, 1), L("B B", 60, 19, 5, 4, 1, 1), L("C C", 60, 18, 5, 4, 1, 1), L("D D", 60, 17, 5, 4, 1, 1),
    ]
    const best = bestHistoricLineup(pool, 350)!
    expect(best.players.map(p => p.name)).not.toContain("Guard Inline")
    const [k] = keepChecks(pool, 350)
    expect(k.name).toBe("Guard Inline")
    expect(k.gap).toBeGreaterThan(0)
    expect(k.breakEvenStlBlk).toBeCloseTo(k.gap / 3, 1)
  })

  it("says nothing about a legend whose full stats are known, or one RPC keeps, or one already locked", () => {
    const pool = [
      { ...L("Known Stats", 80, 5, 1, 1, 0, 0), inLineup: true },
      { ...L("Locked In", 60, 5, 1, 1, null, null), inLineup: true, started: true },
      L("A A", 60, 20), L("B B", 60, 19), L("C C", 60, 18), L("D D", 60, 17), L("E E", 60, 16),
    ]
    expect(keepChecks(pool, 350)).toEqual([])
  })
})


describe("scoreHistoricNights", () => {
  const leg = (name: string, pts: number, stl: number | null = 1, blk: number | null = 1) => ({ name, rp: 60, pts, reb: 5, ast: 3, stl, blk })
  it("projects from that night's cards only, and marks a floor when a card is missing or lacks STL/BLK", () => {
    const pool = new Map([["2026-11-27", [leg("A A", 30), leg("B B", 20, null, null)]], ["2026-11-28", [leg("A A", 99)]]])
    const [n] = scoreHistoricNights([{ date: "2026-11-27", rank: 5, points: 100, winnerPoints: 120, bestPossible: 130, legends: [{ name: "A A", points: 60 }, { name: "B B", points: 40 }] }], pool)
    // 11-27's 30-point card, not 11-28's 99 (re-pinned 2027-01-01 for the calibration term: the value, not a band)
    expect(n.legends[0].projected).toBeCloseTo(projectedPoints(leg("A A", 30)), 1)
    expect(n.legends[0].projected).toBeLessThan(projectedPoints(leg("A A", 99)) - 50)
    expect(n.projectedIsLowerBound).toBe(true)
    expect(n.projected).toBeCloseTo((n.legends[0].projected ?? 0) + (n.legends[1].projected ?? 0), 0)
  })
  it("has no projection for a night with no synced cards", () => {
    const [n] = scoreHistoricNights([{ date: "2026-11-20", rank: null, points: 150, winnerPoints: null, bestPossible: null, legends: [{ name: "X X", points: 30 }] }], new Map())
    expect(n.projected).toBeNull()
  })
})

describe("Historic calibration (2027-01-01)", () => {
  const L = (name: string, rp: number, pts: number, reb = 5, ast = 3, stl: number | null = 1, blk: number | null = 1): HistoricLegend => ({ name, rp, pts, reb, ast, stl, blk })
  it("projects card AVG + expected bonus + the measured unshown term, for every legend alike", () => {
    const big = L("Big Man", 80, 21.8, 11.1, 2.5, 1.7, 3.1)
    expect(projectedPoints(big)).toBeCloseTo(fastBreakPoints(big) + bonusPoints(big) + HISTORIC_UNSHOWN_PER_LEGEND, 9)
    expect(HISTORIC_UNSHOWN_PER_LEGEND).toBeLessThan(0)
  })
  it("never changes WHICH five the optimiser picks — only the total, by 5 x the term", () => {
    const pool = [L("A A", 90, 30, 10, 5), L("B B", 80, 25, 12, 2), L("C C", 70, 22, 4, 9), L("D D", 60, 18), L("E E", 50, 15), L("F F", 40, 14), L("G G", 75, 24, 11, 3)]
    const r = bestHistoricLineup(pool, 350)!
    const names = r.players.map(p => p.name).sort()
    const cardAndBonus = r.players.reduce((a, p) => a + fastBreakPoints(p) + bonusPoints(p), 0)
    expect(r.projectedPoints).toBeCloseTo(cardAndBonus + 5 * HISTORIC_UNSHOWN_PER_LEGEND, 1)
    // brute force on card + bonus alone (no term) picks the same five
    let best = -Infinity, bestSet = ""
    const idx = pool.map((_, i) => i)
    const combos = (k: number, from: number, acc: number[]): number[][] => k === 0 ? [acc] : idx.slice(from).flatMap(i => combos(k - 1, i + 1, [...acc, i]))
    for (const c of combos(5, 0, [])) {
      if (c.reduce((a, i) => a + pool[i].rp, 0) > 350) continue
      const v = c.reduce((a, i) => a + fastBreakPoints(pool[i]) + bonusPoints(pool[i]), 0)
      if (v > best + 1e-9) { best = v; bestSet = c.map(i => pool[i].name).sort().join(",") }
    }
    expect(names.join(",")).toBe(bestSet)
  })
})
