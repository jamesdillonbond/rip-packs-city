import { describe, it, expect } from "vitest"
import { fmtEndsPt, ladderLines, needsText, normalizePlan, rewardNow, withKnownCostOnly, type ChallengeRow } from "@/lib/challenges/board"

// 2026-12-24: /nba-top-shot/challenges offered "Omega /1" after someone had won it, and priced "lock 5 Moments" as one
// ($0.74). These pin the two rules and the answers from the older database reader, which cannot count either.

const row = (over: Partial<ChallengeRow> = {}): ChallengeRow => ({
  challengeId: "c1", slug: "tsq-1", name: "Complete Mojo", challengeType: "set_locking", endsAt: "2027-01-05T04:00:00Z",
  rewardKind: "other", rewardLabel: "Omega /1", totalRewardAllocation: null, completedCount: 3, totalRequired: 10,
  missingCount: 10, completionPct: 0, costToComplete: 1793, rewardValue: null, netEv: null, worthIt: null, ...over,
})
const MOJO = [
  { label: "Omega /1", cap: 1, claimed: 1 },
  { label: "Galactic /5", cap: 2, claimed: 2 },
  { label: "Standard or a remaining Galactic", cap: null, claimed: null },
]

describe("rewardNow", () => {
  it("never offers a step that is used up", () => {
    expect(rewardNow(row({ rewardTiers: MOJO }))).toEqual({ heading: "Reward for finishing now", label: "Standard or a remaining Galactic" })
    expect(rewardNow(row({ rewardTiers: [{ ...MOJO[0], claimed: 0 }, MOJO[1]] }))?.label).toBe("Omega /1")
  })
  it("says so when every step is claimed", () => {
    expect(rewardNow(row({ rewardTiers: MOJO.slice(0, 2) }))?.label).toBe("Every reward claimed")
  })
  it("with no ladder on file it is the TOP reward, not the reward for finishing now", () => {
    expect(rewardNow(row())).toEqual({ heading: "Top reward", label: "Omega /1" })
    expect(rewardNow(row({ rewardLabel: null }))).toBeNull()
  })
  it("lists the ladder with what is gone", () => {
    expect(ladderLines(MOJO)).toEqual([
      { text: "Omega /1: 1 of 1 claimed", gone: true },
      { text: "Galactic /5: 2 of 2 claimed", gone: true },
      { text: "Standard or a remaining Galactic: everyone else who finishes", gone: false },
    ])
    expect(ladderLines(null)).toEqual([])
  })
})

describe("cost of a challenge the reader could not count", () => {
  it("a one-step challenge from the older reader has an unknown cost, not the price of one Moment", () => {
    const c = withKnownCostOnly(row({ totalRequired: 1, costToComplete: 0.74, netEv: 5, worthIt: true }))
    expect([c.costToComplete, c.netEv, c.worthIt]).toEqual([null, null, null])
  })
  it("controls: many steps, or a reader that counted, keep their cost", () => {
    expect(withKnownCostOnly(row()).costToComplete).toBe(1793)
    expect(withKnownCostOnly(row({ totalRequired: 1, momentsRequired: 5, costToComplete: 4.1 })).costToComplete).toBe(4.1)
  })
  it("says what it asks for", () => {
    expect(needsText({ totalRequired: 1, momentsRequired: 5 })).toBe("5 locked Moments")
    expect(needsText({ totalRequired: 1, momentsRequired: 1 })).toBe("1 locked Moment")
    expect(needsText({ totalRequired: 1, totalSlots: 2, momentsRequired: null })).toBe("Any 1 of 2 listed steps")
    expect(needsText({ totalRequired: 30 })).toBe("30 steps")
  })
})

describe("normalizePlan", () => {
  const pick = (id: string, lowAsk: number | null) => ({ externalId: id, playerName: "P", setName: "Clamps", printing: "Standard", tier: "COMMON", lowAsk, fmvUsd: 2 })
  it("an answer without slots is a failed read, never an empty list", () => {
    for (const bad of [null, "x", [], {}, { slots: null }]) expect(normalizePlan(bad)).toBeNull()
  })
  it("older reader, 'lock 5': no step cost, no total, and one held Moment does not finish it", () => {
    const p = normalizePlan({ costToComplete: 0.74, totalRequired: 1, ownedCount: 1, slots: [{ slotOrder: 1, label: "5 Clamps Moments", helpText: "lock 5", filled: true, eligibleCount: 183, pick: pick("1:1", 0.74) }] })!
    expect(p.costToComplete).toBeNull()
    expect(p.ownedCount).toBe(0)
    expect(p.slots[0]).toMatchObject({ target: 5, filled: false, cost: null })
  })
  it("newer reader: the counted cost and every pick", () => {
    const p = normalizePlan({ costToComplete: 7, totalRequired: 1, totalSlots: 1, ownedCount: 0, walletIndexed: true, slots: [{ slotOrder: 1, label: "x", helpText: "lock 3", targetCount: 3, haveCount: 1, lockedCount: 0, slotCost: 7, filled: false, eligibleCount: 9, picks: [pick("1:1", 3), pick("1:2", 4)] }] })!
    expect(p.costToComplete).toBe(7)
    expect(p.slots[0]).toMatchObject({ target: 3, have: 1, locked: 0, cost: 7 })
    expect(p.slots[0].picks.map((x) => x.externalId)).toEqual(["1:1", "1:2"])
  })
  it("a one-Moment step costs its ask, else the estimate, else nothing is claimed", () => {
    const one = (p: unknown) => normalizePlan({ slots: [{ slotOrder: 1, label: "x", filled: false, eligibleCount: 1, pick: p }] })!.slots[0].cost
    expect(one(pick("1:1", 3))).toBe(3)
    expect(one(pick("1:1", null))).toBe(2)
    expect(one(null)).toBeNull()
  })
})

it("times are Pacific and say so", () => {
  expect(fmtEndsPt("2027-01-05T04:00:00Z")).toBe("Mon, Jan 4, 8:00 PM PT")
  expect(fmtEndsPt("nonsense")).toBeNull()
})
