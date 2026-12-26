import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-25: /insights/trade-in read v_insights_trade_in directly under the 8 s board budget with
// `revalidate = 3600`. The view is ~34k buffers a read (473 ms on average, 20.8 s at worst), and the
// 4:09 PM PT production build met it cold: the prerender overran and the page served "Couldn't load
// this view" as the WHOLE board at HTTP 200 until it regenerated (post-deploy board-census, red).
// The board now reads live first and falls back to its last complete answer. These pin the three
// pieces: the builder never reports a failed read as an empty board, the page and the warm cron read
// the same default, and the page calls the board failed only with neither a live read nor a snapshot.

const read = vi.hoisted(() => ({
  result: { data: [] as unknown[] | null, error: null as { message?: string } | null },
  throws: null as Error | null,
  calls: [] as unknown[],
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/trade-in-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/trade-in-board")>()),
  fetchTradeInBoard: vi.fn(async (_db: unknown, opts: unknown) => {
    read.calls.push(opts)
    if (read.throws) throw read.throws
    return read.result
  }),
}))

import { fetchTradeInDefault, TRADE_IN_DEFAULT_QUERY } from "@/lib/insights/trade-in-default"
import { WARM_BOARDS, freshMsFor } from "@/lib/insights/board-cache"

beforeEach(() => {
  read.result = { data: [], error: null }
  read.throws = null
  read.calls = []
})

describe("fetchTradeInDefault", () => {
  it("reads the client's default view: cheapest pack first, 100 rows, every player", async () => {
    await fetchTradeInDefault()
    expect(read.calls).toEqual([{ sort: "cost", limit: 100 }])
    expect(TRADE_IN_DEFAULT_QUERY).toEqual({ sort: "cost", limit: 100 })
  })

  it("a good read is ok, carries its rows, and is stamped with when it was asked", async () => {
    read.result = { data: [{ edition_id: "e1" }, { edition_id: "e2" }], error: null }
    const before = Date.now()
    const r = await fetchTradeInDefault()
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(2)
    expect(r.payload.rows).toEqual([{ edition_id: "e1" }, { edition_id: "e2" }])
    const at = Date.parse(r.payload.fetchedAt ?? "")
    expect(at).toBeGreaterThanOrEqual(before - 1)
    expect(at).toBeLessThanOrEqual(Date.now())
  })

  it("a genuinely empty read is ok with zero rows: a different answer from a failed one", async () => {
    const r = await fetchTradeInDefault()
    expect(r).toMatchObject({ ok: true, rowCount: 0 })
    expect(r.payload.fetchedAt).not.toBeNull()
  })

  it("a RETURNED error is a failed read: not ok, no row count, no read time, so it is never stored", async () => {
    read.result = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const r = await fetchTradeInDefault()
    expect(r.ok).toBe(false)
    expect(r.rowCount).toBeNull()
    expect(r.payload.rows).toEqual([])
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.error).toContain("statement timeout")
  })

  it("a read that returns neither rows nor an error is a failed read, not an empty board", async () => {
    read.result = { data: null, error: null }
    const r = await fetchTradeInDefault()
    expect(r).toMatchObject({ ok: false, rowCount: null })
    expect(r.payload.fetchedAt).toBeNull()
  })

  it("a THROWN error is a failed read too", async () => {
    read.throws = new Error("fetch failed")
    const r = await fetchTradeInDefault()
    expect(r).toMatchObject({ ok: false, rowCount: null, error: "fetch failed" })
    expect(r.payload.fetchedAt).toBeNull()
  })
})

describe("the wiring", () => {
  const src = (...p: string[]) => stripComments(readFileSync(join(process.cwd(), ...p), "utf8"))

  it("the cron warms the board hourly, with the page's own builder", () => {
    const entry = WARM_BOARDS.find((b) => b.key === "trade-in")
    expect(entry, "trade-in must be in WARM_BOARDS").toBeTruthy()
    expect(entry?.warmEveryMs).toBe(60 * 60 * 1000)
    // The reader's freshness window covers the interval, as for every hourly board.
    expect(freshMsFor("trade-in")).toBeGreaterThan(60 * 60 * 1000)
    const cron = src("app", "api", "cron", "refresh-insights-cache", "route.ts")
    expect(cron).toMatch(/"trade-in":\s*\(\)\s*=>\s*fetchTradeInDefault\(\)/)
  })

  it("the page reads live first through the ladder, and fails only on live-degraded", () => {
    const page = src("app", "insights", "trade-in", "page.tsx")
    const call = /readBoardOrLive\(([\s\S]*?)\)\s*\n\s*const ok/.exec(page)?.[1].replace(/\s+/g, "") ?? ""
    expect(call).toBe('"trade-in",()=>fetchTradeInDefault(),BOARD_LIVE_TIMEOUT_MS,{liveFirst:true},')
    expect(page).toMatch(/const ok = source !== "live-degraded"/)
    // No rows and no read time out of a failed board.
    expect(page).toMatch(/const rows = ok \? /)
    expect(page).toMatch(/const fetchedAt = ok \? /)
    const at = page.indexOf("<TradeInBoardClient")
    expect(at).toBeGreaterThan(-1)
    const el = page.slice(at, at + 300)
    expect(el).toMatch(/initialRows=\{rows\}/)
    expect(el).toMatch(/initialFailed=\{!ok\}/)
    expect(page).toMatch(/boardStatus\("Trade-In Finder", ok\)/)
    // The direct, unladdered read is what baked the failure into the build.
    expect(page).not.toContain("fetchBoardForPage")
    expect(page).not.toContain("fetchTradeInBoard(")
  })
})
