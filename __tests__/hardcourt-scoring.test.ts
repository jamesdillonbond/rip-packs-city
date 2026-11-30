import { describe, it, expect } from "vitest"
import { boostStatFor, buildHardcourtLineup, depthBonus, expectedBase, expectedExcess, serialBonus, type HcPlayer } from "@/lib/hardcourt/scoring"

// Hardcourt.io's five scoring layers (hardcourt.io/rules, read 2026-11-30).
describe("Hardcourt scoring", () => {
  it("maps play types the way Hardcourt's client does, anything unlisted to Points", () => {
    expect(boostStatFor("Handles")).toBe("ast")
    expect(boostStatFor("Reel")).toBe("reb")
    expect(boostStatFor("3 Pointer")).toBe("fg3m")
    expect(boostStatFor("Dunk")).toBe("pts")
    expect(boostStatFor("Something New")).toBe("pts")
  })
  it("weights base stats PTS 1 / REB 1.2 / AST 1.5 / STL 3 / BLK 3 / TO −1", () => {
    expect(expectedBase({ pts: 10, reb: 10, ast: 10, stl: 1, blk: 1, tov: 2, fg3m: 0 })).toBeCloseTo(10 + 12 + 15 + 3 + 3 - 2)
  })
  it("gives #1 +5 over a jersey match +3, and depth only at Hardcourt's thresholds", () => {
    expect(serialBonus(1, 1)).toBe(5)
    expect(serialBonus(23, 23)).toBe(3)
    expect(serialBonus(24, 23)).toBe(0)
    expect(depthBonus("COMMON", 99)).toBe(0)
    expect(depthBonus("COMMON", 100)).toBe(1)
    expect(depthBonus("RARE", 20)).toBe(2)
    expect(depthBonus("LEGENDARY", 5)).toBe(3)
    expect(depthBonus("ULTIMATE", 2)).toBe(4)
    expect(depthBonus("FANDOM", 500)).toBe(0)
  })
  it("expected excess is never negative and grows with the projection", () => {
    expect(expectedExcess(1, 1, 5)).toBeGreaterThanOrEqual(0)
    expect(expectedExcess(6, 1, 5)).toBeGreaterThan(expectedExcess(5, 1, 5))
    expect(expectedExcess(6, 0, 5)).toBe(1)
  })
  it("picks five, leaves out a ruled-out player, and benches the next best", () => {
    const P = (id: string, pts: number, inj = "ACTIVE"): HcPlayer => ({
      nbaPlayerId: id, fullName: id, teamAbbr: "POR", injuryStatus: inj, tipoffAt: "19:00",
      proj: { pts, reb: 5, ast: 5, stl: 1, blk: 1, tov: 2, fg3m: 1 }, last10: { games: 10, pts },
      groups: [{ tier: "COMMON", boostStat: "pts", moments: 1, bestSerialBonus: 0, tierCount: 1 }],
    })
    const l = buildHardcourtLineup([P("a", 30), P("b", 28), P("c", 26), P("out", 40, "OUT"), P("d", 24), P("e", 22), P("f", 20)])!
    expect(l.starters.map(p => p.nbaPlayerId)).toEqual(["a", "b", "c", "d", "e"])
    expect(l.bench?.nbaPlayerId).toBe("f")
  })
})
