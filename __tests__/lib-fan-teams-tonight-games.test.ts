import { describe, it, expect } from "vitest"
import { buildTonightGames, flowWallets, gameState, parseHeld, slateDateET } from "@/lib/fan-teams/tonight-games"

const g = (gameId: string, awayTeam: string, homeTeam: string, tipoffAt: string | null, status = "scheduled") => ({ gameId, awayTeam, homeTeam, tipoffAt, status })
const NOW = Date.parse("2026-12-27T22:00:00Z")

describe("slateDateET", () => {
  it("stays on the same NBA day after midnight Eastern, while West Coast games are on", () => {
    expect(slateDateET(new Date("2026-12-27T20:00:00Z"))).toBe("2026-12-27")
    expect(slateDateET(new Date("2026-12-28T05:30:00Z"))).toBe("2026-12-27") // 9:30 PM PT, 12:30 AM ET
    expect(slateDateET(new Date("2026-12-28T08:59:00Z"))).toBe("2026-12-27") // 3:59 AM ET
    expect(slateDateET(new Date("2026-12-28T09:00:00Z"))).toBe("2026-12-28") // 4:00 AM ET
  })
})

describe("gameState", () => {
  it("final wins; a tipped-off game the feed still calls scheduled has started; no time is upcoming", () => {
    expect(gameState({ status: "final", tipoffAt: "2026-12-27T18:00:00Z" }, NOW)).toBe("final")
    expect(gameState({ status: "scheduled", tipoffAt: "2026-12-27T20:30:00Z" }, NOW)).toBe("started")
    expect(gameState({ status: "scheduled", tipoffAt: "2026-12-27T23:00:00Z" }, NOW)).toBe("upcoming")
    expect(gameState({ status: "scheduled", tipoffAt: null }, NOW)).toBe("upcoming")
  })
})

describe("flowWallets", () => {
  it("keeps each Flow address once, lower-cased, and drops an Aptos or malformed one", () => {
    expect(flowWallets([
      { wallet_addr: "0xBD94CADE097E50AC" }, { wallet_addr: "0xbd94cade097e50ac" },
      { wallet_addr: "0x" + "a".repeat(64) }, { wallet_addr: "0x123" }, { wallet_addr: null },
    ])).toEqual(["0xbd94cade097e50ac"])
    expect(flowWallets(null)).toEqual([])
  })
})

describe("parseHeld", () => {
  it("an unexpected shape is null, never an empty holding", () => {
    expect(parseHeld(null)).toBeNull()
    expect(parseHeld({ players: [] })).toBeNull()
    expect(parseHeld({ held_total: 3 })).toBeNull()
    expect(parseHeld({ held_total: 0, players: [] })).toEqual({ heldTotal: 0, players: [] })
  })
})

describe("buildTonightGames", () => {
  const held = [
    { name: "B Two", team: "OKC", moments: 2, slug: "b-two" },
    { name: "A One", team: "HOU", moments: 5, slug: "a-one" },
    { name: "Elsewhere", team: "POR", moments: 9, slug: "elsewhere" },
  ]
  it("counts both teams' players, most Moments first, and nobody from another team", () => {
    const [game] = buildTonightGames([g("1", "OKC", "HOU", "2026-12-27T23:00:00Z")], held, NOW)
    expect(game.moments).toBe(7)
    expect(game.players.map((p) => p.slug)).toEqual(["a-one", "b-two"])
  })
  it("games still to finish come before finals, then tip-off order", () => {
    const out = buildTonightGames([
      g("fin", "A", "B", "2026-12-27T17:00:00Z", "final"), g("late", "C", "D", "2026-12-28T03:00:00Z"),
      g("early", "E", "F", "2026-12-27T23:00:00Z"), g("on", "G", "H", "2026-12-27T21:00:00Z"),
    ], [], NOW)
    expect(out.map((x) => x.gameId)).toEqual(["on", "early", "late", "fin"])
    expect(out.every((x) => x.moments === 0)).toBe(true)
  })
})
