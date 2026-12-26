import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// The Top Shot pack page read "opens observed up to the payload's stamp" (topshot_confirmed_opens_as_of) on
// EVERY render. The floor only decides whether Dapper's tier-count payload is admitted, and where the all-time
// observed count already admits it the as-of count (a subset) admits it too, so the read could not change the
// page. Measured 2026-12-26: the all-time count refuted 13 of 5,463 drops; pg_stat_statements held 131,492
// calls at a mean of 0.9 s and 6,348 buffers each, and most failed reads of it were on pages of old drops.
//
// These cases pin three things: the read is skipped only where it cannot change the verdict, skipping is
// verdict-equal to reading (judged by atlasTierCounts itself, not by a copy of its rule), and the page passes
// the count it already holds.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { fetchTopshotAtlasDistCounts, asOfReadCanChangeVerdict } from "@/lib/pack-dist/fetchers"
import { atlasTierCounts } from "@/lib/pack-dist/tier-counts"

type Payload = { data?: unknown; error?: unknown }

function makeDb(fixtures: Record<string, Payload>) {
  const calls: string[] = []
  const get = (key: string): Payload => {
    calls.push(key)
    return fixtures[key] ?? { data: null, error: null }
  }
  const thenable = (key: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "eq", "gt", "lte", "order", "limit", "in"]) b[m] = () => b
    b.maybeSingle = async () => get(key)
    b.then = (onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => Promise.resolve(get(key)).then(onF, onR)
    return b
  }
  return { db: { from: (t: string) => thenable(t), rpc: (n: string) => thenable(`rpc:${n}`) }, calls }
}

// 22,068 minted, 134 sealed: Atlas says 21,934 opened.
const ROW = {
  summary_fetched_at: "2026-10-14T09:54:00Z",
  unopened_count: 134,
  total_pack_count: 22068,
  remaining_by_tier: { rare: "43" },
  original_by_tier: { rare: "5275" },
}
const OPENED = 21934
const AS_OF = "rpc:topshot_confirmed_opens_as_of"

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe("fetchTopshotAtlasDistCounts reads the as-of count only where it can change the verdict", () => {
  it("a known all-time count that admits the payload: no as-of read, and no observed_as_of on the row", async () => {
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: ROW, error: null }, [AS_OF]: { data: 999999, error: null } })
    const res = await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, OPENED - 1)
    expect(calls).toEqual(["topshot_atlas_dists"])
    expect(res).toEqual({ data: ROW, ok: true })
    // Absent, not null and not 0: the page's `observed_as_of ?? all-time` must fall through to the all-time count.
    expect(res.data).not.toHaveProperty("observed_as_of")
  })

  it("the boundary: opened exactly equal to the all-time count is admitted, so no read", async () => {
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: ROW, error: null } })
    await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, OPENED)
    expect(calls).toEqual(["topshot_atlas_dists"])
  })

  it("an all-time count of 0 admits every payload: no read", async () => {
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: ROW, error: null } })
    await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, 0)
    expect(calls).toEqual(["topshot_atlas_dists"])
  })

  it("an all-time count that refutes the payload: the as-of count is read and returned", async () => {
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: ROW, error: null }, [AS_OF]: { data: 21900, error: null } })
    const res = await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, OPENED + 1)
    expect(calls).toEqual(["topshot_atlas_dists", AS_OF])
    expect(res).toEqual({ data: { ...ROW, observed_as_of: 21900 }, ok: true })
  })

  it("a count held as a string (PostgREST numeric) is judged as a number, both ways", async () => {
    const admit = makeDb({ topshot_atlas_dists: { data: ROW, error: null } })
    await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", admit.db, String(OPENED))
    expect(admit.calls).toEqual(["topshot_atlas_dists"])
    const refute = makeDb({ topshot_atlas_dists: { data: ROW, error: null }, [AS_OF]: { data: 1, error: null } })
    await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", refute.db, String(OPENED + 1))
    expect(refute.calls).toEqual(["topshot_atlas_dists", AS_OF])
  })

  it.each([
    ["not passed", undefined],
    ["null (no pack row)", null],
    ["an empty string", ""],
    ["not a number", "n/a"],
    ["NaN", Number.NaN],
    ["negative", -1],
  ])("an UNKNOWN all-time count keeps the read: %s", async (_label, allTime) => {
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: ROW, error: null }, [AS_OF]: { data: 5, error: null } })
    const res = await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, allTime as number | string | null | undefined)
    expect(calls).toEqual(["topshot_atlas_dists", AS_OF])
    expect(res.data).toHaveProperty("observed_as_of", 5)
  })

  it.each([
    ["no sealed count", { ...ROW, unopened_count: null }],
    ["no minted count", { ...ROW, total_pack_count: null }],
    ["an empty sealed count", { ...ROW, unopened_count: "" }],
    ["an unreadable minted count", { ...ROW, total_pack_count: "many" }],
  ])("payload numbers that cannot be read keep the read: %s", async (_label, row) => {
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: row, error: null }, [AS_OF]: { data: 5, error: null } })
    await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, 0)
    expect(calls).toEqual(["topshot_atlas_dists", AS_OF])
  })

  it("a refuted payload whose as-of read FAILS still hands back null (the page then keeps the all-time count)", async () => {
    const { db } = makeDb({ topshot_atlas_dists: { data: ROW, error: null }, [AS_OF]: { data: null, error: { message: "timeout" } } })
    const res = await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db, OPENED + 1)
    expect(res).toEqual({ data: { ...ROW, observed_as_of: null }, ok: true })
  })

  it("other collections still make no read at all, whatever count is passed", async () => {
    const { db, calls } = makeDb({})
    expect(await fetchTopshotAtlasDistCounts("nfl-all-day", "1", db, 5)).toEqual({ data: null, ok: true })
    expect(calls).toEqual([])
  })
})

