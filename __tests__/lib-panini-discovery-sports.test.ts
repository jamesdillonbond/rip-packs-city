import { describe, it, expect } from "vitest"
import { PANINI_EXTRA_SPORT_CAP, discoverySportsWithPacks } from "@/lib/chains/panini/discovery-sports"

/** A drop under a sport nobody typed must not be invisible again (Rolling Stones, NWSL, Combat Anthology). */
describe("discoverySportsWithPacks", () => {
  const base = ["Soccer", "Womens Soccer", "WWE"]
  it("adds a new sport once, in the marketplace's spelling, after the base", () => {
    expect(discoverySportsWithPacks(base, ["COMBAT", "combat ", "WOMENS  SOCCER", "wwe", "WOMENS HOCKEY", "UFC"])).toEqual({
      sports: ["Soccer", "Womens Soccer", "WWE", "Combat", "Womens Hockey", "UFC"],
      added: ["Combat", "Womens Hockey", "UFC"],
    })
  })
  it("nothing new leaves the base untouched; junk is never put in a marketplace URL", () => {
    expect(discoverySportsWithPacks(base, []).sports).toEqual(base)
    expect(discoverySportsWithPacks(base, [null, 7, "", " ", "x", "a&sport=b", "https://x", "y".repeat(40)]).added).toEqual([])
  })
  it("is capped, because every grid costs minutes of a run", () => {
    const many = ["Aa", "Bb", "Cc", "Dd", "Ee", "Ff"]
    expect(discoverySportsWithPacks(base, many).added).toHaveLength(PANINI_EXTRA_SPORT_CAP)
  })
})
