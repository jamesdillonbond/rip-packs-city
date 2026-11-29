// Regular-season Fast Break (2026-27) optimizer: nightly combined-stat targets.
import { describe, expect, it } from "vitest"
import {
  planTwoNights,
  bvnCdf,
  statCorrelation,
  runHasCaptain,
  buildThresholdLineup,
  lineupOutlook,
  normCdf,
  usesForMoment,
  type ThresholdPlayer,
} from "@/lib/fast-break/threshold-optimizer"

function player(id: string, proj: ThresholdPlayer["proj"], extra: Partial<ThresholdPlayer> = {}): ThresholdPlayer {
  return {
    nbaPlayerId: id,
    fullName: id,
    teamAbbr: "AAA",
    proj,
    injuryStatus: "ACTIVE",
    remainingUses: 2,
    totalUses: 2,
    highestTier: "COMMON",
    bestMomentId: `m-${id}`,
    bestSerial: 100,
    gameId: "g1",
    opponentTeamAbbr: "BBB",
    ...extra,
  }
}

describe("normCdf", () => {
  it("matches the standard normal at known points", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6)
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3)
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 3)
  })
})

describe("lineupOutlook", () => {
  it("weights the Captain 1.5x toward every target", () => {
    const a = player("a", { pts: 20 })
    const b = player("b", { pts: 10 })
    const none = lineupOutlook([a, b], null, { pts: 30 })
    const capA = lineupOutlook([a, b], "a", { pts: 30 })
    expect(none.targets[0].projected).toBe(30)
    expect(capA.targets[0].projected).toBe(40)
    expect(capA.probability).toBeGreaterThan(none.probability)
  })

  it("multiplies the odds across targets, so two targets are never easier than one", () => {
    const ps = [player("a", { fg3m: 4, fg3a: 9 }), player("b", { fg3m: 3, fg3a: 8 })]
    const one = lineupOutlook(ps, null, { fg3m: 6 }).probability
    const two = lineupOutlook(ps, null, { fg3m: 6, fg3a: 16 }).probability
    expect(two).toBeLessThanOrEqual(one)
  })
})

describe("no Captain in the 2026-27 regular season", () => {
  it("runHasCaptain is false for every thresholds run whatever the row's flag says", () => {
    expect(runHasCaptain({ objective: "thresholds", has_captain: true })).toBe(false)
    expect(runHasCaptain({ objective: "max_points", has_captain: true })).toBe(true)
    expect(runHasCaptain({ objective: "max_points", has_captain: false })).toBe(false)
  })
})

describe("buildThresholdLineup", () => {
  const targets = { reb: 40 }
  const slate = [
    player("big1", { reb: 12 }), player("big2", { reb: 11 }), player("big3", { reb: 10 }),
    player("big4", { reb: 9 }), player("big5", { reb: 8 }), player("guard", { reb: 3 }),
    player("hurt", { reb: 15 }, { injuryStatus: "OUT" }),
    player("spent", { reb: 14 }, { remainingUses: 0 }),
  ]

  it("picks the five most likely to clear the target and never an OUT or spent player", () => {
    const L = buildThresholdLineup(slate, targets, { hasCaptain: true })!
    const ids = L.players.map(p => p.nbaPlayerId).sort()
    expect(ids).toEqual(["big1", "big2", "big3", "big4", "big5"])
    expect(ids).not.toContain("hurt")
    expect(ids).not.toContain("spent")
    expect(L.captainNbaPlayerId).toBe("big1")
    expect(L.bench?.nbaPlayerId).toBe("guard")
    expect(L.winProbability).toBeGreaterThan(0.5)
  })

  it("returns null when fewer than five players can play — an honest 'not enough', not a short lineup", () => {
    expect(buildThresholdLineup(slate, targets)!.captainNbaPlayerId).toBeNull() // no Captain unless asked
    expect(buildThresholdLineup(slate.slice(0, 4), targets)).toBeNull()
  })

  it("returns null with no targets rather than inventing an objective", () => {
    expect(buildThresholdLineup(slate, {})).toBeNull()
  })

  it("saves a scarce play when an unlimited Moment gives the same odds", () => {
    const easy = { pts: 20 }
    const ps = [
      player("a", { pts: 30 }), player("b", { pts: 30 }), player("c", { pts: 30 }), player("d", { pts: 30 }),
      player("scarce", { pts: 30 }, { remainingUses: 1, totalUses: 4 }),
      player("free", { pts: 30 }, { remainingUses: null, totalUses: null }),
    ]
    const L = buildThresholdLineup(ps, easy)!
    const ids = L.players.map(p => p.nbaPlayerId)
    expect(ids).toContain("free")
    expect(ids).not.toContain("scarce")
  })

  it("is deterministic for the same inputs", () => {
    const a = buildThresholdLineup(slate, targets)!
    const b = buildThresholdLineup(slate.slice().reverse(), targets)!
    expect(a.players.map(p => p.nbaPlayerId).sort()).toEqual(b.players.map(p => p.nbaPlayerId).sort())
    expect(a.captainNbaPlayerId).toBe(b.captainNbaPlayerId)
  })
})

