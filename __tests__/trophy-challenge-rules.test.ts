import { describe, it, expect } from "vitest"
import {
  checkChallengePin,
  countOffTeamPieces,
  parseChallengeRules,
  playerLabelMatches,
  teamSlotsFull,
} from "@/lib/trophy/challenge-rules"
import { PANINI_COLLECTION_ID } from "@/lib/trophy/slab-href"

// Pins the server-side Dame Time rule check (2026-11-06). The player is the
// EDITION's, resolved through the collector's own wallets — never the request
// body's `playerName`.

const TS = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const DAME = parseChallengeRules({
  player_names: ["Damian Lillard"],
  collection_slugs: ["nba_top_shot", "panini_blockchain"],
  require_owned: true,
})

type Tables = Record<string, { data: any; error: any } | { data: any; error: any }[]>

/** A table-keyed fake supabase client: every chain on table T resolves to tables[T]. */
function fakeDb(tables: Tables, calls: { table: string; filters: any[] }[] = []) {
  return {
    from(table: string) {
      const rec = { table, filters: [] as any[] }
      calls.push(rec)
      const b: any = {}
      for (const m of ["select", "eq", "in", "not", "limit", "is", "order", "neq", "contains", "like"]) {
        b[m] = (...args: any[]) => {
          rec.filters.push([m, ...args])
          return b
        }
      }
      // An array is a queue: each chain on the table takes the next response (the last one repeats).
      const t = tables[table]
      const res = Array.isArray(t) ? (t.length > 1 ? t.shift() : t[0]) : t
      b.then = (resolve: any) => resolve(res ?? { data: [], error: null })
      return b
    },
  }
}

const happy: Tables = {
  collections: { data: [{ slug: "nba_top_shot" }], error: null },
  saved_wallets: { data: [{ wallet_addr: "0xabc" }], error: null },
  wallet_moments_cache: { data: [{ edition_key: "1:2" }], error: null },
  editions: { data: [{ player_name: "Damian Lillard" }], error: null },
}

const input = { userId: "u1", momentId: "m1", collectionId: TS, paniniPlayerName: null }

describe("playerLabelMatches — a name is not a substring", () => {
  it("matches the exact player, case/whitespace-insensitively", () => {
    expect(playerLabelMatches("Damian Lillard", ["Damian Lillard"])).toBe(true)
    expect(playerLabelMatches("  damian   LILLARD ", ["Damian Lillard"])).toBe(true)
  })
  it("matches a multi-player Panini card that features him", () => {
    expect(playerLabelMatches("Damian Lillard | Donovan Mitchell", ["Damian Lillard"])).toBe(true)
  })
  it("does NOT match a different player who shares a word", () => {
    expect(playerLabelMatches("Damian Jones", ["Damian Lillard"])).toBe(false)
    expect(playerLabelMatches("Damian Lillard Jr.", ["Damian Lillard"])).toBe(false)
  })
  it("an absent label is not a match", () => {
    expect(playerLabelMatches(null, ["Damian Lillard"])).toBe(false)
  })
})

describe("checkChallengePin — Dame Time", () => {
  it("a held Dame Top Shot Moment is eligible", async () => {
    expect((await checkChallengePin(fakeDb(happy), DAME, "Dame Time", input)).kind).toBe("eligible")
  })

  it("resolves ownership through the collector's OWN saved wallets", async () => {
    const calls: { table: string; filters: any[] }[] = []
    await checkChallengePin(fakeDb(happy, calls), DAME, "Dame Time", input)
    const wmc = calls.find((c) => c.table === "wallet_moments_cache")!
    expect(wmc.filters).toContainEqual(["in", "wallet_address", ["0xabc"]])
    // collection-scoped: a moment_id is unique only within a collection
    expect(wmc.filters).toContainEqual(["eq", "collection_id", TS])
  })

  it("another player's Moment is ineligible and says whose it is", async () => {
    const r = await checkChallengePin(
      fakeDb({ ...happy, editions: { data: [{ player_name: "Anfernee Simons" }], error: null } }),
      DAME,
      "Dame Time",
      input
    )
    expect(r.kind).toBe("ineligible")
    if (r.kind === "ineligible") {
      expect(r.status).toBe(422)
      expect(r.error).toContain("Anfernee Simons")
    }
  })

  it("a Moment not in the collector's wallets is ineligible (403)", async () => {
    const r = await checkChallengePin(
      fakeDb({ ...happy, wallet_moments_cache: { data: [], error: null } }),
      DAME,
      "Dame Time",
      input
    )
    expect(r).toMatchObject({ kind: "ineligible", status: 403 })
  })

  it("a collection outside the challenge is ineligible", async () => {
    const r = await checkChallengePin(
      fakeDb({ ...happy, collections: { data: [{ slug: "nfl_all_day" }], error: null } }),
      DAME,
      "Dame Time",
      input
    )
    expect(r.kind).toBe("ineligible")
  })

  it("⚠ a FAILED read is 'unchecked', never 'that isn't a Dame Moment'", async () => {
    for (const t of ["collections", "saved_wallets", "wallet_moments_cache", "editions"]) {
      const r = await checkChallengePin(
        fakeDb({ ...happy, [t]: { data: null, error: { message: "boom" } } }),
        DAME,
        "Dame Time",
        input
      )
      expect(r.kind, t).toBe("unchecked")
    }
  })

  it("a missing edition row says we can't identify it, not that it isn't Dame", async () => {
    const r = await checkChallengePin(
      fakeDb({ ...happy, editions: { data: [], error: null } }),
      DAME,
      "Dame Time",
      input
    )
    expect(r.kind).toBe("ineligible")
    if (r.kind === "ineligible") expect(r.error).not.toMatch(/Dame Time is/)
  })

  it("Panini uses the server-verified card label, not a wallet lookup", async () => {
    const calls: { table: string; filters: any[] }[] = []
    const db = fakeDb({ ...happy, collections: { data: [{ slug: "panini_blockchain" }], error: null } }, calls)
    const ok = await checkChallengePin(db, DAME, "Dame Time", {
      ...input,
      collectionId: PANINI_COLLECTION_ID,
      paniniPlayerName: "Damian Lillard",
    })
    expect(ok.kind).toBe("eligible")
    expect(calls.some((c) => c.table === "wallet_moments_cache")).toBe(false)
    const no = await checkChallengePin(db, DAME, "Dame Time", {
      ...input,
      collectionId: PANINI_COLLECTION_ID,
      paniniPlayerName: "Jrue Holiday",
    })
    expect(no.kind).toBe("ineligible")
  })
})


