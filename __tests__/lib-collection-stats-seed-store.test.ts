import { describe, it, expect, vi, beforeEach } from "vitest"

// lib/collection-stats/seed-store.ts (2026-12-26): the Overview page's first frame from a copy stored once an
// hour. This file pins what makes a stored copy USABLE and what is withheld from it.

const calls: { table?: string; select?: string; eq?: [string, unknown]; like?: [string, string]; upsert?: unknown; opts?: unknown }[] = []
let nextRead: { data: unknown; error: unknown } | Error = { data: null, error: null }
let nextWrite: { error: unknown } | Error = { error: null }

vi.mock("@/lib/supabase", () => {
  const make = () => {
    const call: (typeof calls)[number] = {}
    calls.push(call)
    const settle = async () => {
      if (nextRead instanceof Error) throw nextRead
      return nextRead
    }
    const chain: Record<string, unknown> = {}
    Object.assign(chain, {
      select: (cols: string) => ((call.select = cols), chain),
      eq: (c: string, v: unknown) => ((call.eq = [c, v]), chain),
      like: (c: string, v: string) => ((call.like = [c, v]), chain),
      maybeSingle: () => settle(),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => settle().then(res, rej),
      upsert: async (row: unknown, opts: unknown) => {
        call.upsert = row
        call.opts = opts
        if (nextWrite instanceof Error) throw nextWrite
        return nextWrite
      },
    })
    return { call, chain }
  }
  const admin = {
    from: (table: string) => {
      const { call, chain } = make()
      call.table = table
      return chain
    },
  }
  return { supabaseAdmin: admin, supabase: admin }
})

import {
  SEED_FRESH_MS,
  SEED_KEY_PREFIX,
  SEED_REFRESH_EVERY_MS,
  SEED_REPORTABLE_AGE_MS,
  SEED_STALE_CEILING_MS,
  buildSeedPayload,
  failedFlags,
  isCompleteStats,
  parseStoredSeed,
  readSeedAges,
  readStoredSeed,
  seedForFirstFrame,
  seedKey,
  writeStoredSeed,
} from "@/lib/collection-stats/seed-store"

const NOW = Date.parse("2026-12-26T23:30:00Z")
const READ_AT = "2026-12-26T23:00:00.000Z"
const STATS = {
  slug: "disney_pinnacle",
  edition_count: 3204,
  fmv_age_minutes: 4,
  fmv_last_at: "2026-12-26T22:56:00Z",
  volume_24h: 1234.5,
  top_sales: [{ id: 1 }],
  recent_sale_failed: false,
}

beforeEach(() => {
  calls.length = 0
  nextRead = { data: null, error: null }
  nextWrite = { error: null }
})

describe("the windows are ordered the way the ladder needs", () => {
  it("refresh < fresh < reportable < last-resort ceiling", () => {
    expect(SEED_REFRESH_EVERY_MS).toBeLessThan(SEED_FRESH_MS)
    expect(SEED_FRESH_MS).toBeLessThan(SEED_REPORTABLE_AGE_MS)
    expect(SEED_REPORTABLE_AGE_MS).toBeLessThan(SEED_STALE_CEILING_MS)
    // One missed hourly refresh (the next tick is 15 minutes on) must stay inside the fresh window.
    expect(SEED_FRESH_MS).toBeGreaterThanOrEqual(SEED_REFRESH_EVERY_MS + 2 * 15 * 60 * 1000)
  })
  it("one key per collection, under a prefix no board uses", () => {
    expect(seedKey("nba_top_shot")).toBe("collection-stats:nba_top_shot")
    expect(SEED_KEY_PREFIX).toBe("collection-stats:")
  })
})

describe("a complete answer", () => {
  it("names its collection and flags no failed side read", () => {
    expect(isCompleteStats(STATS)).toBe(true)
  })
  it.each([
    ["a side read flagged failed", { ...STATS, top_sales_failed: true }],
    ["the recent-sale share withheld", { ...STATS, recent_sale_failed: true }],
    ["no collection named", { ...STATS, slug: undefined }],
    ["an empty slug", { ...STATS, slug: "" }],
    ["an array", [STATS]],
    ["null", null],
    ["the reader's wrapper for a non-object answer", { value: 5 }],
  ])("is refused: %s", (_n, v) => {
    expect(isCompleteStats(v)).toBe(false)
  })
  it("names every flag that is true, and only those", () => {
    expect(failedFlags({ a_failed: true, b_failed: false, c_failed: "true", z_failed: true, failed: true })).toEqual(["a_failed", "z_failed"])
  })
})

describe("parseStoredSeed", () => {
  const payload = buildSeedPayload("disney_pinnacle", READ_AT, STATS)
  it("round-trips what the warm job writes, with the copy's age from its READ time", () => {
    const seed = parseStoredSeed(payload, "disney_pinnacle", NOW)
    expect(seed).toEqual({ stats: STATS, readAt: READ_AT, ageMs: 30 * 60 * 1000 })
  })
  it.each([
    ["another collection's row", { ...payload, slug: "nba_top_shot" }],
    ["another version", { ...payload, v: 2 }],
    ["no version", { ...payload, v: undefined }],
    ["no read time", { ...payload, read_at: undefined }],
    ["a read time that does not parse", { ...payload, read_at: "yesterday" }],
    ["a read time an hour in the future", { ...payload, read_at: "2026-12-27T00:30:00Z" }],
    ["stats with a failed side read", { ...payload, stats: { ...STATS, coverage_failed: true } }],
    ["no stats", { ...payload, stats: null }],
    ["a bare stats object (not this module's shape)", STATS],
    ["null", null],
    ["a string", "{}"],
  ])("refuses %s", (_n, v) => {
    expect(parseStoredSeed(v, "disney_pinnacle", NOW)).toBeNull()
  })
  it("a clock a little ahead of the writer's is not a refusal, and the age never goes negative", () => {
    const seed = parseStoredSeed({ ...payload, read_at: "2026-12-26T23:32:00Z" }, "disney_pinnacle", NOW)
    expect(seed?.ageMs).toBe(0)
  })
})

