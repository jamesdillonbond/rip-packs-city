import { describe, expect, it } from "vitest"
import { pickupOdds } from "@/lib/flow-items/streetball-pickup-odds"
import { pickupHref } from "@/lib/flow-items/ballerz-versus"

// StreetballPickup.simulate, solved instead of rolled (2026-12-24).
const s = (dunks: number, shooting: number, playmaking: number, defense: number) => ({ dunks, shooting, playmaking, defense })
const A = [s(94, 98, 86, 98), s(80, 75, 70, 66), s(77, 84, 69, 72)]
const B = [s(80, 80, 80, 80), s(88, 84, 85, 82), s(63, 71, 90, 95)]
const MID = [s(80, 80, 80, 80), s(80, 80, 80, 80), s(80, 80, 80, 80)]

describe("pickupOdds", () => {
  it("matches 300,000 rolled games of the contract's loop: 39.8 % and 40.9 %, and the average scores", () => {
    const ab = pickupOdds(A, B)!
    expect(ab.chanceA).toBeCloseTo(0.3972, 3)
    expect(ab.scoreA).toBeCloseTo(8.931, 2)
    expect(ab.scoreB).toBeCloseTo(9.871, 2)
    expect(pickupOdds(MID, B)!.chanceA).toBeCloseTo(0.408, 3)
  })
  it("is the same game from either side, and even between equals", () => {
    expect(pickupOdds(A, B)!.chanceA + pickupOdds(B, A)!.chanceA).toBeCloseTo(1, 9)
    expect(pickupOdds(MID, MID)!.chanceA).toBeCloseTo(0.5, 9)
  })
  it("claims nothing for a squad that is short or cannot hold the ball", () => {
    expect(pickupOdds(A.slice(0, 2), B)).toBeNull()
    expect(pickupOdds(A, B.map((x) => ({ ...x, playmaking: 0 })))).toBeNull()
    expect(pickupOdds(A, B.map((x) => ({ ...x, dunks: 0, shooting: 0 })))).toBeNull()
  })
})

it("pickupHref carries each Baller with the Sneaker it laces", () => {
  expect(pickupHref([{ baller: 1, sneaker: 9 }, { baller: 2, sneaker: null }, { baller: 3, sneaker: null }], [{ baller: 4, sneaker: null }])).toBe("/ballerz/market?kind=pickup&a1=t1&sa1=t9&a2=t2&a3=t3&b1=t4")
})
