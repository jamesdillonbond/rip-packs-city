import { describe, expect, it } from "vitest"
import { bestPickupSquad, DEFAULT_SALARY_CAP, EXHAUSTIVE_MAX, pickupSalary, squadCandidates, withLifts, type SquadBaller, type SquadSneaker } from "@/lib/flow-items/streetball-squad"

// Streetball Pickup (2026-12-24): a transcription of the deployed contracts, pinned here.
const b = (id: number, skill: number | [number, number, number, number], over: Partial<SquadBaller> = {}): SquadBaller => {
  const [shooting, playmaking, defense, dunks] = Array.isArray(skill) ? skill : [skill, skill, skill, skill]
  return { nftId: String(id), templateId: id, name: `Baller #${id}`, team: `T${id}`, role: "Player", shooting, playmaking, defense, dunks, ...over }
}
const s = (id: number, over: Partial<SquadSneaker> = {}): SquadSneaker => ({ nftId: String(id), templateId: id, name: `Sneaker #${id}`, jump: 60, rarity: "Common", enhancement: "None", dripfactor: 0, team: null, ...over })
const points = (x: { skills: { dunks: number; shooting: number; playmaking: number; defense: number } }) => x.skills.dunks + x.skills.shooting + x.skills.playmaking + x.skills.defense

describe("pickupSalary", () => {
  it("is the contract's tier table at every edge", () => {
    const total = (t: number) => ({ dunks: 99, shooting: 99, playmaking: 99, defense: t - 297 })
    const spread = (t: number) => ({ dunks: 60, shooting: 60, playmaking: 60 + Math.max(0, t - 279), defense: 60 + Math.min(39, t - 240) })
    expect([396, 395, 380, 379, 368, 367, 360, 359, 357].map((t) => pickupSalary(total(t)))).toEqual([20, 15, 15, 13, 13, 10, 10, 8, 8])
    expect(pickupSalary({ dunks: 85, shooting: 85, playmaking: 85, defense: 85 })).toBe(7) // 340
    expect(pickupSalary({ dunks: 82, shooting: 82, playmaking: 82, defense: 82 })).toBe(6) // 328
    expect(pickupSalary({ dunks: 80, shooting: 80, playmaking: 80, defense: 80 })).toBe(5) // 320
    expect(pickupSalary({ dunks: 78, shooting: 78, playmaking: 78, defense: 78 })).toBe(4) // 312
    expect(pickupSalary({ dunks: 75, shooting: 75, playmaking: 75, defense: 75 })).toBe(3) // 300
    expect(pickupSalary({ dunks: 70, shooting: 70, playmaking: 70, defense: 70 })).toBe(2) // 280
    expect(pickupSalary(spread(279))).toBe(1)
  })
  it("is unknown, never the least, when a rating is unread", () => {
    expect(pickupSalary({ dunks: 80, shooting: null, playmaking: 80, defense: 80 })).toBeNull()
  })
})

describe("withLifts", () => {
  const flat = { dunks: 80, shooting: 80, playmaking: 80, defense: 80 }
  it("a Captain lifts the other two, not himself", () => {
    const r = withLifts([flat, flat, flat], [b(1, 80, { role: "Captain" }), b(2, 80), b(3, 80)])
    expect(r).toEqual([flat, { ...flat, playmaking: 81, defense: 81 }, { ...flat, playmaking: 81, defense: 81 }])
  })
  it("three of one team gain +1 everywhere, and nothing passes 99", () => {
    const t = { team: "Portland Bats" }
    expect(withLifts([flat, { ...flat, dunks: 99 }, flat], [b(1, 80, t), b(2, 80, t), b(3, 80, t)])[1]).toEqual({ dunks: 99, shooting: 81, playmaking: 81, defense: 81 })
    expect(withLifts([flat, flat, flat], [b(1, 80, t), b(2, 80, t), b(3, 80)])[0]).toEqual(flat)
  })
})

describe("bestPickupSquad", () => {
  it("never goes over the cap: the best three overall are left out when they cost too much", () => {
    // 10 + 10 + 10 = 30 is over 21; 10 + 5 + 5 = 20 fits.
    const r = bestPickupSquad([b(1, 90), b(2, 90), b(3, 90), b(4, 80), b(5, 80)], [])!
    expect(r.payroll).toBeLessThanOrEqual(DEFAULT_SALARY_CAP)
    expect(r.picks.map((p) => p.baller.nftId)).toEqual(["1", "4", "5"])
    expect(r.payroll).toBe(20)
  })
  it("is null when fewer than three can play, or no three fit", () => {
    expect(bestPickupSquad([b(1, 80), b(2, 80)], [])).toBeNull()
    expect(bestPickupSquad([b(1, 99), b(2, 99), b(3, 99)], [])).toBeNull()
  })
  it("gives each Sneaker to one Baller, and only when it helps", () => {
    const r = bestPickupSquad([b(1, 80), b(2, 80), b(3, 80)], [s(10, { enhancement: "Bullseye" }), s(11, { dripfactor: -1 })])!
    expect(r.picks.map((p) => p.sneaker?.nftId ?? null).filter(Boolean)).toEqual(["10"])
    expect(r.total).toBe(3 * 320 + 3)
    expect(r.total).toBe(r.picks.reduce((a, p) => a + points(p), 0))
  })
  it("the shortlist a big wallet uses finds the same total as trying every three", () => {
    let seed = 7
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
    for (let round = 0; round < 6; round++) {
      const many = Array.from({ length: EXHAUSTIVE_MAX + 25 }, (_, i) => b(i + 1, [60 + rnd(40), 60 + rnd(40), 60 + rnd(40), 60 + rnd(40)], { team: `T${rnd(12)}`, role: rnd(20) === 0 ? "Captain" : "Player" }))
      let best = 0
      for (let i = 0; i < many.length; i++) for (let j = i + 1; j < many.length; j++) for (let k = j + 1; k < many.length; k++) {
        const t = [many[i], many[j], many[k]]
        if (t.reduce((a, x) => a + (pickupSalary(x) as number), 0) > DEFAULT_SALARY_CAP) continue
        best = Math.max(best, withLifts(t, t).reduce((a, x) => a + x.dunks + x.shooting + x.playmaking + x.defense, 0))
      }
      expect(bestPickupSquad(many, [])!.total).toBe(best)
    }
  })
})

describe("squadCandidates", () => {
  const traits = { team: "Portland Bats", role: "Captain", shooting: "80", playmaking: "81", defense: "82", dunks: "83" }
  it("reads ratings from the chain's strings and leaves out a Baller whose rating was not read", () => {
    const r = squadCandidates([
      { kind: "baller", nft_id: "1", read: true, name: "Baller #9", template_id: 5, traits },
      { kind: "baller", nft_id: "2", read: true, name: null, traits: { ...traits, dunks: undefined } },
      { kind: "baller", nft_id: "3", read: false, name: null, traits: null },
      { kind: "sneaker", nft_id: "4", read: true, name: "Sneaker #1", traits: { teamcolor: "Yes", style: "Portland Bats 902", jump: "79", rarity: "Rare", enhancement: "None", dripfactor: "2" } },
      { kind: "sneaker", nft_id: "5", read: true, name: "Sneaker #2", traits: { teamcolor: "No", style: "902", jump: "79" } },
    ])
    expect(r.ballerz).toEqual([{ nftId: "1", templateId: 5, name: "Baller #9", team: "Portland Bats", role: "Captain", shooting: 80, playmaking: 81, defense: 82, dunks: 83 }])
    expect(r.sneakerz.map((x) => x.team)).toEqual(["Portland Bats", null])
  })
})