describe("skipping the read never changes the verdict (judged by atlasTierCounts)", () => {
  // The page's floor is `observed_as_of ?? all-time`. With the read: the as-of count (or the all-time count when
  // the read failed). Without it: the all-time count. The as-of count is a subset of the all-time count, so
  // every (opened, allTime, asOf <= allTime) triple where the read is skipped must be admitted either way.
  const totals = [1, 2, 100, 22068]
  const admitted = (row: typeof ROW, floor: number | null) => atlasTierCounts({ ...row, remaining_by_tier: {}, original_by_tier: {} }, floor) != null

  it("every skipped case is admitted with the as-of floor too, across a grid", () => {
    let skipped = 0
    let read = 0
    for (const total of totals) {
      for (const unopened of new Set([0, 1, Math.floor(total / 2), total - 1, total].filter((n) => n >= 0 && n <= total))) {
        const opened = total - unopened
        for (const allTime of new Set([0, 1, opened - 1, opened, opened + 1, total, total + 5].filter((n) => n >= 0))) {
          const row = { ...ROW, total_pack_count: total, unopened_count: unopened }
          const needsRead = asOfReadCanChangeVerdict(row, allTime)
          // The rule is the gate's own: read exactly when the all-time count refutes.
          expect(needsRead).toBe(!admitted(row, allTime))
          if (needsRead) {
            read++
            continue
          }
          skipped++
          for (const asOf of new Set([0, 1, Math.floor(allTime / 2), allTime].filter((n) => n >= 0 && n <= allTime))) {
            expect(admitted(row, asOf)).toBe(admitted(row, allTime))
          }
        }
      }
    }
    // Not vacuous: both arms ran.
    expect(skipped).toBeGreaterThan(20)
    expect(read).toBeGreaterThan(20)
  })

  it("a refuted case can be rescued by the as-of count, which is why that read stays", () => {
    const row = { ...ROW }
    expect(admitted(row, OPENED + 50)).toBe(false)
    expect(asOfReadCanChangeVerdict(row, OPENED + 50)).toBe(true)
    expect(admitted(row, OPENED - 10)).toBe(true)
  })
})

describe("the pack page passes the count it already holds", () => {
  const src = readFileSync(join(process.cwd(), "app/(collections)/[collection]/pack/dist/[distId]/page.tsx"), "utf8")

  it("calls the fetcher once, with the pack row's all-time count as the fourth argument", () => {
    const calls = src.match(/fetchTopshotAtlasDistCounts\(([^\n]*)\)\n/g) ?? []
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/fetchTopshotAtlasDistCounts\(collection, distId, undefined, bundle\.pack_row \? bundle\.pack_row\.observed_packs_opened \?\? null : null\)/)
  })

  it("still prefers an as-of count when one was read, and falls back to the all-time count when it was not", () => {
    expect(src).toMatch(/const atlasFloor = atlasCountsRes\.data\?\.observed_as_of \?\? merged\.observed_packs_opened/)
  })

  it("fetches the count after the shell bundle, never before it", () => {
    expect(src.indexOf("await fetchPackDetailBundle(")).toBeGreaterThan(0)
    expect(src.indexOf("await fetchTopshotAtlasDistCounts(")).toBeGreaterThan(src.indexOf("await fetchPackDetailBundle("))
  })
})
