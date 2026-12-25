import { describe, expect, it } from "vitest"
import { bestSquadAgainst, COURT_TRIES } from "@/lib/flow-items/streetball-court"
import { pickupOdds } from "@/lib/flow-items/streetball-pickup-odds"
import { bestPickupSquad, pickupSalary, topPickupSquads, type SquadBaller } from "@/lib/flow-items/streetball-squad"

// A wallet's best squad against the one waiting on the court (2026-12-24, lib/flow-items/streetball-court.ts).
const lcg = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const wallet = (n: number, seed: number): SquadBaller[] => { const r = lcg(seed); const v = () => 60 + Math.floor(r() * 36); return Array.from({ length: n }, (_, i) => ({ nftId: String(i + 1), templateId: i + 1, name: `Baller #${i + 1}`, team: `T${i % 6}`, role: i % 9 === 0 ? "Captain" : "Player", dunks: v(), shooting: v(), playmaking: v(), defense: v() })) }
const rival = [90, 82, 78].map((v) => ({ dunks: v, shooting: v, playmaking: v, defense: v }))
const total = (s: { total: number }) => s.total

describe("topPickupSquads", () => {
  it("is the strongest squads in order, each once, all under the cap, and its first is bestPickupSquad", () => {
    for (const n of [12, 120]) {
      const w = wallet(n, n)
      const top = topPickupSquads(w, [], 21, 25)
      expect(top).toHaveLength(25)
      expect(top.map(total)).toEqual([...top.map(total)].sort((a, b) => b - a))
      expect(new Set(top.map((s) => s.picks.map((p) => p.baller.nftId).sort().join())).size).toBe(25)
      for (const s of top) expect(s.payroll).toBeLessThanOrEqual(21)
      expect(top[0]).toEqual(bestPickupSquad(w, [], 21))
    }
  })
})

describe("bestSquadAgainst", () => {
  it("is the likeliest winner of every squad a small wallet can field", () => {
    const w = wallet(7, 3)
    const every = topPickupSquads(w, [], 21, 1000)
    const best = Math.max(...every.map((s) => pickupOdds(s.picks.map((p) => p.skills), rival)!.chanceA))
    const r = bestSquadAgainst(rival, w, [], 21)!
    expect(every.length).toBeLessThanOrEqual(COURT_TRIES)
    expect(r.tried).toBe(every.length)
    expect(r.chance).toBe(best)
  })
  it("is never worse than the squad with the most skill points, and can be a different one", () => {
    let other = 0
    for (let seed = 1; seed <= 12; seed++) {
      const w = wallet(14, seed)
      const strongest = bestPickupSquad(w, [], 21)!
      const r = bestSquadAgainst(rival, w, [], 21)!
      expect(r.chance).toBeGreaterThanOrEqual(pickupOdds(strongest.picks.map((p) => p.skills), rival)!.chanceA)
      if (r.squad.picks.map((p) => p.baller.nftId).join() !== strongest.picks.map((p) => p.baller.nftId).join()) other++
    }
    expect(other).toBeGreaterThan(0)
  })
  it("is null when no three Ballerz fit under the cap", () => {
    const star = { ...wallet(1, 1)[0], dunks: 99, shooting: 99, playmaking: 99, defense: 99 }
    expect(pickupSalary(star)).toBe(20)
    expect(bestSquadAgainst(rival, [star, { ...star, nftId: "2" }, { ...star, nftId: "3" }], [], 21)).toBeNull()
  })
})
