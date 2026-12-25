import { describe, expect, it } from "vitest"
import { bestSneakerz, parseGearGroups, type GearGroup } from "@/lib/flow-items/sneakerz-best"

// The best Sneaker for one Baller among all of them (2026-12-24, lib/flow-items/sneakerz-best.ts).
const g = (id: number, over: Partial<GearGroup> = {}): GearGroup => ({ rarity: "Common", enhancement: "None", team: null, jump: 60, dripfactor: 0, n: 1, ids: [id], numbers: [id], ...over })
const flat = (v: number, team: string | null = "Portland Bats") => ({ dunks: v, shooting: v, playmaking: v, defense: v, team })
const all = (groups: GearGroup[]) => ({ total: groups.reduce((n, x) => n + x.n, 0), groups })

describe("bestSneakerz", () => {
  it("counts a team match for this Baller's team only", () => {
    const groups = all([g(1, { rarity: "Iconic" }), g(2, { rarity: "Legendary", team: "Portland Bats" })])
    // Iconic +3 defense; Legendary +2 defense, and +1 playmaking +1 defense in the Bats' colors.
    expect(bestSneakerz(flat(80), groups)!.picks.map((p) => [p.templateId, p.gain])).toEqual([[2, 4], [1, 3]])
    expect(bestSneakerz(flat(80, "Dallas Pythons"), groups)!.picks.map((p) => [p.templateId, p.gain])).toEqual([[1, 3], [2, 2]])
  })
  it("does not count points past 99, so the biggest boost is not always the best", () => {
    const groups = all([g(1, { jump: 99, enhancement: "Drive the Lane" }), g(2, { enhancement: "Bullseye" })])
    const dunker = { ...flat(80), dunks: 98 }
    expect(bestSneakerz(flat(80), groups)!.picks[0]).toMatchObject({ templateId: 1, gain: 5 })
    expect(bestSneakerz(dunker, groups)!.picks.map((p) => [p.templateId, p.gain, p.boost.total])).toEqual([[2, 3, 3], [1, 1, 5]])
  })
  it("says how many Sneakerz are as good as the first, and lists the lowest numbers", () => {
    const r = bestSneakerz(flat(80), all([g(1, { enhancement: "Bullseye", n: 40, ids: [7, 8, 9], numbers: [70, 80, 90] }), g(2, { rarity: "Iconic", n: 2, ids: [5, 6], numbers: [50, 85] }), g(3)]))!
    expect(r.sameAsTop).toBe(42)
    expect(r.total).toBe(43)
    expect(r.picks.map((p) => p.number)).toEqual([50, 70, 80])
  })
  it("is null when a rating is unknown, or when nothing helps", () => {
    expect(bestSneakerz({ ...flat(80), shooting: null }, all([g(1, { rarity: "Iconic" })]))).toBeNull()
    expect(bestSneakerz(flat(99), all([g(1, { rarity: "Iconic", jump: 99 })]))).toBeNull()
  })
})

describe("parseGearGroups", () => {
  it("throws on an empty or misshapen answer, never an empty list", () => {
    for (const bad of [null, {}, { total: 0, groups: [] }, { total: 5, groups: [] }]) expect(() => parseGearGroups(bad)).toThrow()
    expect(parseGearGroups({ total: "2", groups: [{ rarity: "Rare", enhancement: "None", team: null, jump: 73, dripfactor: null, n: 2, ids: ["4", 5], numbers: [1, null] }] })).toEqual({ total: 2, groups: [{ rarity: "Rare", enhancement: "None", team: null, jump: 73, dripfactor: null, n: 2, ids: [4, 5], numbers: [1, null] }] })
  })
})