describe("seedForFirstFrame withholds the one read-relative field", () => {
  const seed = { stats: STATS, readAt: READ_AT, ageMs: 30 * 60 * 1000 }
  it("fmv_age_minutes is null, never the minutes the copy was read with", () => {
    const out = seedForFirstFrame(seed)
    expect(out.fmv_age_minutes).toBeNull()
    expect("fmv_age_minutes" in out).toBe(true)
  })
  it("every other field is passed through and the copy's read time is stated", () => {
    const { fmv_age_minutes: _a, stats_seed_read_at, ...rest } = seedForFirstFrame(seed)
    const { fmv_age_minutes: _b, ...want } = STATS
    expect(rest).toEqual(want)
    expect(stats_seed_read_at).toBe(READ_AT)
  })
  it("does not change the stored object", () => {
    seedForFirstFrame(seed)
    expect(seed.stats.fmv_age_minutes).toBe(4)
  })
})

describe("readStoredSeed", () => {
  it("reads one row by its key and parses it", async () => {
    nextRead = { data: { payload: buildSeedPayload("disney_pinnacle", READ_AT, STATS) }, error: null }
    const seed = await readStoredSeed("disney_pinnacle", NOW)
    expect(seed?.readAt).toBe(READ_AT)
    expect(calls).toHaveLength(1)
    expect(calls[0].table).toBe("public_board_snapshots")
    expect(calls[0].eq).toEqual(["board_key", "collection-stats:disney_pinnacle"])
  })
  it("no row is null, and logs nothing", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect(await readStoredSeed("disney_pinnacle", NOW)).toBeNull()
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
  it("a failed read is null AND leaves one line with its cause", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      nextRead = { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
      expect(await readStoredSeed("disney_pinnacle", NOW)).toBeNull()
      expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([
        "[collection-stats/seed-store/read] read failed (57014): canceling statement due to statement timeout",
      ])
    } finally {
      spy.mockRestore()
    }
  })
  it("a client that throws is null, not a thrown render", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      nextRead = new Error("socket hang up")
      await expect(readStoredSeed("disney_pinnacle", NOW)).resolves.toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})

describe("writeStoredSeed", () => {
  it("upserts this collection's row in the module's own shape and answers null when it landed", async () => {
    expect(await writeStoredSeed("disney_pinnacle", READ_AT, STATS)).toBeNull()
    expect(calls).toHaveLength(1)
    const row = calls[0].upsert as Record<string, unknown>
    expect(row.board_key).toBe("collection-stats:disney_pinnacle")
    expect(row.payload).toEqual({ v: 1, slug: "disney_pinnacle", read_at: READ_AT, stats: STATS })
    expect(calls[0].opts).toEqual({ onConflict: "board_key" })
    // What it wrote is what the reader accepts.
    expect(parseStoredSeed(row.payload, "disney_pinnacle", NOW)?.stats).toEqual(STATS)
  })
  it("a write the database refused is a reason, never null", async () => {
    nextWrite = { error: { code: "42501", message: "permission denied for table public_board_snapshots" } }
    expect(await writeStoredSeed("disney_pinnacle", READ_AT, STATS)).toBe("write failed: 42501 permission denied for table public_board_snapshots")
  })
  it("a write that threw is a reason, never a thrown job", async () => {
    nextWrite = new Error("fetch failed")
    expect(await writeStoredSeed("disney_pinnacle", READ_AT, STATS)).toBe("write threw: fetch failed")
  })
})

describe("readSeedAges", () => {
  it("answers each stored row's age by slug, from the seed rows only", async () => {
    nextRead = {
      data: [
        { board_key: "collection-stats:nba_top_shot", refreshed_at: "2026-12-26T23:00:00Z" },
        { board_key: "collection-stats:ufc", refreshed_at: "2026-12-26T21:30:00Z" },
        { board_key: "collection-stats:broken", refreshed_at: "not a time" },
        { board_key: 7, refreshed_at: "2026-12-26T21:30:00Z" },
      ],
      error: null,
    }
    const ages = await readSeedAges(NOW)
    expect(ages && [...ages.entries()]).toEqual([
      ["nba_top_shot", 30 * 60 * 1000],
      ["ufc", 120 * 60 * 1000],
    ])
    expect(calls[0].like).toEqual(["board_key", "collection-stats:%"])
  })
  it("no rows is an EMPTY map (nothing stored yet), a failed read is NULL (cannot conclude)", async () => {
    nextRead = { data: [], error: null }
    expect((await readSeedAges(NOW))?.size).toBe(0)
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      nextRead = { data: null, error: { code: "PGRST002", message: "schema cache" } }
      expect(await readSeedAges(NOW)).toBeNull()
      nextRead = new Error("boom")
      expect(await readSeedAges(NOW)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })
})
