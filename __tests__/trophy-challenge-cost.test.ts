import { describe, it, expect } from "vitest"

// The live challenge banner's price (2026-12-20): lib/trophy/challenge-cost.ts.
import { planChallengeCost, loadListings, loadPlayerEditions, fullSetCost, type PricedListing } from "@/lib/trophy/challenge-cost"
import { parseChallengeRules } from "@/lib/trophy/challenge-rules"

const L = (editionKey: string, askUsd: number, onTeam = false, nftId: string | null = null): PricedListing => ({ editionKey, askUsd, onTeam, nftId })
const team = { count: 3 }

describe("planChallengeCost", () => {
  it("prices the team slots from team listings only, the rest from the cheapest of all", () => {
    const listings = [L("a", 0.19), L("b", 0.2), L("c", 0.22), L("d", 0.23, true), L("e", 0.23, true), L("f", 0.29, true), L("g", 0.5, true), L("h", 0.24)]
    const p = planChallengeCost({ team, teamOwned: 0, offTeamOwned: 0, listings })
    expect(p).toEqual({ need: 6, teamNeed: 3, costUsd: 1.36, short: 0 })
  })
  it("never prices two slots from one edition's single low ask", () => {
    const p = planChallengeCost({ team: null, teamOwned: 0, offTeamOwned: 0, listings: [L("a", 1), L("a", 1), L("b", 2)] })
    expect(p.costUsd).toBe(3)
    expect(p.short).toBe(4)
  })
  it("off-team pieces past the allowance don't count; the team slots still need buying", () => {
    const p = planChallengeCost({ team, teamOwned: 0, offTeamOwned: 10, listings: [L("t1", 5, true), L("t2", 6, true), L("t3", 7, true), L("x", 0.1)] })
    expect(p).toEqual({ need: 3, teamNeed: 3, costUsd: 18, short: 0 })
  })
  it("a team piece fills any slot; holding enough needs nothing", () => {
    expect(planChallengeCost({ team, teamOwned: 6, offTeamOwned: 0, listings: [] })).toEqual({ need: 0, teamNeed: 0, costUsd: null, short: 0 })
    expect(planChallengeCost({ team, teamOwned: 4, offTeamOwned: 1, listings: [L("x", 2)] })).toEqual({ need: 1, teamNeed: 0, costUsd: 2, short: 0 })
  })
  it("an unpriceable team slot is short, not filled by an off-team listing; nothing priced → null, never $0", () => {
    const p = planChallengeCost({ team, teamOwned: 0, offTeamOwned: 3, listings: [L("t1", 1, true), L("x", 0.1), L("y", 0.1)] })
    expect(p).toEqual({ need: 3, teamNeed: 3, costUsd: 1, short: 2 })
    expect(planChallengeCost({ team: null, teamOwned: 0, offTeamOwned: 0, listings: [] }).costUsd).toBeNull()
  })
})

function db(tables: Record<string, { data: unknown; error: unknown }>, seen: string[] = []) {
  return {
    from(t: string) {
      const c: any = {}
      for (const m of ["select", "eq", "in", "gte", "order", "limit", "not"]) c[m] = (...a: unknown[]) => { seen.push(`${t}.${m}:${JSON.stringify(a)}`); return c }
      c.then = (res: any, rej: any) => Promise.resolve(tables[t]).then(res, rej)
      return c
    },
  }
}

describe("loaders", () => {
  const rules = parseChallengeRules({ player_names: ["CJ McCollum"], team_minimum: { count: 3, team_names: ["Portland Trail Blazers"] }, collection_slugs: ["nba_top_shot", "panini_blockchain"] })
  it("keeps canonical Top Shot editions only and marks the team", async () => {
    const r = await loadPlayerEditions(db({ editions: { data: [{ external_id: "51:1747", team_name: "Portland Trail Blazers" }, { external_id: "90:3070::4", team_name: "New Orleans Pelicans" }, { external_id: "uuid-x:uuid-y", team_name: "Portland Trail Blazers" }], error: null } }), rules)
    expect(r.ok && [...r.value]).toEqual([["51:1747", true], ["90:3070::4", false]])
  })
  it("reads only asks confirmed in the last 7 days", async () => {
    const seen: string[] = []
    const now = Date.parse("2026-12-20T00:00:00Z")
    const r = await loadListings(db({ edition_offers: { data: [{ external_id: "51:1747", low_ask: "0.23", low_ask_nft_id: 9 }, { external_id: "nope", low_ask: 1 }, { external_id: "90:3070::4", low_ask: 0 }], error: null } }, seen), new Map([["51:1747", true], ["90:3070::4", false]]), now)
    expect(r.ok && r.value).toEqual([{ editionKey: "51:1747", askUsd: 0.23, onTeam: true, nftId: "9" }])
    expect(seen).toContain(`edition_offers.gte:${JSON.stringify(["low_ask_confirmed_at", "2026-12-13T00:00:00.000Z"])}`)
  })
  it("a failed read is no price, never a price of $0", async () => {
    expect(await fullSetCost(db({ editions: { data: null, error: { message: "down" } } }), rules)).toBeNull()
    expect(await fullSetCost(db({ editions: { data: [{ external_id: "51:1747", team_name: "Portland Trail Blazers" }], error: null }, edition_offers: { data: null, error: { message: "x" } } }), rules)).toBeNull()
    // A challenge that takes no Top Shot pieces has no Top Shot price.
    expect(await fullSetCost(db({}), parseChallengeRules({ player_names: ["X"], collection_slugs: ["panini_blockchain"] }))).toBeNull()
  })
})
