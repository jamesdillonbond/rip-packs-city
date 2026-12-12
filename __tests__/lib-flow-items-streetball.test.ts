// BALLERZ Streetball (2026-12-11, lib/flow-items/streetball.ts). Pinned:
//   * the summary parses the contracts' answer (numbers arrive as strings) and keeps every board rack;
//   * a misshapen answer THROWS — never an empty summary that reads as "nobody played";
//   * a wallet's record sums the holder and its HybridCustody parent, and "played" is any game at all;
//   * a Baller's racks are matched by Gaia NFT id, best first; the top racks are the best of the boards.
import { describe, expect, it, vi } from "vitest"
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
import { combineLines, hasPlayed, horseForBaller, horseForSneaker, horseLetters, parseLine, parseSummary, racksForBaller, rumbleEntries, rumbleForBaller, rumbleForSneaker, rumblePlaceLabel, streetballDayLabel, topRacks } from "@/lib/flow-items/streetball"
import { ballerzOfficialUrl } from "@/lib/flow-items/format"
import { rarestOf } from "@/components/item-collection/ItemBinder"

const raw = {
  today: "20799", pickupGames: "26", horseChallenges: "15", shootoutRacks: "300",
  racks: [
    { day: "20743", player: "0x2d03fb6a06690a82", ballerID: "384", ballerNumber: "286", points: "20" },
    { day: "20750", player: "0x2d03fb6a06690a82", ballerID: "384", ballerNumber: "286", points: "23" },
    { day: "20750", player: "0x7ab6ddec8328399a", ballerID: "2772", ballerNumber: "4609", points: "23" },
  ],
  champs: [
    { week: "0", player: "0x2d03fb6a06690a82", ballerID: "9483", ballerNumber: "2623", team: "Seattle Scream", entrants: "3" },
    { week: "2", player: "0x371b35bf4d4c9001", ballerID: "1283", ballerNumber: "1100", team: "Phoenix Skulls", entrants: "5" },
  ],
}

describe("parseSummary", () => {
  it("reads counts, racks newest day first and champions newest week first", () => {
    const s = parseSummary(raw, "2026-12-12T00:00:00Z")
    expect(s).toMatchObject({ today: 20799, pickupGames: 26, horseChallenges: 15, shootoutRacks: 300 })
    expect(s.racks.map((r) => r.day)).toEqual([20750, 20750, 20743])
    expect(s.champs.map((c) => c.week)).toEqual([2, 0])
    expect(s.champs[0]).toMatchObject({ ballerId: 1283, ballerNumber: 1100, team: "Phoenix Skulls", entrants: 5 })
  })

  it("a misshapen answer throws rather than reading as an empty summary", () => {
    expect(() => parseSummary(null, "x")).toThrow()
    expect(() => parseSummary({ ...raw, racks: undefined }, "x")).toThrow()
    expect(() => parseSummary({ ...raw, shootoutRacks: "lots" }, "x")).toThrow()
  })

  it("a Baller's racks match by NFT id, best first; the top racks break ties by the earlier day", () => {
    const s = parseSummary(raw, "x")
    expect(racksForBaller(s, 384).map((r) => r.points)).toEqual([23, 20])
    expect(racksForBaller(s, 1)).toEqual([])
    expect(topRacks(s, 2).map((r) => [r.points, r.ballerId])).toEqual([[23, 384], [23, 2772]])
  })

  it("days are the contract's own UTC days", () => {
    expect(streetballDayLabel(20731)).toBe("Oct 5, 2026")
  })
})

describe("a wallet's record", () => {
  const holder = parseLine({ player: "0xf5dac02e7209e709", pickup: null, horse: null, shootout: null, rumbleTitles: "0" })
  const parent = parseLine({ player: "0x2d03fb6a06690a82", pickup: { wins: "10", losses: "6", pointsFor: "158", pointsAgainst: "141", streak: "-1" }, horse: { wins: "5", losses: "2" }, shootout: { racks: "45", points: "628", best: "21" }, rumbleTitles: "1" })

  it("a Dapper wallet with no record of its own still shows its linked wallet's games", () => {
    expect(hasPlayed([holder])).toBe(false)
    expect(hasPlayed([holder, parent])).toBe(true)
    expect(combineLines([holder, parent])).toMatchObject({ pickup: { wins: 10, losses: 6 }, horse: { wins: 5, losses: 2 }, shootout: { racks: 45, best: 21 }, rumbleTitles: 1 })
  })

  it("sums two players' records and keeps the best rack", () => {
    const c = combineLines([parent, parseLine({ player: "0x1", pickup: { wins: "1", losses: "0", pointsFor: "15", pointsAgainst: "9", streak: "1" }, horse: null, shootout: { racks: "2", points: "30", best: "25" }, rumbleTitles: "0" })])
    expect(c.pickup).toMatchObject({ wins: 11, losses: 6 })
    expect(c.shootout).toEqual({ racks: 47, points: 658, best: 25 })
  })
})

