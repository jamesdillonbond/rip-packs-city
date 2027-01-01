// 2026-12-31: the insights refresh builds its boards a few at a time. It used to start all of them in the same
// second, and a visitor's read in those minutes was about four times as likely to take over 3 s.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runInLanes } from "@/lib/cron/run-in-lanes"

const seen = vi.hoisted(() => ({ started: [] as string[], open: 0, most: 0, release: [] as Array<() => void> }))

vi.mock("@/lib/supabase", () => {
  const admin: any = { rpc: async () => ({ data: null, error: null }) }
  return { supabaseAdmin: admin, supabase: admin }
})
vi.mock("@/lib/collection-stats/seed-warm", () => ({
  warmCollectionStatsSeeds: async () => ({ population: 0, ages_known: true, attempted: [], stored: [], failed: [], deferred: 0, oldest_age_min: null, stale: [], never_stored: [] }),
}))
vi.mock("@/lib/insights/board-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/board-cache")>()),
  readBoardSnapshotAges: async () => [],
  warmBoard: async (key: string) => {
    seen.started.push(key)
    seen.open++
    seen.most = Math.max(seen.most, seen.open)
    await new Promise<void>((r) => seen.release.push(r))
    seen.open--
    return { key, ok: true, rowCount: 1 }
  },
}))

import { POST } from "@/app/api/cron/refresh-insights-cache/route"
import { WARM_BOARDS } from "@/lib/insights/board-cache"

const req = { headers: { get: () => "Bearer t" } } as any
const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(seen, { started: [], open: 0, most: 0, release: [] })
  process.env.INGEST_SECRET_TOKEN = "t"
})
afterEach(() => vi.useRealTimers())

describe("the insights refresh, a few boards at a time", () => {
  it("never has more than five in flight, and still builds every board once", async () => {
    const run = POST(req)
    await flush()
    expect(seen.open).toBe(5)
    while (seen.release.length) {
      seen.release.shift()!()
      await flush()
    }
    const body = await (await run).json()
    expect(seen.most).toBe(5)
    expect([...seen.started].sort()).toEqual(WARM_BOARDS.map((b) => b.key).sort())
    expect(body.warmed).toBe(WARM_BOARDS.length)
  })

  it("starts the boards that carry a long wait with the run", async () => {
    const run = POST(req)
    await flush()
    expect(seen.started.slice(0, 3).sort()).toEqual(["drops", "mfl-player-comps", "mfl-player-prices"])
    while (seen.release.length) {
      seen.release.shift()!()
      await flush()
    }
    await run
  })

  it("starts every board still waiting once the run is 40 s old", async () => {
    const run = POST(req)
    await vi.advanceTimersByTimeAsync(39_999)
    expect(seen.started).toHaveLength(5)
    await vi.advanceTimersByTimeAsync(1)
    expect(seen.started).toHaveLength(WARM_BOARDS.length)
    for (const r of seen.release) r()
    await flush()
    expect((await (await run).json()).warmed).toBe(WARM_BOARDS.length)
  })
})

describe("runInLanes", () => {
  it("returns results in the order given, whatever finishes first", async () => {
    const at = (ms: number, v: string) => () => new Promise<string>((r) => setTimeout(() => r(v), ms))
    const p = runInLanes([at(30, "a"), at(5, "b"), at(1, "c")], { lanes: 2, openAfterMs: 1000 })
    await vi.advanceTimersByTimeAsync(50)
    expect(await p).toEqual(["a", "b", "c"])
  })

  it("answers an empty list, and leaves no timer behind", async () => {
    expect(await runInLanes([], { lanes: 5, openAfterMs: 1000 })).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it("rejects when a piece throws", async () => {
    await expect(runInLanes([async () => { throw new Error("x") }], { lanes: 1, openAfterMs: 1000 })).rejects.toThrow("x")
  })
})
