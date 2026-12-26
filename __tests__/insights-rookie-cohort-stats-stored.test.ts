import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

// /api/public/insights/rookies takes a class's header figures (cohort stats) from the stored board copy
// since 2026-12-25 (lib/insights/rookie-cohort-stats.ts). Before that it read the header view beside the list
// view on every request. The header view is an aggregate over the list view, so the list was built twice at
// once, and the header read passed the 8 s bound 11 times in 7 days, failing the whole answer.
//
// What must stay true, at the ROUTE (the surface a visitor reaches):
//   - with usable stored figures the header VIEW is not read; the list is still read every time;
//   - stored figures older than STORED_STATS_MAX_AGE_MS are not used: the view is read, as before;
//   - anything wrong with the stored copy (read failed, no row, not an object, a time that cannot be read,
//     the other class missing) means the view is read. It is never a failure by itself, and never a header
//     made of nothing;
//   - with no usable stored figures a failed view read is a failed answer, with its code (a timeout is a
//     retryable 503) and with no figures in it;
//   - "Updated ..." (meta.fetched_at) is never newer than the header figures beside it;
//   - one class is never answered with another's figures, and the NFL class (never stored) never reads the
//     stored copy at all.

const h = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  stored: { data: null as unknown, error: null as unknown, throws: false, hangs: false },
  reads: [] as string[],
  storedSelect: [] as string[],
  storedKey: [] as unknown[],
}))

vi.mock("@/lib/supabase", () => {
  const view = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      select: () => b,
      order: () => b,
      limit: () => b,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      then: (resolve: any) => {
        h.reads.push(table)
        return resolve(h.tables[table] ?? { data: [], error: null })
      },
    }
    return b
  }
  const storedCopy = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      select: (cols: string) => {
        h.storedSelect.push(cols)
        return b
      },
      eq: (col: string, val: unknown) => {
        h.storedKey.push([col, val])
        return b
      },
      maybeSingle: () => {
        h.reads.push("public_board_snapshots")
        if (h.stored.throws) throw new Error("socket hang up")
        if (h.stored.hangs) return new Promise(() => {})
        return Promise.resolve({ data: h.stored.data, error: h.stored.error })
      },
    }
    return b
  }
  const admin = { from: (t: string) => (t === "public_board_snapshots" ? storedCopy() : view(t)) }
  return { supabaseAdmin: admin, supabase: admin }
})

import { GET } from "@/app/api/public/insights/rookies/route"
import { STORED_STATS_MAX_AGE_MS, STORED_STATS_TIMEOUT_MS, STORED_STATS_VIEWS, readStoredRookieCohortStats } from "@/lib/insights/rookie-cohort-stats"

const STATS_25 = "topshot_2025_rookie_cohort_stats"
const INDEX_25 = "topshot_2025_rookie_index"
const STATS_26 = "topshot_2026_rookie_cohort_stats"
const INDEX_26 = "topshot_2026_rookie_index"
const STATS_NFL = "allday_2025_rookie_cohort_stats"
const INDEX_NFL = "allday_2025_rookie_index"
const T0 = Date.parse("2026-12-26T06:30:00.000Z")
const MIN = 60_000
const base = "https://t/api/public/insights/rookies"
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any
const readsOf = (t: string) => h.reads.filter((r) => r === t).length

const STORED_25 = { rookie_count: 61, total_gmv_30d: 37845 }
const STORED_26 = { rookie_count: 49, total_gmv_30d: 900 }
const LIVE_25 = { rookie_count: 62, total_gmv_30d: 40000 }
const LIVE_26 = { rookie_count: 50, total_gmv_30d: 950 }

/** The stored copy as PostgREST hands it back for the route's select, read `minutesAgo` minutes ago. */
function storedRow(minutesAgo: number, over: Record<string, unknown> = {}) {
  const at = T0 - minutesAgo * MIN
  return {
    stats_2025: STORED_25,
    stats_2026: STORED_26,
    fetched_at: new Date(at).toISOString(),
    refreshed_at: new Date(at + 400).toISOString(),
    ...over,
  }
}

