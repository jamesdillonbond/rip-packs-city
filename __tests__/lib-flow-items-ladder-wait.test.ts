// 2026-12-27 — how long a live read of the three MFL price ladders may take, and for whom.
//
// A visitor's read is bounded at 8 s (lib/api/bounded-read.ts). The insights refresh job stores the
// ladders once an hour and has nobody waiting on it; under that same 8 s its read failed on 15 of 31
// attempts in 19 hours (the age ladder took 5.5 s on a quiet database, a third of its blocks from disk).
// So the job passes a longer wait. These cases run the REAL bounded read under fake timers: a ladder
// that answers at 12 s is a failed read for a visitor and a complete one for the job.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const LADDERS = ["get_mfl_comp_ladder", "get_mfl_comp_ladder_fresh", "get_mfl_fresh_age_ladder"] as const
const state = vi.hoisted(() => ({ delayMs: {} as Record<string, number>, rows: {} as Record<string, unknown[]>, calls: [] as string[] }))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: (fn: string) => {
      state.calls.push(fn)
      const wait = state.delayMs[fn] ?? 0
      return new Promise((resolve) => setTimeout(() => resolve({ data: state.rows[fn] ?? [], error: null }), wait))
    },
  },
}))
// No stored copy: every page read below falls through to the database.
vi.mock("@/lib/flow-items/player-comps-store", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/player-comps-store")>()),
  readStoredPlayerComps: async () => null,
}))

const JOB_WAIT = 20_000
const RATING_ROW = { overall: 70, position_group: "MID", sales: 9, median_usd: 4, p25_usd: 3, p75_usd: 5, last_sale_at: "2026-12-26T00:00:00Z", mean_usd: 4, p10_usd: 2, p90_usd: 6 }
const AGE_ROW = { ...RATING_ROW, position_group: undefined, age_band: 2 }
const ladderCalls = () => state.calls.filter((c) => (LADDERS as readonly string[]).includes(c)).length
let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>
const logged = () => [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0]))

beforeEach(async () => {
  vi.useFakeTimers()
  state.delayMs = {}
  state.rows = {}
  state.calls = []
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  error = vi.spyOn(console, "error").mockImplementation(() => {})
  const { __resetPlayerCompsCache } = await import("@/lib/flow-items/read")
  __resetPlayerCompsCache()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Run `p` to its end with the clock moved `ms` forward. */
async function after<T>(ms: number, p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms)
  return p
}

describe("the wait for a live read of the MFL price ladders", () => {
  for (const slow of LADDERS) {
    it(`${slow} answering at 12 s: not a complete read for a visitor, a complete one for the job`, async () => {
      const { readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
      state.delayMs = { [slow]: 12_000 }

      const visitor = await after(13_000, readPlayerCompsLiveDetailed(30))
      expect(visitor.complete).toBe(false)
      // the two rating ladders fail the read outright; the age ladder alone leaves it narrower
      expect(visitor.read.ok).toBe(slow === "get_mfl_fresh_age_ladder")
      expect(logged().some((l) => l.includes("read exceeded 8000ms"))).toBe(true)

      const job = await after(13_000, readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT }))
      expect(job.complete).toBe(true)
      expect(job.read.ok).toBe(true)
      expect(logged().some((l) => l.includes(`read exceeded ${JOB_WAIT}ms`))).toBe(false)
    })
  }

  it("the job's wait still ends: a ladder slower than it is a failed read that says how long was waited", async () => {
    const { readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
    state.delayMs = { get_mfl_fresh_age_ladder: 25_000 }
    const job = await after(JOB_WAIT + 100, readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT }))
    expect(job.complete).toBe(false)
    expect(logged().filter((l) => l.includes(`[flow-items/fresh-age-ladder] read exceeded ${JOB_WAIT}ms`))).toHaveLength(1)
  })

  it("a read that was not complete is never kept, whichever wait it used", async () => {
    const { readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
    state.delayMs = { get_mfl_fresh_age_ladder: 25_000 }
    await after(JOB_WAIT + 100, readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT }))
    expect(ladderCalls()).toBe(3)
    state.delayMs = {}
    const again = await after(10, readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT }))
    expect(ladderCalls()).toBe(6)
    expect(again.complete).toBe(true)
  })

  it("the two job boards share one read: same window, same wait, three database calls", async () => {
    const { readPlayerCompsLiveDetailed, readPlayerCompsLive } = await import("@/lib/flow-items/read")
    state.delayMs = { get_mfl_fresh_age_ladder: 12_000 }
    const a = readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT })
    const b = readPlayerCompsLive(30, Date.now, { timeoutMs: JOB_WAIT })
    await vi.advanceTimersByTimeAsync(13_000)
    expect((await a).complete).toBe(true)
    expect((await b).ok).toBe(true)
    expect(ladderCalls()).toBe(3)
  })

  it("a visitor's read does not join the job's longer one: it still ends at 8 s", async () => {
    const { readPlayerCompsLiveDetailed, readPlayerComps } = await import("@/lib/flow-items/read")
    state.delayMs = { get_mfl_comp_ladder: 15_000 }
    const job = readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT })
    let settled: { ok: boolean } | null = null
    const page = readPlayerComps(30).then((r) => (settled = r))
    await vi.advanceTimersByTimeAsync(8_100)
    // the page has its answer (a failed read) while the job is still waiting
    expect(settled).toMatchObject({ ok: false })
    expect(ladderCalls()).toBe(6)
    await vi.advanceTimersByTimeAsync(7_000)
    expect((await job).complete).toBe(true)
    await page
  })

  it("the job does not join a visitor's read already in flight: it gets its own, with its own wait", async () => {
    const { readPlayerCompsLiveDetailed } = await import("@/lib/flow-items/read")
    state.delayMs = { get_mfl_fresh_age_ladder: 12_000 }
    const visitor = readPlayerCompsLiveDetailed(30)
    const job = readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT })
    await vi.advanceTimersByTimeAsync(13_000)
    expect((await visitor).complete).toBe(false)
    expect((await job).complete).toBe(true)
    expect(ladderCalls()).toBe(6)
  })

  it("the job's complete read is kept as a database read: a page on the same instance takes it without asking again", async () => {
    const { readPlayerCompsLiveDetailed, readPlayerComps } = await import("@/lib/flow-items/read")
    state.delayMs = { get_mfl_fresh_age_ladder: 12_000 }
    await after(13_000, readPlayerCompsLiveDetailed(30, Date.now, { timeoutMs: JOB_WAIT }))
    const page = await after(1, readPlayerComps(30))
    expect(page.ok).toBe(true)
    expect(ladderCalls()).toBe(3)
  })
})

