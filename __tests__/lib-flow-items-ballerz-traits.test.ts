import { describe, expect, it, vi } from "vitest"
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
import { accessoriesOf, ballerzTeamHref, ballerzTeamSlug, parseTraitBoard, teamForSlug, teamRanking, traitHref, traitLines, traitProgress } from "@/lib/flow-items/ballerz-traits"
import { latestPlayedSeason, parseSummary, seasonLinesForTeam, seasonStandings } from "@/lib/flow-items/streetball"

// BALLERZ stats and traits (2026-12-24).
const line = (trait: string, value: string, n: number, overall = 79.6) => ({ trait, value, n, overall, shooting: 79, playmaking: 80, defense: 79, dunks: 80, best: 90, best_template: 7, best_number: 9, captains: 1, located: n, holders: 3 })
const spread = { min: 60, p10: 68, p50: 80, p90: 91, p99: 98, max: 99, n90: 1261 }
const rawBoard = {
  total: 9902,
  traits: [line("body", "Zombie", 295, 79.7), line("body", "Devil", 55, 79.5), line("accessory", "None", 3372), line("accessory", "Headband", 3076), line("accessory", "Gold Chain", 23, 80.3), line("hair", "Afro", 352), line("role", "Captain", 371), line("jersey", "Home", 4833), line("team", "Portland Bats", 222, 79.8), line("team", "Team Flow (M)", 41, 80.3), line("team", "D.C. Dobermans", 221, 79.2)],
  ratings: { overall: spread, shooting: spread, playmaking: spread, defense: spread, dunks: spread },
}

describe("trait board", () => {
  const b = parseTraitBoard(rawBoard)
  it("lists a trait rarest first, and teams by average overall", () => {
    expect(traitLines(b, "body").map((t) => t.value)).toEqual(["Devil", "Zombie"])
    expect(teamRanking(b).map((t) => t.value)).toEqual(["Team Flow (M)", "Portland Bats", "D.C. Dobermans"])
  })
  it("a misshapen or empty answer throws, so it is never cached or shown as 'no traits'", () => {
    for (const bad of [null, {}, { ...rawBoard, traits: [] }, { ...rawBoard, total: 0 }, { ...rawBoard, ratings: { overall: spread } }]) expect(() => parseTraitBoard(bad)).toThrow()
  })
})

describe("names and links", () => {
  it("team slugs carry no edge dashes and resolve back to one team", () => {
    expect(["D.C. Dobermans", "Team Flow (M)", "St. Louis Orcs"].map(ballerzTeamSlug)).toEqual(["d-c-dobermans", "team-flow-m", "st-louis-orcs"])
    expect(teamForSlug(["Team Flow (M)", "Team Flow (W)"], "team-flow-w")).toBe("Team Flow (W)")
    expect(teamForSlug(["Team Flow (M)"], "team-flow")).toBeNull()
    expect(ballerzTeamHref("Portland Bats")).toBe("/ballerz/team/portland-bats")
  })
  it("a look links to the catalog filtered to it", () => {
    expect(traitHref("accessory", "Gold Chain")).toBe("/ballerz/market?accessory=Gold+Chain&sort=overall")
    expect(traitHref("team", "Portland Bats")).toBe("/ballerz/team/portland-bats")
  })
  it("accessories split as Gaia writes them; None is not one", () => {
    expect(accessoriesOf("Headband, 3D Glasses")).toEqual(["Headband", "3D Glasses"])
    expect(accessoriesOf("Armband Headband")).toEqual(["Armband Headband"])
    expect(accessoriesOf("None")).toEqual([])
  })
})

describe("traitProgress", () => {
  it("counts each look once and names what is missing, never 'None'", () => {
    const r = traitProgress([{ body: "Zombie", hair: "Afro", role: "Player", accessories: "Headband" }, { body: "Zombie", accessories: "None" }, null], { body: ["Devil", "Zombie"], hair: ["Afro"], accessory: ["Gold Chain", "Headband", "None"], role: ["Captain", "Player"] })
    expect(r).toEqual([
      { trait: "body", held: 1, of: 2, missing: ["Devil"] },
      { trait: "hair", held: 1, of: 1, missing: [] },
      { trait: "accessory", held: 1, of: 2, missing: ["Gold Chain"] },
      { trait: "role", held: 1, of: 2, missing: ["Captain"] },
    ])
  })
  it("counts faces like any look; a bare face is not one to collect, and an unread face list shows no line", () => {
    const held = [{ face: "Gold Grillz" }, { face: "None" }, {}]
    expect(traitProgress(held, { face: ["Gold Grillz", "None", "Tongue Out"] })).toEqual([{ trait: "face", held: 1, of: 2, missing: ["Tongue Out"] }])
    expect(traitProgress(held, {})).toEqual([])
    expect(traitHref("face", "Euro 'Stache")).toBe("/ballerz/market?face=Euro+%27Stache&sort=overall")
  })
})

describe("Streetball seasons", () => {
  const t = (season: number, team: string, wins: number, losses: number, points: number) => ({ season: String(season), team, wins: String(wins), losses: String(losses), points: String(points) })
  const base = { today: "20811", pickupGames: "26", horseChallenges: "15", shootoutRacks: "300", racks: [], champs: [] }
  const s = parseSummary({ ...base, pickupSalaryCap: "21", season: "2", seasonStart: "1791229401.00000000", seasonLength: "2419200.00000000", seasonMinGames: "10", seasonChamps: { "0": "Portland Bats" },
    teams: [], seasonTeams: [t(0, "Nashville Miracle", 3, 0, 13), t(0, "Seattle Scream", 4, 6, 27), t(0, "Portland Bats", 8, 4, 42), t(0, "Dallas Pythons", 5, 5, 20), t(1, "Portland Bats", 1, 0, 5)] }, "t")
  it("orders as the contract does: ten results first, then win share — an unbeaten 3-0 does not lead", () => {
    expect(seasonStandings(s.season!, 0).map((x) => x.team)).toEqual(["Portland Bats", "Dallas Pythons", "Seattle Scream", "Nashville Miracle"])
    expect(s.season!.champions).toEqual([{ season: 0, team: "Portland Bats" }])
    expect(latestPlayedSeason(s.season!)).toBe(1)
    expect(seasonLinesForTeam(s.season!, "Portland Bats").map((x) => x.season)).toEqual([1, 0])
    expect(s.pickupSalaryCap).toBe(21)
  })
  it("an answer without season data is null, not an empty season", () => {
    expect(parseSummary(base, "t")).toMatchObject({ season: null, pickupSalaryCap: null })
  })
})
