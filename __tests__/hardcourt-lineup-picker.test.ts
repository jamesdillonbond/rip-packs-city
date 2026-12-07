import { describe, it, expect } from "vitest"
import { HC_SCORE_JS, HARDCOURT_PICKER_SOURCE } from "@/lib/hardcourt/lineup-picker"
import { buildHardcourtLineup, boostStatFor, type HcPlayer, type HcTier } from "@/lib/hardcourt/scoring"

// The browser picker carries its own copy of the scoring (it runs in Trevor's Chrome on hardcourt.io,
// not in the app). This pins that copy to lib/hardcourt/scoring.ts: same five starters, same order,
// same expected score, on a slate built to separate the layers (boost, tier, #1 serial, jersey, depth,
// OUT, day-to-day bench).

type Mom = { aria: string; name: string; tier: string; playType: string; serial: number; beat: number | null; out: boolean; jersey: boolean; tip: string | null }
const hcScore = new Function(`return (${HC_SCORE_JS})`)() as (moms: Mom[], proj: string) => {
  starters: (Mom & { ev: number })[]; bench: (Mom & { ev: number }) | null; missing: string[]
}

const PROJ: Record<string, { inj: string; pts: number; reb: number; ast: number; stl: number; blk: number; tov: number; fg3m: number; tip: string }> = {
  "Star Scorer":   { inj: "ACTIVE", pts: 27, reb: 6, ast: 5, stl: 1, blk: 0.5, tov: 3, fg3m: 2.5, tip: "16:30" },
  "Big Man":       { inj: "ACTIVE", pts: 12, reb: 12, ast: 2, stl: 0.6, blk: 2.3, tov: 1.4, fg3m: 0.2, tip: "19:00" },
  "Point Guard":   { inj: "DAY_TO_DAY", pts: 18, reb: 3, ast: 8, stl: 1.2, blk: 0.2, tov: 3, fg3m: 2, tip: "19:00" },
  "Wing Shooter":  { inj: "ACTIVE", pts: 15, reb: 4, ast: 2, stl: 0.8, blk: 0.4, tov: 1, fg3m: 3.2, tip: "16:30" },
  "Role Player":   { inj: "ACTIVE", pts: 9, reb: 5, ast: 2, stl: 0.9, blk: 0.6, tov: 1, fg3m: 1, tip: "16:30" },
  "Bench Guy":     { inj: "ACTIVE", pts: 7, reb: 3, ast: 3, stl: 0.7, blk: 0.2, tov: 1, fg3m: 1, tip: "16:30" },
  "Late Sub":      { inj: "ACTIVE", pts: 6, reb: 3, ast: 2, stl: 0.6, blk: 0.3, tov: 1, fg3m: 0.8, tip: "19:00" },
  "Hurt Star":     { inj: "OUT", pts: 30, reb: 8, ast: 7, stl: 1.5, blk: 1, tov: 3, fg3m: 3, tip: "19:00" },
}
const projRaw = Object.entries(PROJ).map(([n, p]) => [n, p.inj, p.pts, p.reb, p.ast, p.stl, p.blk, p.tov, p.fg3m].join("~")).join(";")

const STAT_OF: Record<string, keyof typeof PROJ[string]> = { "Points": "pts", "3 Pointer": "fg3m", "Assist": "ast", "Rebound": "reb", "Block": "blk", "Steal": "stl" }
const m = (name: string, tier: string, playType: string, serial: number, opts: Partial<Mom> = {}): Mom => ({
  aria: `Add ${name}, ${tier} ${playType}, serial ${serial}`, name, tier, playType, serial,
  beat: (PROJ[name][STAT_OF[playType]] as number) * 0.9, out: PROJ[name].inj === "OUT", jersey: false, tip: PROJ[name].tip, ...opts,
})
const MOMS: Mom[] = [
  m("Star Scorer", "Rare", "Points", 203), m("Star Scorer", "Common", "Assist", 900),
  m("Big Man", "Legendary", "Block", 1), m("Big Man", "Common", "Rebound", 50),
  m("Point Guard", "Rare", "Assist", 14, { jersey: true }), m("Point Guard", "Common", "Points", 700),
  m("Wing Shooter", "Common", "3 Pointer", 33), m("Wing Shooter", "Ultimate", "Points", 9), m("Wing Shooter", "Ultimate", "Steal", 12),
  m("Role Player", "Common", "Rebound", 77), m("Bench Guy", "Common", "Assist", 500), m("Late Sub", "Common", "Rebound", 61),
  m("Hurt Star", "Legendary", "Points", 3),
]

// The same slate through lib/hardcourt/scoring.ts.
const TIER: Record<string, HcTier> = { Common: "COMMON", Fandom: "FANDOM", Rare: "RARE", Legendary: "LEGENDARY", Ultimate: "ULTIMATE" }
const players: HcPlayer[] = Object.entries(PROJ).map(([name, p]) => {
  const mine = MOMS.filter(x => x.name === name)
  const tierCount = (t: string) => mine.filter(x => x.tier === t).length
  return {
    nbaPlayerId: name, fullName: name, teamAbbr: "AAA", injuryStatus: p.inj, tipoffAt: `2026-12-05T${p.tip}:00Z`,
    proj: { pts: p.pts, reb: p.reb, ast: p.ast, stl: p.stl, blk: p.blk, tov: p.tov, fg3m: p.fg3m },
    // per-stat 10-game lines = the "Beat" each Moment shows
    last10: { games: 10, pts: p.pts * 0.9, reb: p.reb * 0.9, ast: p.ast * 0.9, stl: p.stl * 0.9, blk: p.blk * 0.9, fg3m: p.fg3m * 0.9 },
    groups: mine.map(x => ({
      tier: TIER[x.tier], boostStat: boostStatFor(x.playType === "Points" ? "Dunk" : x.playType === "Rebound" ? "Reel" : x.playType),
      moments: 1, bestSerialBonus: x.serial === 1 ? 5 : x.jersey ? 3 : 0, tierCount: tierCount(x.tier),
    })),
  }
})

