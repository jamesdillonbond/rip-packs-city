import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))

import { fetchFieldRecap, normalizeFieldNights, objectiveText, topUsage, FIELD_RECAP_NIGHTS } from "@/lib/fast-break/field-recap"

// "How the field did" (2026-12-18): finished Fast Break nights with the whole field's totals.
// The defect this file exists to prevent is the page's usual one: a read that failed, or a
// night whose totals do not add up, rendered as a confident number.

/** A chainable supabase-js stand-in that records what was asked and resolves `result`. */
function db(result: unknown, opts: { hang?: boolean; names?: unknown; namesHang?: boolean } = {}) {
  const calls: Array<[string, unknown[]]> = []
  const builder = (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "eq", "not", "order", "limit", "in"]) {
      b[m] = (...args: unknown[]) => {
        calls.push([m, args])
        return b
      }
    }
    b.then = (resolve: (v: unknown) => void) => {
      if (table === "topshot_atlas_players") {
        if (!opts.namesHang) resolve(opts.names ?? { data: [], error: null })
      } else if (!opts.hang) resolve(result)
    }
    return b
  }
  return { client: { from: (t: string) => (calls.push(["from", [t]]), builder(t)) }, calls }
}

const USAGE = [
  { playerId: "30", lineupPct: 42.099, lineupCount: "770" },
  { playerId: "10", lineupPct: 84.199, lineupCount: "1540" },
  { playerId: "20", lineupPct: 78.676, lineupCount: "1439" },
  { playerId: "40", lineupPct: 65.6, lineupCount: "1200" },
]
const NAMES = new Map([
  ["10", "Ten Player"],
  ["20", "Twenty Player"],
  ["40", "Forty Player"],
])

const ROW = {
  contest_id: "c-1",
  game_date: "2026-12-17",
  targets: { fg3m: 16 },
  requirement_text: null,
  submissions: 1829,
  wins: 657,
  losses: 1171,
  has_win_condition: true,
}