describe("usesForMoment (2026-27: higher of price band and tier)", () => {
  it("applies Top Shot's price bands", () => {
    expect(usesForMoment(5, "COMMON")).toBe(1)
    expect(usesForMoment(25, "COMMON")).toBe(2)
    expect(usesForMoment(75, "COMMON")).toBe(3)
    expect(usesForMoment(500, "COMMON")).toBe(4)
    expect(usesForMoment(5000, "COMMON")).toBeNull()
  })
  it("lets the tier win when it is higher — a $9 Rare gets two, a $75 Rare three", () => {
    expect(usesForMoment(9, "RARE")).toBe(2)
    expect(usesForMoment(75, "RARE")).toBe(3)
  })
  it("treats an Ultimate as unlimited", () => {
    expect(usesForMoment(1, "ULTIMATE")).toBeNull()
  })
  it("gives a Legendary four plays — measured against Top Shot's own counts, 116/116", () => {
    expect(usesForMoment(155, "LEGENDARY")).toBe(4)
  })
  it("treats a Moment with no established average sale price as unlimited (Hall of Fame)", () => {
    expect(usesForMoment(null, "COMMON")).toBeNull()
    expect(usesForMoment(0, "RARE")).toBeNull()
  })
})

describe("correlated targets (bivariate normal)", () => {
  // Reference by direct integration: P(X<=x, Y<=y) = ∫_{-∞}^{x} φ(u) Φ((y - r u)/√(1-r²)) du.
  const ref = (x: number, y: number, r: number) => {
    let s = 0
    const lo = -9, n = 8000, du = (x - lo) / n
    for (let i = 0; i < n; i++) {
      const u = lo + (i + 0.5) * du
      s += (Math.exp(-u * u / 2) / Math.sqrt(2 * Math.PI)) * normCdf((y - r * u) / Math.sqrt(1 - r * r)) * du
    }
    return s
  }
  it("matches direct integration across every branch of the algorithm", () => {
    for (const r of [0, 0.1, 0.5, 0.67, 0.76, 0.94, 0.99, -0.3, -0.95])
      for (const [x, y] of [[0, 0], [1, -0.5], [-1.2, 0.8], [2, 2], [0.3, 1.7]])
        expect(Math.abs(bvnCdf(x, y, r) - ref(x, y, r))).toBeLessThan(1e-4)
    expect(bvnCdf(0, 0, 0.5)).toBeCloseTo(0.25 + Math.asin(0.5) / (2 * Math.PI), 8)
  })

  it("gives 3PM + 3PA a higher joint chance than multiplying them, and leaves unrelated stats independent", () => {
    expect(statCorrelation("fg3m", "fg3a")).toBeCloseTo(0.67)
    expect(statCorrelation("blk", "tov")).toBe(0)
    const p = (id: string) => ({
      nbaPlayerId: id, fullName: id, teamAbbr: "POR", proj: { fg3m: 2.2, fg3a: 4.4, blk: 1, tov: 2 }, injuryStatus: null,
      remainingUses: null, totalUses: null, highestTier: "COMMON", bestMomentId: "", bestSerial: 0, gameId: "g", opponentTeamAbbr: "",
    })
    const five = ["a", "b", "c", "d", "e"].map(p)
    const both = lineupOutlook(five, null, { fg3m: 11, fg3a: 22 })
    const product = both.targets[0].probability * both.targets[1].probability
    expect(both.probability).toBeGreaterThan(product + 0.02)
    expect(both.probability).toBeLessThanOrEqual(Math.min(...both.targets.map(t => t.probability)) + 1e-9)
    const indep = lineupOutlook(five, null, { blk: 5, tov: 10 })
    expect(indep.probability).toBeCloseTo(indep.targets[0].probability * indep.targets[1].probability, 9)
  })
})

