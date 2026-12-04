import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// 2026-12-04: /insights/parallel-premiums read v_topshot_parallel_premiums directly under a 25 s
// budget. The read is ~76k buffers — 0.6 s warm, 11.5 s on a cold call that morning — and the
// 4:37 AM PT deploy's build prerender overran the 25 s ("read exceeded 25000ms" in the build log;
// no runtime log has a line for a build-time render). The page then served "1 of 1 section could
// not be loaded" as the whole board while the API answered in 0.6 s. The board is now on the
// snapshot ladder. These pin the three pieces: the builder never reports a failed read as an empty
// board, the page and the warm cron read the same default, and the page only calls the board
// failed when there is neither a live read nor a last-good snapshot.

const read = vi.hoisted(() => ({
  rows: [] as unknown[],
  throws: null as Error | null,
  calls: [] as unknown[],
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/parallel-premiums-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/parallel-premiums-board")>()),
  fetchParallelPremiums: vi.fn(async (_db: unknown, opts: unknown) => {
    read.calls.push(opts)
    if (read.throws) throw read.throws
    return read.rows
  }),
}))

import { fetchParallelPremiumsDefault, PARALLEL_PREMIUMS_DEFAULT_QUERY } from "@/lib/insights/parallel-premiums-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"

const DEFAULT = { parallelName: null, minPremium: 1.5, highConfOnly: true, sort: "premium", limit: 100 }

beforeEach(() => {
  read.rows = []
  read.throws = null
  read.calls = []
})

describe("fetchParallelPremiumsDefault", () => {
  it("reads the client's default view: every parallel, 1.5× and up, both sides well-priced, largest premium first, 100 rows", async () => {
    await fetchParallelPremiumsDefault()
    expect(read.calls).toEqual([DEFAULT])
    expect(PARALLEL_PREMIUMS_DEFAULT_QUERY).toEqual(DEFAULT)
  })

  it("a good read is ok, carries its rows, and is stamped", async () => {
    read.rows = [{ edition_id: "e1" }, { edition_id: "e2" }, { edition_id: "e3" }]
    const r = await fetchParallelPremiumsDefault()
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(3)
    expect(r.payload.rows).toHaveLength(3)
    expect(r.payload.fetchedAt).toMatch(/^\d{4}-\d\d-\d\dT/)
  })

  it("a genuinely empty read is ok with zero rows — a different answer from a failed one", async () => {
    const r = await fetchParallelPremiumsDefault()
    expect(r).toMatchObject({ ok: true, rowCount: 0 })
    expect(r.payload.fetchedAt).not.toBeNull()
  })

  it("a failed read is not ok, has no row count and no stamp — so it is never cached as an empty board", async () => {
    read.throws = new Error("canceling statement due to statement timeout")
    const r = await fetchParallelPremiumsDefault()
    expect(r.ok).toBe(false)
    expect(r.rowCount).toBeNull()
    expect(r.payload.rows).toEqual([])
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.error).toContain("statement timeout")
  })
})

describe("the wiring", () => {
  const src = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8")

  it("the cron warms the board every tick", () => {
    const entry = WARM_BOARDS.find((b) => b.key === "parallel-premiums")
    expect(entry, "parallel-premiums must be in WARM_BOARDS").toBeTruthy()
    expect(entry?.warmEveryMs).toBeUndefined()
    const cron = src("app", "api", "cron", "refresh-insights-cache", "route.ts")
    expect(cron).toMatch(/"parallel-premiums":\s*\(\)\s*=>\s*fetchParallelPremiumsDefault\(\)/)
  })

  it("the page reads through the ladder with the same builder, and fails only on live-degraded", () => {
    const page = src("app", "insights", "parallel-premiums", "page.tsx")
    expect(page).toMatch(/const \{\s*payload\s*,\s*source\s*\} = await readBoardOrLive\(\s*"parallel-premiums",\s*\(\) => fetchParallelPremiumsDefault\(\),/)
    expect(page).toMatch(/const ok = source !== "live-degraded"/)
    const at = page.indexOf("<ParallelPremiumsBoardClient")
    expect(at).toBeGreaterThan(-1)
    const call = page.slice(at, at + 300)
    expect(call).toMatch(/initialFailed=\{!ok\}/)
    expect(call).toMatch(/initialFetchedAt=\{ok \? fetchedAt : null\}/)
    // The direct, unladdered read is what let a build prerender bake the failure in.
    expect(page).not.toContain("fetchBoardForPage")
  })

  it("the live rung's budget stays under service_role's 30 s statement_timeout and the 60 s prerender limit", () => {
    const page = src("app", "insights", "parallel-premiums", "page.tsx")
    const m = /const PARALLEL_PREMIUMS_READ_BUDGET_MS = ([\d_]+)/.exec(page)
    expect(m).toBeTruthy()
    const ms = Number(m![1].replace(/_/g, ""))
    expect(ms).toBeGreaterThan(8_000)
    expect(ms).toBeLessThan(30_000)
    // 3 s snapshot + live + 3 s snapshot must fit one prerender attempt.
    expect(3_000 + ms + 3_000).toBeLessThan(60_000)
    expect(page).toMatch(/fetchParallelPremiumsDefault\(\),\s*PARALLEL_PREMIUMS_READ_BUDGET_MS,/)
  })
})