describe("Hardcourt browser picker — same scoring as lib/hardcourt/scoring.ts", () => {
  const pick = hcScore(MOMS, projRaw)
  const lib = buildHardcourtLineup(players)!

  it("picks the same five starters in the same order", () => {
    expect(pick.starters.map(s => s.name)).toEqual(lib.starters.map(s => s.fullName))
  })
  it("gives each starter the same expected score", () => {
    pick.starters.forEach((s, i) => expect(s.ev).toBeCloseTo(lib.starters[i].expected, 6))
  })
  it("never starts a player ESPN or Hardcourt rules OUT", () => {
    expect(pick.starters.map(s => s.name)).not.toContain("Hurt Star")
    expect(pick.bench?.name).not.toBe("Hurt Star")
  })
  it("with a day-to-day starter, benches someone whose game starts no earlier", () => {
    expect(pick.starters.map(s => s.name)).toContain("Point Guard")
    expect(pick.bench?.name).toBe("Late Sub")
    expect(lib.bench?.fullName).toBe("Late Sub")
  })
  it("takes each player's best Moment (Big Man's #1 Legendary Block)", () => {
    expect(pick.starters.find(s => s.name === "Big Man")?.aria).toBe("Add Big Man, Legendary Block, serial 1")
  })
  it("names players it has no projection for instead of scoring them zero", () => {
    expect(hcScore([...MOMS, m("Star Scorer", "Common", "Points", 1, { name: "Nobody Known", aria: "Add Nobody Known, Common Points, serial 1" })], projRaw).missing).toEqual(["Nobody Known"])
  })
  it("counts one player listed under two spellings once (12-06: Luka Dončić / Luka Doncic)", () => {
    const accented = MOMS.map(x => x.name === "Star Scorer" && x.playType === "Assist"
      ? { ...x, name: "Stár Scorer", aria: "Add Stár Scorer, Common Assist, serial 900" } : x)
    const p = hcScore(accented, projRaw)
    const keys = p.starters.map(s => s.name.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))
    expect(new Set(keys).size).toBe(5)
    expect(keys.filter(k => k === "Star Scorer")).toHaveLength(1)
    expect(p.bench?.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")).not.toBe("Star Scorer")
  })
  it("finds a player Hardcourt spells differently through RPC's aliases (12-06: Alexandre Sarr = Alex Sarr)", () => {
    const sarr = { ...m("Big Man", "Legendary", "Block", 1), name: "Alexandre Sarr", aria: "Add Alexandre Sarr, Legendary Block, serial 1" }
    const withAlias = projRaw.replace("Big Man~", "Big Man|alexandresarr~")
    const noBigMan = MOMS.filter(x => x.name !== "Big Man")
    expect(hcScore([...noBigMan, sarr], projRaw).missing).toContain("Alexandre Sarr")
    const p = hcScore([...noBigMan, sarr], withAlias)
    expect(p.missing).not.toContain("Alexandre Sarr")
    expect(p.starters.find(s => s.name === "Alexandre Sarr")?.ev).toBeCloseTo(pick.starters.find(s => s.name === "Big Man")!.ev, 6)
  })
  it("the page driver embeds this exact scoring", () => {
    expect(HARDCOURT_PICKER_SOURCE).toContain(HC_SCORE_JS)
    expect(HARDCOURT_PICKER_SOURCE).not.toContain("HC_SCORE_PLACEHOLDER")
    expect(() => new Function(`return ${HARDCOURT_PICKER_SOURCE.replace(/\)\(\)\s*$/, ")")}`)).not.toThrow()
  })
  it("scores Moments scrolled OUT of the virtualised list, not just the ~40 in the DOM (12-07: A–B names only)", () => {
    // The list renders ~40 of 298 buttons at a time; reading addBtns() once scored only the A–B batch.
    expect(HARDCOURT_PICKER_SOURCE).not.toMatch(/const moms = addBtns\(\)/)
    expect(HARDCOURT_PICKER_SOURCE).toMatch(/pool\.set\(/)
    expect(HARDCOURT_PICKER_SOURCE).toMatch(/const moms = \[\.\.\.pool\.entries\(\)\]/)
    // and a picked button is found by scrolling to it, not by one page-wide query
    expect(HARDCOURT_PICKER_SOURCE).toMatch(/await findBtn\(s\.aria\)/)
  })
  it("only saves the lineup — never enters a paid contest", () => {
    expect(HARDCOURT_PICKER_SOURCE).toMatch(/SAVE LINEUP/)
    expect(HARDCOURT_PICKER_SOURCE).not.toMatch(/ENTER|BC\b/)
  })
})
