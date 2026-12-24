import { describe, expect, it } from "vitest"
import { horseChances, horseOdds, horseWinChance, parseBallerRef, pctLabel, rumbleOdds, versusHref } from "@/lib/flow-items/ballerz-versus"

// Two Ballerz head to head (2026-12-24), transcribed from StreetballHorse and StreetballRumble.
const s = (shooting: number, playmaking: number, defense: number, dunks: number) => ({ shooting, playmaking, defense, dunks })
const A = s(92, 67, 76, 89), B = s(98, 86, 98, 84)

describe("H-O-R-S-E", () => {
  it("uses the contract's shot table, never below zero, and claims nothing without a rating", () => {
    expect(horseChances(A)).toEqual([0.74, 0.62, 0.5, 0.17])
    expect(horseChances(s(20, 40, 0, 10))).toEqual([0, 0, 0, 0])
    expect(horseChances({ ...A, playmaking: null })).toBeNull()
    expect(horseOdds({ ...A, dunks: null }, B)).toBeNull()
  })
  it("matches 200,000 simulated games of the contract's loop (54.0 %), each side on its best shot", () => {
    const o = horseOdds(A, B)!
    expect(o).toMatchObject({ callA: "dunk", callB: "midrange" })
    expect(o.chanceA).toBeCloseTo(0.5399, 3)
  })
  it("is the same game from either side, and even between equals", () => {
    expect(horseOdds(A, B)!.chanceA + horseOdds(B, A)!.chanceA).toBeCloseTo(1, 9)
    expect(horseOdds(A, A)!.chanceA).toBeCloseTo(0.5, 9)
  })
  it("a shot only one side can make wins; when nobody can score it is the final coin toss", () => {
    expect(horseWinChance([0.8, 0, 0, 0], [0, 0, 0, 0], 0, 0)).toBeGreaterThan(0.999)
    expect(horseWinChance([0, 0, 0, 0], [0, 0, 0, 0], 0, 0)).toBeCloseTo(0.5, 9)
  })
})

describe("Rumble", () => {
  it("weighs the power gap against a roll of 0 to 399", () => {
    // Counted roll by roll, apart from the formula.
    const count = (gap: number) => { let w = 0; for (let x = 0; x < 400; x++) for (let y = 0; y < 400; y++) w += x + gap > y ? 1 : x + gap === y ? 0.5 : 0; return w / 160000 }
    expect(rumbleOdds(B, A)).toBeCloseTo(count(366 - 324), 9)
    expect(rumbleOdds(A, B)! + rumbleOdds(B, A)!).toBeCloseTo(1, 9)
    expect(rumbleOdds(A, A)).toBeCloseTo(0.5, 9)
    expect(rumbleOdds({ ...A, defense: null }, B)).toBeNull()
  })
})

describe("addresses and labels", () => {
  it("reads a number as people type it and a template id as RPC links it", () => {
    expect(parseBallerRef("1769")).toEqual({ number: 1769 })
    expect(parseBallerRef(" #1769 ")).toEqual({ number: 1769 })
    expect(parseBallerRef("t518")).toEqual({ template: 518 })
    for (const bad of ["", null, undefined, "bats", "-4", "1.5", "1234567"]) expect(parseBallerRef(bad)).toBeNull()
    expect(versusHref(518, 7)).toBe("/ballerz/market?kind=versus&a=t518&b=t7")
    expect(versusHref(null, 7)).toBe("/ballerz/market?kind=versus&b=t7")
  })
  it("never rounds a chance to a certainty", () => {
    expect([pctLabel(0.5399), pctLabel(0.9999), pctLabel(0.0001), pctLabel(1)]).toEqual(["54%", "over 99%", "under 1%", "100%"])
  })
})
