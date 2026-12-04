import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// 2026-12-04: /insights/autographs read v_insights_autographs directly under the 8 s board budget
// with `revalidate = 3600`. The view is 47 ms warm and 5.6 s+ cold, and an hour between reads leaves
// it cold, so a regeneration that overran cached "Couldn't load this view" as the WHOLE board for up
// to an hour (12-03 2:36 AM and 12:19 PM PT, and a deploy's prerender at ~4 AM PT 12-04) while the
// same read answered in under 100 ms a minute later. The board is now on the snapshot ladder. These
// pin the three pieces: the builder never reports a failed read as an empty board, the page and the
// warm cron read the same default, and the page only calls the board failed when there is neither a
// live read nor a last-good snapshot.

const read = vi.hoisted(() => ({
  result: { data: [] as unknown[] | null, error: null as { message?: string } | null },
  throws: null as Error | null,
  calls: [] as unknown[],
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/autographs-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/autographs-board")>()),
  fetchAutographsBoard: vi.fn(async (_db: unknown, opts: unknown) => {
    read.calls.push(opts)
    if (read.throws) throw read.throws
    return read.result
  }),
}))

import { fetchAutographsDefault, AUTOGRAPHS_DEFAULT_QUERY } from "@/lib/insights/autographs-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"

beforeEach(() => {
  read.result = { data: [], error: null }
  read.throws = null
  read.calls = []
})

describe("fetchAutographsDefault", () => {
  it("reads the client's default view: Top Shot, cheapest ask first, 200 rows", async () => {
    await fetchAutographsDefault()
    expect(read.calls).toEqual([{ collection: "nba_top_shot", sort: "listed", limit: 200 }])
    expect(AUTOGRAPHS_DEFAULT_QUERY).toEqual({ collection: "nba_top_shot", sort: "listed", limit: 200 })
  })

  it("a good read is ok, carries its rows, and is stamped", async () => {
    read.result = { data: [{ edition_id: "e1" }, { edition_id: "e2" }], error: null }
    const r = await fetchAutographsDefault()
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(2)
    expect(r.payload.rows).toHaveLength(2)
    expect(r.payload.fetchedAt).toMatch(/^\d{4}-\d\d-\d\dT/)
  })

  it("a genuinely empty read is ok with zero rows — a different answer from a failed one", async () => {
    const r = await fetchAutographsDefault()
    expect(r).toMatchObject({ ok: true, rowCount: 0 })
    expect(r.payload.fetchedAt).not.toBeNull()
  })

  it("a RETURNED error is a failed read: not ok, no row count, no stamp — so it is never cached", async () => {
    read.result = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const r = await fetchAutographsDefault()
    expect(r.ok).toBe(false)
    expect(r.rowCount).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.error).toContain("statement timeout")
  })

  it("a THROWN error is a failed read too", async () => {
    read.throws = new Error("fetch failed")
    const r = await fetchAutographsDefault()
    expect(r).toMatchObject({ ok: false, rowCount: null, error: "fetch failed" })
    expect(r.payload.fetchedAt).toBeNull()
  })
})

describe("the wiring", () => {
  const src = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8")

  it("the cron warms the board every tick (an hourly warm would meet the view cold each time)", () => {
    const entry = WARM_BOARDS.find((b) => b.key === "autographs")
    expect(entry, "autographs must be in WARM_BOARDS").toBeTruthy()
    expect(entry?.warmEveryMs).toBeUndefined()
    const cron = src("app", "api", "cron", "refresh-insights-cache", "route.ts")
    expect(cron).toMatch(/autographs:\s*\(\)\s*=>\s*fetchAutographsDefault\(\)/)
  })

  it("the page reads through the ladder with the same builder, and fails only on live-degraded", () => {
    const page = src("app", "insights", "autographs", "page.tsx")
    expect(page).toMatch(/const \{\s*payload\s*,\s*source\s*\} = await readBoardOrLive\("autographs", \(\) => fetchAutographsDefault\(\)\)/)
    expect(page).toMatch(/const ok = source !== "live-degraded"/)
    const at = page.indexOf("<AutographsBoardClient")
    expect(at).toBeGreaterThan(-1)
    const call = page.slice(at, at + 300)
    expect(call).toMatch(/initialFailed=\{!ok\}/)
    // The direct, unladdered read is what cached the failure for an hour.
    expect(page).not.toContain("fetchBoardForPage")
  })
})