// 2026-12-12 (Trevor): the CJ McCollum challenge — "3 slots with CJ on the Blazers, and 3 slots of CJ on any team".
describe("team_minimum — at least 3 of the 6 from his Blazers years", () => {
  const CJ = parseChallengeRules({
    player_names: ["CJ McCollum"],
    collection_slugs: ["nba_top_shot", "panini_blockchain"],
    require_owned: true,
    team_minimum: { count: 3, team_names: ["Portland Trail Blazers"], franchise_key: "NBA:blazers", label: "his Blazers years" },
  })
  const cjOn = (team: string | null): Tables => ({
    ...happy,
    editions: { data: [{ player_name: "CJ McCollum", team_name: team }], error: null },
  })

  it("parses the rule; a rule no case can satisfy is no rule", () => {
    expect(CJ.teamMinimum).toEqual({ count: 3, teamNames: ["Portland Trail Blazers"], franchiseKey: "NBA:blazers", label: "his Blazers years" })
    expect(parseChallengeRules({ team_minimum: { count: 7, team_names: ["X"] } }).teamMinimum).toBeNull()
    expect(parseChallengeRules({ team_minimum: { count: 3 } }).teamMinimum).toBeNull()
    expect(parseChallengeRules({}).teamMinimum).toBeNull()
  })

  it("off-team slots fill at 6 - count", () => {
    expect(teamSlotsFull(CJ.teamMinimum!, 2)).toBe(false)
    expect(teamSlotsFull(CJ.teamMinimum!, 3)).toBe(true)
  })

  it("a Pelicans CJ is eligible while an any-team slot is open, and says it is off-team", async () => {
    const r = await checkChallengePin(fakeDb(cjOn("New Orleans Pelicans")), CJ, "CJ Comes Home", { ...input, offTeamInCase: 2 })
    expect(r).toEqual({ kind: "eligible", onTeam: false })
  })

  it("once 3 off-team pieces are in, a Pelicans CJ is refused with the reason", async () => {
    const r = await checkChallengePin(fakeDb(cjOn("New Orleans Pelicans")), CJ, "CJ Comes Home", { ...input, offTeamInCase: 3 })
    expect(r.kind).toBe("ineligible")
    if (r.kind === "ineligible") expect(r.error).toMatch(/3 of your 6 from his Blazers years/)
  })

  it("a Blazers CJ is always eligible, even with the off-team slots full", async () => {
    const r = await checkChallengePin(fakeDb(cjOn("Portland Trail Blazers")), CJ, "CJ Comes Home", { ...input, offTeamInCase: 3 })
    expect(r).toEqual({ kind: "eligible", onTeam: true })
  })

  it("a CJ whose team we cannot place counts as off-team (never a Blazers slot)", async () => {
    const r = await checkChallengePin(fakeDb(cjOn(null)), CJ, "CJ Comes Home", { ...input, offTeamInCase: 3 })
    expect(r.kind).toBe("ineligible")
  })

  it("⚠ a caller that forgets offTeamInCase gets 'unchecked', never a silent pass", async () => {
    const r = await checkChallengePin(fakeDb(cjOn("New Orleans Pelicans")), CJ, "CJ Comes Home", input)
    expect(r.kind).toBe("unchecked")
  })

  it("⚠ a failed team read is 'unchecked'", async () => {
    const tables = { ...cjOn("Portland Trail Blazers") }
    let n = 0
    const db = {
      from(table: string) {
        const b: any = {}
        for (const m of ["select", "eq", "in", "not", "limit", "is", "order", "neq", "contains"]) b[m] = () => b
        b.then = (resolve: any) => {
          // the player check reads editions first; the team read is the second editions read
          if (table === "editions" && ++n === 2) return resolve({ data: null, error: new Error("boom") })
          return resolve(tables[table] ?? { data: [], error: null })
        }
        return b
      },
    }
    expect((await checkChallengePin(db, CJ, "CJ Comes Home", { ...input, offTeamInCase: 0 })).kind).toBe("unchecked")
  })

  it("a Panini card's team comes from the Panini team walk by its psku", async () => {
    const calls: { table: string; filters: any[] }[] = []
    const tables: Tables = {
      collections: { data: [{ slug: "panini_blockchain" }], error: null },
      panini_team_listings: { data: [{ sku: "s1" }], error: null },
    }
    const r = await checkChallengePin(fakeDb(tables, calls), CJ, "CJ Comes Home", {
      userId: "u1", momentId: "s1", collectionId: PANINI_COLLECTION_ID, paniniPlayerName: "CJ McCollum",
      paniniEditionId: "packcard-1_2_3_4", offTeamInCase: 3,
    })
    expect(r).toEqual({ kind: "eligible", onTeam: true })
    const l = calls.find((c) => c.table === "panini_team_listings")!
    expect(l.filters).toContainEqual(["eq", "psku", "packcard-1_2_3_4"])
    expect(l.filters).toContainEqual(["contains", "franchise_keys", ["NBA:blazers"]])
  })

  it("a Panini card not in the team walk is off-team", async () => {
    const tables: Tables = {
      collections: { data: [{ slug: "panini_blockchain" }], error: null },
      panini_team_listings: { data: [], error: null },
    }
    const r = await checkChallengePin(fakeDb(tables), CJ, "CJ Comes Home", {
      userId: "u1", momentId: "s1", collectionId: PANINI_COLLECTION_ID, paniniPlayerName: "CJ McCollum",
      paniniEditionId: "packcard-9", offTeamInCase: 3,
    })
    expect(r.kind).toBe("ineligible")
  })

  it("a Panini parallel with no listing row of its own takes its team from a sibling parallel of the same card", async () => {
    const calls: { table: string; filters: any[] }[] = []
    const tables: Tables = {
      collections: { data: [{ slug: "panini_blockchain" }], error: null },
      panini_team_listings: [{ data: [], error: null }, { data: [{ sku: "sib" }], error: null }],
    }
    const r = await checkChallengePin(fakeDb(tables, calls), CJ, "CJ Comes Home", {
      userId: "u1", momentId: "s1", collectionId: PANINI_COLLECTION_ID, paniniPlayerName: "CJ McCollum",
      paniniEditionId: "packcard-1551_284633_7102283_236", offTeamInCase: 3,
    })
    expect(r).toEqual({ kind: "eligible", onTeam: true })
    const l = calls.filter((c) => c.table === "panini_team_listings")
    expect(l).toHaveLength(2)
    expect(l[1].filters).toContainEqual(["like", "psku", "packcard-1551\\_%\\_236"])
    expect(l[1].filters).toContainEqual(["contains", "franchise_keys", ["NBA:blazers"]])
  })

  it("a Panini parallel whose siblings are all on another team stays off-team", async () => {
    const tables: Tables = {
      collections: { data: [{ slug: "panini_blockchain" }], error: null },
      panini_team_listings: [{ data: [], error: null }, { data: [], error: null }],
    }
    const r = await checkChallengePin(fakeDb(tables), CJ, "CJ Comes Home", {
      userId: "u1", momentId: "s1", collectionId: PANINI_COLLECTION_ID, paniniPlayerName: "CJ McCollum",
      paniniEditionId: "packcard-1819_346902_9128416_202", offTeamInCase: 3,
    })
    expect(r.kind).toBe("ineligible")
  })

  it("countOffTeamPieces re-resolves Flow pieces through the wallet index, not their stored edition_id", async () => {
    const calls: { table: string; filters: any[] }[] = []
    const off = await countOffTeamPieces(fakeDb(cjOn("New Orleans Pelicans"), calls), CJ.teamMinimum!, [
      { collection_id: TS, moment_id: "m1", edition_id: "forged:1" },
      { collection_id: TS, moment_id: "m2", edition_id: "forged:2" },
    ])
    expect(off).toEqual({ ok: true, n: 2 })
    const eds = calls.filter((c) => c.table === "editions")
    expect(eds.every((c) => !c.filters.some((f) => f[2] === "forged:1" || f[2] === "forged:2"))).toBe(true)
  })

  it("a challenge with no team rule is unchanged (no onTeam, no extra reads)", async () => {
    const calls: { table: string; filters: any[] }[] = []
    const r = await checkChallengePin(fakeDb(happy, calls), DAME, "Dame Time", input)
    expect(r).toEqual({ kind: "eligible" })
    expect(calls.filter((c) => c.table === "editions")).toHaveLength(1)
  })
})
