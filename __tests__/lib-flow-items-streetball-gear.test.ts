import { describe, expect, it } from "vitest"
import { boostLine, boostOn, gearBoost, sneakerTeamFor, teamMatch } from "@/lib/flow-items/streetball-gear"

// Pins the transcription of the deployed Streetball contract's gearBoost / teamMatch (read 2026-12-11).
describe("gearBoost (Streetball contract)", () => {
  it("dunks from jump above 60 in steps of 13, whole numbers", () => {
    expect(gearBoost({ jump: 60, rarity: "Common", enhancement: "None", dripfactor: 0 })).toEqual({ dunks: 0, shooting: 0, playmaking: 0, defense: 0 })
    expect(gearBoost({ jump: 73, rarity: "Common", enhancement: "None", dripfactor: 0 }).dunks).toBe(1)
    expect(gearBoost({ jump: 85, rarity: "Common", enhancement: "None", dripfactor: 0 }).dunks).toBe(1)
    expect(gearBoost({ jump: 99, rarity: "Common", enhancement: "None", dripfactor: 0 }).dunks).toBe(3)
  })

  it("defense by rarity; each enhancement; drip halves down, a negative drip is −1", () => {
    expect(gearBoost({ jump: 60, rarity: "Iconic", enhancement: "None", dripfactor: 0 }).defense).toBe(3)
    expect(gearBoost({ jump: 60, rarity: "Legendary", enhancement: "None", dripfactor: 0 }).defense).toBe(2)
    expect(gearBoost({ jump: 60, rarity: "Custom", enhancement: "None", dripfactor: 0 }).defense).toBe(1)
    expect(gearBoost({ jump: 60, rarity: "Common", enhancement: "Bullseye", dripfactor: 0 }).shooting).toBe(3)
    expect(gearBoost({ jump: 86, rarity: "Common", enhancement: "Drive the Lane", dripfactor: 0 }).dunks).toBe(4)
    expect(gearBoost({ jump: 60, rarity: "Rare", enhancement: "Stopping on a Dime", dripfactor: 0 })).toEqual({ dunks: 0, shooting: 1, playmaking: 0, defense: 2 })
    expect(gearBoost({ jump: 60, rarity: "Common", enhancement: "Ankle Breaker", dripfactor: 5 }).playmaking).toBe(4)
    expect(gearBoost({ jump: 60, rarity: "Common", enhancement: "None", dripfactor: 3 }).playmaking).toBe(1)
    expect(gearBoost({ jump: 60, rarity: "Common", enhancement: "Ankle Breaker", dripfactor: -1 }).playmaking).toBe(1)
  })
})

describe("teamMatch", () => {
  it("matches the team, and Team Flow / Team Dapper Ballerz with their (M)/(W) suffix", () => {
    expect(teamMatch("Portland Bats", "Portland Bats")).toBe(true)
    expect(teamMatch("Team Flow (M)", "Team Flow")).toBe(true)
    expect(teamMatch("Team Dapper (W)", "Team Dapper")).toBe(true)
    expect(teamMatch("Portland Bats", null)).toBe(false)
    expect(teamMatch("Portland Bats", "Portland")).toBe(false)
    expect(sneakerTeamFor("Team Flow (M)")).toBe("Team Flow")
    expect(sneakerTeamFor("Portland Bats")).toBe("Portland Bats")
  })

  it("boostOn adds +1 playmaking and +1 defense on a team match, and totals it", () => {
    const s = { jump: 73, rarity: "Uncommon", enhancement: "None", dripfactor: 3, team: "D.C. Dobermans" }
    expect(boostOn("D.C. Dobermans", s)).toEqual({ dunks: 1, shooting: 0, playmaking: 2, defense: 2, teamMatch: true, total: 5 })
    expect(boostOn("Portland Bats", s)).toEqual({ dunks: 1, shooting: 0, playmaking: 1, defense: 1, teamMatch: false, total: 3 })
    expect(boostLine({ dunks: 1, shooting: 0, playmaking: -1, defense: 2 })).toBe("Dunks +1 · Playmaking −1 · Defense +2")
    expect(boostLine({ dunks: 0, shooting: 0, playmaking: 0, defense: 0 })).toBe("")
  })
})