describe("planTwoNights (look one night ahead)", () => {
  const mk = (id: string, pts: number, reb: number, uses: number | null) => ({
    nbaPlayerId: id, fullName: id, teamAbbr: "POR", proj: { pts, reb }, injuryStatus: null,
    remainingUses: uses, totalUses: uses, highestTier: "RARE", bestMomentId: "", bestSerial: 0, gameId: "g", opponentTeamAbbr: "",
  })
  // Tonight: 95 points. Big has the most points but one play left — and he is the only real
  // rebounder for tomorrow's 40 rebounds.
  const tonight = [mk("big", 26, 14, 1), mk("a", 21, 4, null), mk("b", 21, 4, null), mk("c", 21, 4, null), mk("d", 21, 4, null), mk("e", 20, 4, null), mk("f", 20, 4, null)]
  const tomorrow = tonight.map(p => ({ ...p, proj: { reb: p.proj.reb, pts: p.proj.pts } }))

  it("holds a one-play player for tomorrow when that wins more nights over the two", () => {
    const plan = planTwoNights(tonight, { pts: 95 }, tomorrow, { reb: 26 }, { lineupSize: 5 })!
    expect(plan.heldForTomorrow.map(p => p.nbaPlayerId)).toEqual(["big"])
    expect(plan.tonight.players.map(p => p.nbaPlayerId)).not.toContain("big")
    expect(plan.expectedNights).toBeGreaterThan(plan.greedyExpectedNights + 0.02)
  })

  it("plays tonight's best when tomorrow does not need anyone it would spend", () => {
    const plan = planTwoNights(tonight, { pts: 95 }, tomorrow, { pts: 90 }, { lineupSize: 5 })!
    expect(plan.heldForTomorrow).toEqual([])
    expect(plan.expectedNights).toBeCloseTo(plan.greedyExpectedNights, 9)
  })

  it("never spends a play that is not there: unlimited Moments are free to play both nights", () => {
    const unlimited = tonight.map(p => ({ ...p, remainingUses: null }))
    const plan = planTwoNights(unlimited, { pts: 95 }, unlimited.map(p => ({ ...p })), { reb: 26 }, { lineupSize: 5 })!
    expect(plan.heldForTomorrow).toEqual([])
  })

describe("locked starters and bench (2026-11-28)", () => {
  const P = (id: string, threes: number, extra: Record<string, unknown> = {}) => ({
    nbaPlayerId: id, fullName: id, teamAbbr: "POR", proj: { fg3m: threes }, injuryStatus: "ACTIVE",
    remainingUses: 2, totalUses: 2, highestTier: "RARE", bestMomentId: "m", bestSerial: 1, gameId: "g", opponentTeamAbbr: "LAL", ...extra,
  })
  it("keeps the fixed starters, fills only the open slots, and never starts the locked bench", async () => {
    const { buildThresholdLineup } = await import("@/lib/fast-break/threshold-optimizer")
    const locked = [P("L1", 1, { locked: true }), P("L2", 1, { locked: true })]
    const bench = P("B", 9, { locked: true })
    const free = [P("A", 5), P("C", 4), P("D", 3), P("E", 2), P("F", 1)]
    const r = buildThresholdLineup([...free, bench], { fg3m: 10 }, { lineupSize: 5, fixed: locked, fixedBench: bench })!
    const ids = r.players.map(p => p.nbaPlayerId)
    expect(ids.slice(0, 2)).toEqual(["L1", "L2"])
    expect(ids).toHaveLength(5)
    expect(ids).not.toContain("B")
    expect(r.bench?.nbaPlayerId).toBe("B")
    expect(ids).toEqual(expect.arrayContaining(["A", "C", "D"]))
  })

  it("does not carry tonight's locked lineup into tomorrow's plan", async () => {
    const { planTwoNights } = await import("@/lib/fast-break/threshold-optimizer")
    const locked = [P("L1", 1, { locked: true })]
    const free = [P("A", 5), P("C", 4), P("D", 3), P("E", 2), P("F", 1)]
    const tomorrow = [P("T1", 5), P("T2", 5), P("T3", 5), P("T4", 5), P("T5", 5)]
    const plan = planTwoNights(free, { fg3m: 10 }, tomorrow, { fg3m: 10 }, { lineupSize: 5, fixed: locked })!
    expect(plan.tonight.players.map(p => p.nbaPlayerId)[0]).toBe("L1")
    // Tomorrow is planned from tomorrow's players only (L1 is not among them, and must not be forced in).
    expect(plan.tomorrowProbability).toBeGreaterThan(0.5)
  })
})


})