describe("ballerz.com link and rarest held", () => {
  it("links by Baller number, the contract's own ExternalURL; no number, no link", () => {
    expect(ballerzOfficialUrl(1749)).toBe("https://ballerz.com/ballerz/1749")
    expect(ballerzOfficialUrl(null)).toBeNull()
    expect(ballerzOfficialUrl(0)).toBeNull()
  })

  it("the rarest held Baller is the lowest rank; Ballerz with no rank are skipped", () => {
    const items = [
      { kind: "baller" as const, nft_id: "1", read: true, name: "Baller #1", image_url: null, overall: null, positions: null, division: null, template_id: 10 },
      { kind: "baller" as const, nft_id: "2", read: true, name: "Baller #2", image_url: null, overall: null, positions: null, division: null, template_id: 20 },
      { kind: "baller" as const, nft_id: "3", read: false, name: null, image_url: null, overall: null, positions: null, division: null, template_id: null },
    ]
    expect(rarestOf(items, { "10": { rank: 900, score: 100 }, "20": { rank: 12, score: 900 } })).toEqual({ template_id: 20, rank: 12, name: "Baller #2" })
    expect(rarestOf(items, {})).toBeNull()
  })
})

// 2026-12-11: every Rumble entry with the Sneaker it laced, and its place once the week is resolved.
describe("Rumble entries", () => {
  const e = (week: string, index: string, ballerID: string, sneakerID: string | null, power: string, score: string | null) =>
    ({ week, index, player: "0x2d03fb6a06690a82", ballerID, ballerNumber: "8567", team: "D.C. Dobermans", sneakerID, power, score })
  const rows = rumbleEntries([
    e("0", "0", "8809", "33052", "350", "675"),
    e("0", "1", "9483", null, "340", "700"),
    e("0", "2", "1283", "30995", "360", "700"),
    e("10", "0", "8809", "33052", "352", null),
  ])

  it("places a resolved week by score, an earlier entry first on a tie; an open week has no place", () => {
    const w0 = rows.filter((r) => r.week === 0)
    expect(w0.map((r) => [r.ballerId, r.place, r.entrants])).toEqual([[8809, 3, 3], [9483, 1, 3], [1283, 2, 3]])
    expect(rows[0]).toMatchObject({ week: 10, place: null, entrants: 1, sneakerId: 33052, score: null })
  })

  it("finds a Baller's and a Sneaker's entries by NFT id, and labels the place", () => {
    const s = parseSummary({ ...raw, rumble: [e("0", "0", "8809", "33052", "350", "675")] }, "t")
    expect(rumbleForBaller(s, 8809)).toHaveLength(1)
    expect(rumbleForSneaker(s, 33052)[0]).toMatchObject({ ballerId: 8809, power: 350 })
    expect(rumbleForSneaker(s, 1)).toEqual([])
    expect(rumblePlaceLabel(rows.find((r) => r.ballerId === 9483)!)).toBe("won, 3 in the field")
    expect(rumblePlaceLabel(rows.find((r) => r.ballerId === 1283)!)).toBe("finished 2nd of 3")
    expect(rumblePlaceLabel(rows[0])).toBe("entered, 1 in the field so far")
    expect(rumblePlaceLabel(rows[0], 10)).toBe("entered, 1 in the field so far")
    expect(rumblePlaceLabel({ ...rows[0], week: 4 }, 10)).toBe("entered with 1 in the field; that week was never decided on chain")
  })

  it("an answer with no Rumble list reads as none, the racks still parsed", () => {
    expect(parseSummary(raw, "t").rumble).toEqual([])
    expect(parseSummary(raw, "t").rumbleWeek).toBeNull()
    expect(parseSummary({ ...raw, rumbleWeek: "10" }, "t").rumbleWeek).toBe(10)
  })
})

describe("HORSE and Pickup state", () => {
  const side = (ballerID: string, sneakerID: string | null) => ({ player: "0x8a62bcb61681ef66", ballerID, ballerNumber: "8567", team: "D.C. Dobermans", sneakerID })
  const s = parseSummary({
    ...raw,
    horseRecent: [
      { challengeID: "10", challenger: side("1", null), defender: side("2", "5"), challengerWon: false, letters: ["5", "2"] },
      { challengeID: "11", challenger: side("8809", "28422"), defender: side("6394", "31895"), challengerWon: true, letters: ["1", "5"] },
    ],
    horseOpen: [{ challengeID: "12", side: side("8809", null), targetBallerID: null, expires: "1797050000.00000000" }],
    pickupWaiting: [side("8809", null), side("3", "4")],
  }, "t")

  it("keeps HORSE newest first, each side's letters, open challenges with expiry, and the waiting squad", () => {
    expect(s.horseRecent.map((g) => g.challengeId)).toEqual([11, 10])
    expect(s.horseRecent[0]).toMatchObject({ challengerWon: true, letters: [1, 5], challenger: { ballerId: 8809, sneakerId: 28422 } })
    expect(s.horseOpen[0]).toMatchObject({ challengeId: 12, targetBallerId: null })
    expect(s.horseOpen[0].expiresAt).toMatch(/^2026-/)
    expect(s.pickupWaiting.map((g) => g.ballerId)).toEqual([8809, 3])
  })

  it("finds a Baller's and a Sneaker's games from either side", () => {
    expect(horseForBaller(s, 6394)[0]).toMatchObject({ won: false, myLetters: 5, oppLetters: 1 })
    expect(horseForBaller(s, 8809)[0]).toMatchObject({ won: true, myLetters: 1 })
    expect(horseForSneaker(s, 5)[0]).toMatchObject({ won: true, me: { ballerId: 2 } })
    expect(horseLetters(0)).toBe("no letters")
    expect(horseLetters(3)).toBe("H-O-R")
    expect(horseLetters(9)).toBe("H-O-R-S-E")
  })

  it("an answer without HORSE or Pickup state reads as none", () => {
    const bare = parseSummary(raw, "t")
    expect([bare.horseRecent, bare.horseOpen, bare.pickupWaiting]).toEqual([[], [], []])
  })
})

