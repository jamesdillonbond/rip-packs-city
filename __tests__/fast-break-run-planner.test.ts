import { describe, it, expect } from "vitest"
import { planRun, type RunPlanNight } from "@/lib/fast-break/run-planner"
import { parseProRule, qualifies } from "@/lib/fast-break/pro-rules"
import type { ThresholdPlayer } from "@/lib/fast-break/threshold-optimizer"

const P = (id: string, proj: ThresholdPlayer["proj"], uses: number | null): ThresholdPlayer => ({
  nbaPlayerId: id, fullName: id, teamAbbr: "POR", proj, injuryStatus: "ACTIVE",
  remainingUses: uses, totalUses: uses, highestTier: "RARE", bestMomentId: id, bestSerial: 1, gameId: "", opponentTeamAbbr: "",
})

describe("parseProRule — the rule wordings seen live on Top Shot (11-28 … 11-30)", () => {
  it("reads badge rules, one badge or several", () => {
    expect(parseProRule("Only Moments with the Top Shot Debut badge can be fielded.")).toEqual({ kind: "badges", names: ["Top Shot Debut"] })
    expect(parseProRule("Only Moments with the Challenge Reward, Leaderboard Reward, or Crafting Challenge Reward badge can be fielded."))
      .toEqual({ kind: "badges", names: ["Challenge Reward", "Leaderboard Reward", "Crafting Challenge Reward"] })
  })
  it("reads set rules, keeping set names that carry a colon or a year range", () => {
    expect(parseProRule("Only Origins, Run It Back: Origins, Run It Back: Origins 2014-19, Equinox, Mojo, or Deck the Hoops Moments can be fielded."))
      .toEqual({ kind: "sets", names: ["Origins", "Run It Back: Origins", "Run It Back: Origins 2014-19", "Equinox", "Mojo", "Deck the Hoops"] })
    expect(parseProRule("Only Metallic Gold LE, Holo Icon, Top Shot 50, Cosmic, or Holo MMXX Moments can be fielded.")?.names)
      .toEqual(["Metallic Gold LE", "Holo Icon", "Top Shot 50", "Cosmic", "Holo MMXX"])
  })
  it("returns null — UNKNOWN, never 'no rule' — for any other wording", () => {
    expect(parseProRule("Only Rare or higher Moments of players under 25 can be fielded.")).toBeNull()
    expect(parseProRule("Field at least two Rookies.")).toBeNull()
    expect(parseProRule("")).toBeNull()
    expect(parseProRule(null)).toBeNull()
  })
  it("qualifies a player only on a matching set or badge, case-insensitively", () => {
    const rule = parseProRule("Only Moments with the Rookie Year badge can be fielded.")!
    expect(qualifies(rule, { setNames: ["Base Set"], badges: ["rookie year"] })).toBe(true)
    expect(qualifies(rule, { setNames: ["Rookie Year"], badges: [] })).toBe(false)
    expect(qualifies(rule, undefined)).toBe(false)
  })
})

describe("planRun — tonight chosen for the whole run", () => {
  // Tonight: 100 points is easy for six guards with or without the star. Night 3: 55 rebounds is
  // reachable only with the star, who has ONE play. Night 2 is in between and does not need him.
  const star = P("Star", { pts: 30, reb: 16 }, 1)
  const guards = Array.from({ length: 6 }, (_, i) => P(`G${i}`, { pts: 22, reb: 9 }, null))
  const nights: RunPlanNight[] = [
    { date: "2026-11-30", targets: { pts: 100 }, players: [star, ...guards] },
    { date: "2026-12-01", targets: { pts: 90 }, players: [...guards] },
    { date: "2026-12-02", targets: { reb: 50 }, players: [star, ...guards] },
  ]

  it("saves a one-play star for the later night where he matters, and says so", () => {
    const plan = planRun(nights)!
    expect(plan.tonight.players.map(p => p.nbaPlayerId)).not.toContain("Star")
    expect(plan.nights[2].players.map(p => p.nbaPlayerId)).toContain("Star")
    expect(plan.held).toEqual([{ nbaPlayerId: "Star", fullName: "Star", nights: ["2026-12-02"] }])
    expect(plan.expectedNights).toBeGreaterThan(plan.greedyExpectedNights + 0.02)
  })

  it("never plays a player more often than his plays allow", () => {
    const two = P("Two", { pts: 40, reb: 20 }, 2)
    const plan = planRun([
      { date: "a", targets: { pts: 110 }, players: [two, ...guards] },
      { date: "b", targets: { pts: 110 }, players: [two, ...guards] },
      { date: "c", targets: { pts: 110 }, players: [two, ...guards] },
    ])!
    expect(plan.nights.filter(n => n.players.some(p => p.nbaPlayerId === "Two")).length).toBe(2)
  })

  it("does not plan a night it cannot see, and names why", () => {
    const plan = planRun([...nights, { date: "2026-12-03", targets: { ast: 20 }, players: null, unplannedReason: "slate_unknown" }])!
    const last = plan.nights[3]
    expect(last).toEqual({ date: "2026-12-03", probability: null, players: [], unplannedReason: "slate_unknown" })
    expect(plan.plannedNights).toBe(3)
  })

  it("picks the bench only from players the plan has plays to spare for", () => {
    const plan = planRun(nights)!
    expect(plan.tonight.bench?.nbaPlayerId).not.toBe("Star")
  })

  it("returns null when tonight cannot be fielded", () => {
    expect(planRun([{ date: "x", targets: { pts: 10 }, players: guards.slice(0, 3) }])).toBeNull()
    expect(planRun([{ date: "x", targets: { pts: 10 }, players: null }])).toBeNull()
  })
})