describe("the two boards the job builds", () => {
  it("the stored ladders: complete at 12 s with the job's wait, not stored without it", async () => {
    const { fetchMflPlayerCompsDefault } = await import("@/lib/flow-items/player-comps-default")
    state.rows = { get_mfl_comp_ladder: [RATING_ROW], get_mfl_comp_ladder_fresh: [{ ...RATING_ROW, fresh: true }], get_mfl_fresh_age_ladder: [AGE_ROW] }
    state.delayMs = { get_mfl_fresh_age_ladder: 12_000 }
    const without = await after(13_000, fetchMflPlayerCompsDefault())
    expect(without).toMatchObject({ ok: false, error: "not read: the fresh-pull age ladder" })

    const { __resetPlayerCompsCache } = await import("@/lib/flow-items/read")
    __resetPlayerCompsCache()
    const withWait = await after(13_000, fetchMflPlayerCompsDefault({ laddersTimeoutMs: JOB_WAIT }))
    expect(withWait).toMatchObject({ ok: true, rowCount: 3, payload: { days: 30, comps: { all: [{ overall: 70 }], freshByAge: [{ age_band: 2 }] } } })
    expect(typeof withWait.payload.fetchedAt).toBe("string")
    expect(logged().some((l) => l.includes(`read exceeded ${JOB_WAIT}ms`))).toBe(false)
  })

  it("the Player Prices board: the job's wait reaches the ladders and only the ladders", async () => {
    const { fetchMflPlayerPricesDefault } = await import("@/lib/insights/mfl-player-prices-default")
    // the daily-activity read is not a ladder: at 12 s it is past a visitor's wait whoever asks
    state.rows = { get_mfl_fresh_age_ladder: [AGE_ROW] }
    state.delayMs = { get_mfl_comp_ladder_fresh: 12_000, get_mfl_daily_activity: 12_000 }
    const res = await after(13_000, fetchMflPlayerPricesDefault({ laddersTimeoutMs: JOB_WAIT }))
    expect(res.ok).toBe(false)
    expect(res.error).toBe("not read: sales a day")
    expect(res.payload.prices?.pulled_vs_others).not.toBeNull()
    expect(res.payload.prices?.pulled_by_age).not.toBeNull()
    expect(logged().some((l) => l.includes("[flow-items/mfl-daily-activity] read exceeded 8000ms"))).toBe(true)
    expect(logged().some((l) => l.includes("comp-ladder-fresh"))).toBe(false)
  })

  it("the Player Prices board built for a page (no wait passed) keeps the 8 s bound on its ladders", async () => {
    const { fetchMflPlayerPricesDefault } = await import("@/lib/insights/mfl-player-prices-default")
    state.delayMs = { get_mfl_comp_ladder_fresh: 12_000 }
    const res = await after(8_100, fetchMflPlayerPricesDefault())
    expect(res.ok).toBe(false)
    expect(res.payload.prices?.pulled_vs_others).toBeNull()
    expect(logged().some((l) => l.includes("[flow-items/comp-ladder-fresh] read exceeded 8000ms"))).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
  })
})