describe("objectiveText", () => {
  it("words a one-stat target", () => {
    expect(objectiveText({ fg3m: 16 })).toBe("Combine for 16 3-Pointers Made")
  })

  it("puts the larger number first on a two-stat night", () => {
    expect(objectiveText({ blk: 5, reb: 49 })).toBe("Combine for 49 Rebounds + 5 Blocks")
  })

  it("leaves a target it cannot read blank instead of guessing", () => {
    for (const bad of [null, undefined, "pts", [], {}, { dunks: 4 }, { pts: "many" }, { pts: 0 }, { pts: 130, dunks: 2 }]) {
      expect(objectiveText(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe("normalizeFieldNights", () => {
  it("turns a finished night into entries, cleared, scored and a whole percent", () => {
    expect(normalizeFieldNights([ROW])).toEqual([
      {
        gameDate: "2026-12-17",
        objective: "Combine for 16 3-Pointers Made",
        requirement: null,
        entries: 1829,
        cleared: 657,
        scored: 1828,
        clearedPct: 36,
        topUsed: null,
      },
    ])
  })

  it("divides by the lineups Top Shot scored, not by the entries", () => {
    // 657 / 1828 = 35.94 % and 657 / 1829 = 35.92 %: the same here, so use a night where they differ.
    const [n] = normalizeFieldNights([{ ...ROW, submissions: 1000, wins: 300, losses: 300 }])
    expect(n.clearedPct).toBe(50)
    expect(n.scored).toBe(600)
    expect(n.entries).toBe(1000)
  })

  it("keeps a Pro night's fielding rule", () => {
    const [n] = normalizeFieldNights([{ ...ROW, requirement_text: "  Only Moments with the Rookie Year badge can be fielded. " }])
    expect(n.requirement).toBe("Only Moments with the Rookie Year badge can be fielded.")
  })

  it("shows entries and NO percentage when the cleared count cannot be trusted", () => {
    for (const patch of [
      { has_win_condition: false },
      { has_win_condition: null },
      { wins: null },
      { losses: null },
      { wins: 0, losses: 0 },
      { wins: -3 },
      { wins: 1.5 },
    ]) {
      const [n] = normalizeFieldNights([{ ...ROW, ...patch }])
      expect(n.entries, JSON.stringify(patch)).toBe(1829)
      expect(n.clearedPct, JSON.stringify(patch)).toBeNull()
      expect(n.cleared, JSON.stringify(patch)).toBeNull()
      expect(n.scored, JSON.stringify(patch)).toBeNull()
    }
  })

  it("reports a night nobody cleared as 0 %, which is a result and not a missing one", () => {
    const [n] = normalizeFieldNights([{ ...ROW, wins: 0, losses: 900 }])
    expect(n.clearedPct).toBe(0)
    expect(n.cleared).toBe(0)
  })

  it("drops rows with no date or no entries, and survives junk", () => {
    expect(normalizeFieldNights(null)).toEqual([])
    expect(normalizeFieldNights("x")).toEqual([])
    expect(
      normalizeFieldNights([null, 4, { ...ROW, game_date: "12/17" }, { ...ROW, submissions: null }, { ...ROW, submissions: 0 }]),
    ).toEqual([])
  })

  it("accepts counts that arrive as strings", () => {
    const [n] = normalizeFieldNights([{ ...ROW, submissions: "1829", wins: "657", losses: "1171" }])
    expect(n.clearedPct).toBe(36)
  })
})

describe("fetchFieldRecap", () => {
  it("asks for finished nights of ONE mode, newest first, with a stable tiebreak and a cap", async () => {
    const { client, calls } = db({ data: [ROW], error: null })
    const out = await fetchFieldRecap("pro", client)
    expect(out.ok).toBe(true)
    expect(out.nights).toHaveLength(1)
    expect(calls).toContainEqual(["from", ["fast_break_atlas_contests"]])
    expect(calls).toContainEqual(["eq", ["mode", "pro"]])
    // Running totals of a night still being played must never be shown as a result.
    expect(calls).toContainEqual(["eq", ["stats_final", true]])
    expect(calls).toContainEqual(["order", ["game_date", { ascending: false }]])
    expect(calls).toContainEqual(["order", ["contest_id", { ascending: true }]])
    expect(calls).toContainEqual(["limit", [FIELD_RECAP_NIGHTS]])
  })

  it("answers ok with no nights when none is finished yet (a real, empty answer)", async () => {
    expect(await fetchFieldRecap("classic", db({ data: [], error: null }).client)).toEqual({ ok: true, nights: [] })
  })

  it("answers NOT ok when the read errors, so the panel cannot say 'no nights'", async () => {
    expect(await fetchFieldRecap("classic", db({ data: null, error: { message: "boom" } }).client)).toEqual({
      ok: false,
      nights: [],
    })
  })

  it("answers NOT ok when the read never comes back", async () => {
    vi.useFakeTimers()
    try {
      const p = fetchFieldRecap("classic", db(null, { hang: true }).client)
      await vi.advanceTimersByTimeAsync(3_100)
      expect(await p).toEqual({ ok: false, nights: [] })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("topUsage", () => {
  it("takes the three most-fielded ids, most-fielded first, with whole percents", () => {
    expect(topUsage(USAGE)).toEqual([
      { playerId: "10", pct: 84 },
      { playerId: "20", pct: 79 },
      { playerId: "40", pct: 66 },
    ])
  })

  it("breaks a tie by id so the order never flips between renders", () => {
    const tie = [
      { playerId: "9", lineupPct: 50 },
      { playerId: "7", lineupPct: 50 },
      { playerId: "8", lineupPct: 50 },
    ]
    expect(topUsage(tie)!.map((t) => t.playerId)).toEqual(["7", "8", "9"])
    expect(topUsage([...tie].reverse())!.map((t) => t.playerId)).toEqual(["7", "8", "9"])
  })

  it("answers null rather than a short list, and skips rows it cannot read", () => {
    expect(topUsage(null)).toBeNull()
    expect(topUsage({})).toBeNull()
    expect(topUsage(USAGE.slice(0, 2))).toBeNull()
    expect(
      topUsage([...USAGE.slice(0, 2), { playerId: "abc", lineupPct: 99 }, { playerId: "50", lineupPct: "many" }, { playerId: "60", lineupPct: 140 }, null]),
    ).toBeNull()
    expect(topUsage([...USAGE, { playerId: "70", lineupPct: "90.4" }])![0]).toEqual({ playerId: "70", pct: 90 })
  })
})

describe("normalizeFieldNights — the players the field used", () => {
  const row = { ...ROW, player_usage: USAGE }

  it("names the three most-fielded players when every one of them has a name", () => {
    expect(normalizeFieldNights([row], NAMES)[0].topUsed).toEqual([
      { name: "Ten Player", pct: 84 },
      { name: "Twenty Player", pct: 79 },
      { name: "Forty Player", pct: 66 },
    ])
  })

  it("names NOBODY when one of the three has no name: two out of three would read as the top two", () => {
    const partial = new Map(NAMES)
    partial.delete("20")
    expect(normalizeFieldNights([row], partial)[0].topUsed).toBeNull()
  })

  it("has no players without a names map or without readable usage, and keeps the rest of the night", () => {
    expect(normalizeFieldNights([row])[0].topUsed).toBeNull()
    expect(normalizeFieldNights([row], null)[0].topUsed).toBeNull()
    const [n] = normalizeFieldNights([{ ...ROW, player_usage: "x" }], NAMES)
    expect(n.topUsed).toBeNull()
    expect(n.clearedPct).toBe(36)
  })
})

describe("fetchFieldRecap — the names read", () => {
  const night = { ...ROW, player_usage: USAGE }
  const nameRows = [
    { player_id: "10", player_name: "Ten Player" },
    { player_id: "20", player_name: " Twenty Player " },
    { player_id: "40", player_name: "Forty Player" },
  ]

  it("asks the id-keyed directory for exactly the ids the nights would show", async () => {
    const { client, calls } = db({ data: [night], error: null }, { names: { data: nameRows, error: null } })
    const out = await fetchFieldRecap("classic", client)
    expect(calls).toContainEqual(["from", ["topshot_atlas_players"]])
    expect(calls).toContainEqual(["in", ["player_id", ["10", "20", "40"]]])
    expect(out.nights[0].topUsed).toEqual([
      { name: "Ten Player", pct: 84 },
      { name: "Twenty Player", pct: 79 },
      { name: "Forty Player", pct: 66 },
    ])
  })

  it("does not ask for names when no night has usage to name", async () => {
    const { client, calls } = db({ data: [ROW], error: null })
    await fetchFieldRecap("classic", client)
    expect(calls).not.toContainEqual(["from", ["topshot_atlas_players"]])
  })

  it("keeps the recap OK, without players, when the names read errors, hangs or names a blank", async () => {
    for (const opts of [
      { names: { data: null, error: { message: "boom" } } },
      { names: { data: "junk", error: null } },
      { names: { data: [...nameRows.slice(0, 2), { player_id: "40", player_name: "  " }], error: null } },
    ]) {
      const out = await fetchFieldRecap("classic", db({ data: [night], error: null }, opts).client)
      expect(out.ok, JSON.stringify(opts)).toBe(true)
      expect(out.nights[0].clearedPct).toBe(36)
      expect(out.nights[0].topUsed, JSON.stringify(opts)).toBeNull()
    }
    vi.useFakeTimers()
    try {
      const p = fetchFieldRecap("classic", db({ data: [night], error: null }, { namesHang: true }).client)
      await vi.advanceTimersByTimeAsync(2_100)
      const out = await p
      expect(out.ok).toBe(true)
      expect(out.nights[0].topUsed).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
