// 2026-12-14 — /insights/allday-scarcity and /insights/set-squeeze (Top Shot) moved onto the board-cache ladder
// after board-census named them on production deploys (Scarcity 12-12 and 12-14, Set squeeze 12-14; inbox
// 2026-12-15T0136Z). Pinned: each builder reads its page's default view, caches only a read that returned and
// keeps a failed read as rows:null (never an empty board); each page reads the ladder under its OWN key, the cron
// warms that key, and every ladder source renders honestly — a served board under its OWN read time (never the
// render clock), a failed read as unknown with no stamp, never as "nothing qualifies".

import { describe, it, expect, vi, beforeEach } from "vitest"
import type { ReactElement } from "react"

const scarcity = vi.hoisted(() => ({ calls: [] as any[], result: { data: [] as unknown[] | null, error: null as null | { message: string } }, throws: null as unknown }))
vi.mock("@/lib/insights/allday-scarcity-board", () => ({
  fetchAllDayScarcityBoard: async (opts: unknown) => {
    scarcity.calls.push(opts)
    if (scarcity.throws) throw scarcity.throws
    return scarcity.result
  },
}))
const setBoard = vi.hoisted(() => ({ calls: [] as any[], result: { data: [] as unknown[] | null, error: null as null | { message: string } } }))
vi.mock("@/lib/insights/set-squeeze-board", () => ({
  fetchSetSqueezeBoard: async (opts: unknown) => {
    setBoard.calls.push(opts)
    return setBoard.result
  },
}))
vi.mock("@/components/insights/AllDaySupplyPanel", () => ({ default: async () => null }))
vi.mock("@/app/insights/allday-scarcity/AllDayScarcityBoardClient", () => ({ default: () => null }))
vi.mock("@/app/insights/set-squeeze/SetSqueezeBoardClient", () => ({ default: () => null }))

// The ladder itself (fresh → live → last-good → degraded) is pinned in the board-cache tests. Here it runs the
// builder for real and hands back either its payload, a planted snapshot, or a planted degraded payload.
const ladder = vi.hoisted(() => ({ keys: [] as string[], snapshot: null as null | Record<string, unknown>, degraded: null as null | Record<string, unknown> }))
vi.mock("@/lib/insights/board-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/board-cache")>()),
  readBoardOrLive: async (key: string, live: () => Promise<any>) => {
    ladder.keys.push(key)
    const res = await live()
    if (res.ok) return { payload: res.payload, source: "live" }
    if (ladder.snapshot) return { payload: ladder.snapshot, source: "stale-cache" }
    return { payload: ladder.degraded ?? res.payload, source: "live-degraded" }
  },
}))

import { fetchAllDayScarcityDefault } from "@/lib/insights/allday-scarcity-default"
import { fetchSetSqueezeDefault } from "@/lib/insights/set-squeeze-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import AllDayScarcityPage from "@/app/insights/allday-scarcity/page"
import SetSqueezePage from "@/app/insights/set-squeeze/page"

const scarcityRows = [{ external_id: "4582", player_name: "Zebulon Testplayer", scarcity_vs_family_pct: 40 }]
const setRows = [{ set_id: "s1", set_name: "Metallic Gold LE", avg_squeeze_pct: 70 }]

beforeEach(() => {
  scarcity.calls = []; scarcity.result = { data: [], error: null }; scarcity.throws = null
  setBoard.calls = []; setBoard.result = { data: [], error: null }
  ladder.keys = []; ladder.snapshot = null; ladder.degraded = null
})

describe("the builders", () => {
  it("scarcity reads the page's default view (100 rows, the shared query's own cohort defaults) and stamps when it asked", async () => {
    scarcity.result = { data: scarcityRows, error: null }
    const r = await fetchAllDayScarcityDefault()
    expect(scarcity.calls).toEqual([{ limit: 100 }])
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.rows).toEqual(scarcityRows)
    expect(typeof r.payload.fetchedAt).toBe("string")
  })
  it("set squeeze reads TOP SHOT's board (never All Day's), 100 sets", async () => {
    setBoard.result = { data: setRows, error: null }
    const r = await fetchSetSqueezeDefault()
    expect(setBoard.calls).toEqual([{ collection: "nba-top-shot", limit: 100 }])
    expect(r.ok).toBe(true)
    expect(r.payload.rows).toEqual(setRows)
  })
  it("a read that returned nothing is ok and cached as genuinely empty", async () => {
    expect((await fetchAllDayScarcityDefault()).payload.rows).toEqual([])
    expect((await fetchSetSqueezeDefault()).ok).toBe(true)
  })
  it("an errored read is not ok, keeps rows null (never an empty board) and carries no stamp", async () => {
    scarcity.result = { data: null, error: { message: "canceling statement due to statement timeout" } }
    setBoard.result = { data: null, error: { message: "57014" } }
    for (const r of [await fetchAllDayScarcityDefault(), await fetchSetSqueezeDefault()]) {
      expect(r.ok).toBe(false)
      expect(r.payload.rows).toBeNull()
      expect(r.payload.fetchedAt).toBeNull()
      expect(r.rowCount).toBeNull()
    }
  })
  it("a thrown read is the same, with its reason for the cron's telemetry", async () => {
    scarcity.throws = new Error("read exceeded 8000ms")
    const r = await fetchAllDayScarcityDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
    expect(r.error).toContain("8000ms")
  })
})

const pages = [
  { key: "allday-scarcity", page: AllDayScarcityPage as () => Promise<unknown>, rows: scarcityRows, plant: (v: any) => { scarcity.result = v } },
  { key: "set-squeeze", page: SetSqueezePage as () => Promise<unknown>, rows: setRows, plant: (v: any) => { setBoard.result = v } },
]

describe.each(pages)("/insights/$key", ({ key, page, rows, plant }) => {
  it("reads the ladder under its OWN key, and the cron warms that key", async () => {
    plant({ data: rows, error: null })
    await page()
    expect(ladder.keys).toEqual([key])
    expect(WARM_BOARDS.map((w) => w.key)).toContain(key)
  })
  it("a live read is served with no notice, stamped with the time the rows were READ", async () => {
    plant({ data: rows, error: null })
    const el = (await page()) as ReactElement<any>
    expect(el.props.initialRows).toEqual(rows)
    expect(el.props.initialDegraded).toBeNull()
    expect(typeof el.props.initialFetchedAt).toBe("string")
  })
  it("a failed read WITH a last-good snapshot serves that board under ITS read time, not the failure", async () => {
    plant({ data: null, error: { message: "57014" } })
    ladder.snapshot = { rows, fetchedAt: "2026-12-14T12:45:00.000Z" }
    const el = (await page()) as ReactElement<any>
    expect(el.props.initialRows).toEqual(rows)
    expect(el.props.initialFetchedAt).toBe("2026-12-14T12:45:00.000Z")
    expect(el.props.initialDegraded).toBeNull()
  })
  it("a failed read with no snapshot is unknown — degraded, no stamp, never an empty board", async () => {
    plant({ data: null, error: { message: "57014" } })
    const el = (await page()) as ReactElement<any>
    expect(el.props.initialRows).toEqual([])
    expect(el.props.initialFetchedAt).toBeNull()
    expect(el.props.initialDegraded).not.toBeNull()
  })
  it("a timed-out live read with nothing cached hands back {} — the same unknown", async () => {
    plant({ data: null, error: { message: "57014" } })
    ladder.degraded = {}
    const el = (await page()) as ReactElement<any>
    expect(el.props.initialFetchedAt).toBeNull()
    expect(el.props.initialDegraded).not.toBeNull()
  })
})