beforeEach(() => {
  h.reads = []
  h.storedSelect = []
  h.storedKey = []
  for (const k of Object.keys(h.tables)) delete h.tables[k]
  h.tables[STATS_25] = { data: [LIVE_25], error: null }
  h.tables[INDEX_25] = { data: [{ player_name: "Dylan Harper", gmv_30d: 21360 }], error: null }
  h.tables[STATS_26] = { data: [LIVE_26], error: null }
  h.tables[INDEX_26] = { data: [{ player_name: "A 2026 rookie", gmv_30d: 12 }], error: null }
  h.tables[STATS_NFL] = { data: [{ rookie_count: 109 }], error: null }
  h.tables[INDEX_NFL] = { data: [{ player_name: "Ashton Jeanty", gmv_30d: 5 }], error: null }
  h.stored = { data: storedRow(10), error: null, throws: false, hangs: false }
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(T0)
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("the rookies route takes its header figures from the stored board copy", () => {
  it("with stored figures ten minutes old the header view is not read, and the list still is", async () => {
    const res = await GET(req(`${base}?sort=lock`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.cohort_stats).toEqual(STORED_25)
    expect(body.meta.cohort_stats_from).toBe("stored")
    expect(body.rows).toHaveLength(1)
    expect(readsOf(STATS_25)).toBe(0)
    expect(readsOf(INDEX_25)).toBe(1)
    expect(readsOf("public_board_snapshots")).toBe(1)
  })

  it("asks the stored copy for the rookies board and for the figures only, never the whole payload", async () => {
    await GET(req(base))
    expect(h.storedKey).toEqual([["board_key", "rookies"]])
    expect(h.storedSelect).toHaveLength(1)
    const cols = h.storedSelect[0]
    expect(cols).toContain("stats_2025:payload->cohort_stats")
    expect(cols).toContain("stats_2026:payload->class_2026->cohort_stats")
    expect(cols).toContain("fetched_at:payload->meta->>fetched_at")
    expect(cols).toContain("refreshed_at")
    expect(cols.split(",").map((c) => c.trim())).not.toContain("payload")
  })

  it("'Updated' is the time the stored figures were read, not the time of the request", async () => {
    const body = await (await GET(req(base))).json()
    expect(body.meta.fetched_at).toBe(new Date(T0 - 10 * MIN).toISOString())
  })

  it("the older of the copy's two times is the figures' time", async () => {
    // Written 400 ms after the views were read (the usual order): the read time wins.
    expect((await readStoredRookieCohortStats(STATS_25, T0))?.readAt).toBe(T0 - 10 * MIN)
    // A copy whose inner time is LATER than its write time: the write time wins.
    h.stored.data = storedRow(10, { refreshed_at: new Date(T0 - 12 * MIN).toISOString() })
    expect((await readStoredRookieCohortStats(STATS_25, T0))?.readAt).toBe(T0 - 12 * MIN)
  })

  it("class=2026 gets the 2026 figures from the stored copy, never the 2025 ones", async () => {
    const body = await (await GET(req(`${base}?class=2026`))).json()
    expect(body.cohort_stats).toEqual(STORED_26)
    expect(body.rows[0].player_name).toBe("A 2026 rookie")
    expect(readsOf(STATS_26)).toBe(0)
    expect(readsOf(STATS_25)).toBe(0)
  })

  it("a stored copy without the 2026 figures: 2026 reads its own view, and is not answered with 2025's", async () => {
    h.stored.data = storedRow(10, { stats_2026: null })
    const body = await (await GET(req(`${base}?class=2026`))).json()
    expect(body.cohort_stats).toEqual(LIVE_26)
    expect(readsOf(STATS_26)).toBe(1)
    expect(readsOf(STATS_25)).toBe(0)
    expect(body.meta.fetched_at).toBe(new Date(T0).toISOString())
  })

  it("the NFL class is never stored: it reads its view and does not read the stored copy", async () => {
    const res = await GET(req(`${base}?class=nfl-2025`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.cohort_stats).toEqual({ rookie_count: 109 })
    expect(body.meta.cohort_stats_from).toBe("view")
    expect(readsOf("public_board_snapshots")).toBe(0)
    expect(readsOf(STATS_NFL)).toBe(1)
    expect(STORED_STATS_VIEWS).toEqual([STATS_25, STATS_26])
  })

  it("exactly thirty minutes old the stored figures are still used; a millisecond older they are not", async () => {
    h.stored.data = storedRow(STORED_STATS_MAX_AGE_MS / MIN)
    const at = await (await GET(req(base))).json()
    expect(at.cohort_stats).toEqual(STORED_25)
    expect(readsOf(STATS_25)).toBe(0)

    vi.setSystemTime(T0 + 1)
    const past = await (await GET(req(base))).json()
    expect(past.cohort_stats).toEqual(LIVE_25)
    expect(readsOf(STATS_25)).toBe(1)
    expect(past.meta.fetched_at).toBe(new Date(T0 + 1).toISOString())
    expect(STORED_STATS_MAX_AGE_MS).toBe(30 * MIN)
  })

  it.each([
    ["the stored read answering an error", () => (h.stored.error = { message: "canceling statement due to statement timeout", code: "57014" })],
    ["the stored read throwing", () => (h.stored.throws = true)],
    ["no stored row", () => (h.stored.data = null)],
    ["stored figures that are not an object", () => (h.stored.data = storedRow(10, { stats_2025: "61" }))],
    ["stored figures that are a list", () => (h.stored.data = storedRow(10, { stats_2025: [STORED_25] }))],
    ["a read time that cannot be read", () => (h.stored.data = storedRow(10, { fetched_at: "not a time" }))],
    ["no read time", () => (h.stored.data = storedRow(10, { fetched_at: null }))],
    ["a write time that cannot be read", () => (h.stored.data = storedRow(10, { refreshed_at: "not a time" }))],
    ["an answer that is not a row", () => (h.stored.data = [storedRow(10)])],
  ])("%s is not a failure: the view is read and its figures are the answer", async (_name, arrange) => {
    arrange()
    const res = await GET(req(base))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.cohort_stats).toEqual(LIVE_25)
    expect(body.meta.cohort_stats_from).toBe("view")
    expect(readsOf(STATS_25)).toBe(1)
    expect(body.meta.fetched_at).toBe(new Date(T0).toISOString())
  })

  it("a stored read that never answers is given up on, and the view is read", async () => {
    vi.useRealTimers()
    const timers = vi.spyOn(globalThis, "setTimeout")
    h.stored.hangs = true
    // The bound itself is real time; shorten nothing, just prove the wait is the one this file names.
    const p = GET(req(base))
    await vi.waitFor(() => expect(timers.mock.calls.some((c) => c[1] === STORED_STATS_TIMEOUT_MS)).toBe(true))
    const res = await p
    expect(res.status).toBe(200)
    expect((await res.json()).cohort_stats).toEqual(LIVE_25)
    expect(STORED_STATS_TIMEOUT_MS).toBe(3_000)
  }, 10_000)

  it("no usable stored figures and the view times out: a retryable 503 with no figures in it", async () => {
    h.stored.data = null
    h.tables[STATS_25] = { data: null, error: { message: "read exceeded 8000ms", code: "RPC_READ_TIMEOUT" } }
    const res = await GET(req(base))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.retryable).toBe(true)
    expect(body.cohort_stats).toBeUndefined()
    expect(body.rows).toBeUndefined()
  })

  it("stored figures past thirty minutes are never put in a failure's place", async () => {
    h.stored.data = storedRow(45)
    h.tables[STATS_25] = { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }
    const res = await GET(req(base))
    expect(res.status).toBe(503)
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain("37845")
    expect(text).not.toContain("statement timeout")
  })

  it("a failed list read is still a failure when the header came from the stored copy", async () => {
    h.tables[INDEX_25] = { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } }
    const res = await GET(req(base))
    expect(res.status).toBe(503)
    expect((await res.json()).cohort_stats).toBeUndefined()
  })

  it("stored figures stamped in the future never put 'Updated' ahead of the clock", async () => {
    h.stored.data = storedRow(-5)
    const body = await (await GET(req(base))).json()
    expect(body.cohort_stats).toEqual(STORED_25)
    expect(body.meta.fetched_at).toBe(new Date(T0).toISOString())
  })

  it("the reader refuses a view it does not store, and a name from the prototype, without reading anything", async () => {
    for (const v of ["sales", "__proto__", "constructor", "toString", STATS_NFL]) {
      expect(await readStoredRookieCohortStats(v, T0)).toBeNull()
    }
    expect(h.reads).toEqual([])
  })
})
