import { describe, it, expect, beforeEach, vi } from "vitest"

// GET /api/analytics/sales/summary keeps each answer the Analytics pages ask for
// (lib/analytics/sales-summary.ts, on lib/analytics/kept-read.ts). parseWindow,
// parseCollections and the registry's key list run for real.
//
// What must stay true:
//   - a failed read is an error, and so is an answer with no numeric total_sales;
//   - the answer carries the time it was READ, and a kept one keeps ITS time;
//   - a kept answer past its last day is neither served nor an error: fresh read;
//   - when that fresh read fails (2026-12-25, 6 timeouts in 23 hours, each a
//     failed Sales panel after a deploy): the last answer, if it was read in the
//     last LAST_ANSWER_MS, with its time and a one-minute life at the CDN; an
//     error for anything older, or for an answer that cannot be dated;
//   - only a known window with every collection or one known key is kept.

const rpc: { data: any; error: any; throws?: boolean; calls: any[] } = { data: null, error: null, calls: [] }
// What analytics_sales_summary_stored answers for a long window; null is "nothing young enough".
const stored: { data: any; error: any; calls: any[] } = { data: null, error: null, calls: [] }

// `kept.value` set: what `unstable_cache` does with something kept, however old:
// hand it back at once and read again behind the request. Unset: nothing is kept.
const kept: { value: any; asked: string[] } = vi.hoisted(() => ({ value: undefined, asked: [] }))

vi.mock("next/cache", () => ({
  unstable_cache: (fn: any) => async (...args: any[]) => {
    kept.asked.push(String(args[0]))
    if (kept.value === undefined) return fn(...args)
    void fn(...args).catch(() => {})
    return kept.value
  },
}))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (name: string, args: any) => {
      if (name === "analytics_sales_summary_stored") {
        stored.calls.push(args)
        return { data: stored.data, error: stored.error }
      }
      rpc.calls.push({ name, args })
      if (rpc.throws) throw new Error("connection reset")
      return { data: rpc.data, error: rpc.error }
    },
  },
}))

import { GET } from "@/app/api/analytics/sales/summary/route"
import { LAST_ANSWER_MS, MAX_KEPT_AGE_MS, isLastAnswer, keptKeyFor } from "@/lib/analytics/sales-summary"

const req = (qs = "") => ({ url: `https://t/api/analytics/sales/summary${qs}` }) as any
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const keptAnswer = (asOfMinutesAgo: number, total: number) => ({ total_sales: total, total_volume_usd: total * 10, prior_period: null, as_of: minutesAgo(asOfMinutesAgo) })
const TIMEOUT = { message: "canceling statement due to statement timeout", code: "57014" }
const LONG = "public, max-age=0, s-maxage=600, stale-while-revalidate=1200"

beforeEach(() => {
  rpc.data = null
  rpc.error = null
  rpc.throws = false
  rpc.calls = []
  stored.data = null
  stored.error = null
  stored.calls = []
  kept.value = undefined
  kept.asked = []
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

describe("GET /api/analytics/sales/summary", () => {
  it("returns the database's figures with the time they were read", async () => {
    rpc.data = { total_sales: 500, p50: 12 }
    const t0 = Date.now()
    const res = await GET(req("?window=l30"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ total_sales: 500, p50: 12 })
    expect(Date.parse(body.as_of)).toBeGreaterThanOrEqual(t0 - 1000)
    expect(Date.parse(body.as_of)).toBeLessThanOrEqual(Date.now() + 1000)
    expect(body.last_answer).toBeUndefined()
    expect(res.headers.get("Cache-Control")).toBe(LONG)
  })

  it("asks for the window's range, ending now, and the collection requested", async () => {
    rpc.data = { total_sales: 1 }
    await GET(req("?window=l7&collections=topshot"))
    await GET(req("?window=all"))
    expect(rpc.calls.map((c) => c.name)).toEqual(["analytics_sales_summary", "analytics_sales_summary"])
    const [a, b] = rpc.calls.map((c) => c.args)
    expect(a.p_collections).toEqual(["topshot"])
    expect(Date.parse(a.p_end_at) - Date.parse(a.p_start_at)).toBeGreaterThan(6.9 * 86_400_000)
    expect(Date.parse(a.p_end_at) - Date.parse(a.p_start_at)).toBeLessThan(7.1 * 86_400_000)
    // window=all has no end of its own; the route always sends one so the earlier period can be computed.
    expect(b.p_collections).toBeNull()
    expect(Math.abs(Date.parse(b.p_end_at) - Date.now())).toBeLessThan(5000)
  })

  // 2026-12-24, read live on /analytics/sales with WINDOW = 2025: "+129,999.7%"
  // sale count and "+10,256.9%" volume. analytics_sales_summary never reads
  // `sales` before 2025-01-01, so the "prior period" of 2025 was 2024 with the
  // five Flow collections missing and only Pinnacle's ~1.9k sales in it.
  it("drops the comparison when the earlier period starts before the summary's floor (window = 2025)", async () => {
    rpc.data = { total_sales: 2486206, total_volume_usd: 19150000, prior_period: { total_sales: 1911, total_volume_usd: 184900 } }
    const res = await GET(req("?window=y2025"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.prior_period).toBeNull()
    // the period's own figures are untouched
    expect(body.total_sales).toBe(2486206)
    expect(body.total_volume_usd).toBe(19150000)
  })

  it("NO-CHANGE CONTROL — keeps the comparison when the earlier period sits at or after the floor", async () => {
    const prior = { total_sales: 2486206, total_volume_usd: 19150000 }
    for (const w of ["y2026", "ytd", "l90", "l30", "l7"]) {
      rpc.data = { total_sales: 10, prior_period: prior }
      const body = await (await GET(req(`?window=${w}`))).json()
      expect(body.prior_period, w).toEqual(prior)
    }
  })

  it("an answer with no numeric total_sales is an error, never an empty summary", async () => {
    for (const bad of [null, [], "ok", {}, { total_sales: "500" }, { total_sales: null }]) {
      rpc.data = bad
      const res = await GET(req("?window=l90&collections=golazos"))
      expect(res.status, JSON.stringify(bad)).toBe(500)
      const body = await res.json()
      expect(body.error).toBe("summary_failed")
      expect(body.total_sales).toBeUndefined()
    }
  })

  it("500s on an rpc error", async () => {
    rpc.error = { message: "db" }
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("summary_failed")
  })

  it("500s when the rpc throws (outer catch path)", async () => {
    rpc.throws = true
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("summary_failed")
  })

  it("a kept answer inside its last day is served as it is, with the time it was read", async () => {
    kept.value = keptAnswer(MAX_KEPT_AGE_MS / 60_000 - 5, 111)
    rpc.data = { total_sales: 3 }
    const res = await GET(req("?window=l30&collections=topshot"))
    const body = await res.json()
    expect(body.total_sales).toBe(111)
    expect(body.as_of).toBe(kept.value.as_of)
    expect(body.last_answer).toBeUndefined()
    expect(res.headers.get("Cache-Control")).toBe(LONG)
    expect(kept.asked).toEqual(["l30|topshot"])
  })

  it("a kept answer past its last day is not served and not an error: the request gets the fresh read", async () => {
    kept.value = keptAnswer(MAX_KEPT_AGE_MS / 60_000 + 5, 111)
    rpc.data = { total_sales: 3 }
    const res = await GET(req("?window=l30&collections=allday"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.total_sales).toBe(3)
    expect(Date.now() - Date.parse(body.as_of)).toBeLessThan(5000)
    // The fresh read is the one already running behind the request, not a second one.
    expect(rpc.calls.length).toBe(1)
  })

  it("a failed fresh read answers the last figures with the time THEY were read, kept one minute at the CDN", async () => {
    kept.value = keptAnswer(MAX_KEPT_AGE_MS / 60_000 + 120, 111)
    rpc.error = TIMEOUT
    const res = await GET(req("?window=l7&collections=pinnacle"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.total_sales).toBe(111)
    // Three hours old and it says so: the dashboard prints this time.
    expect(body.as_of).toBe(kept.value.as_of)
    expect(Date.now() - Date.parse(body.as_of)).toBeGreaterThan(MAX_KEPT_AGE_MS)
    // Marked, for the reader that prints no time (the Analytics hub's Sales card).
    expect(body.last_answer).toBe(true)
    // The next request must reach the database again, not a CDN copy for half an hour.
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=60")
    // It did fail, and the log still says so at error level.
    const errors = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c.map(String).join(" "))
    expect(errors.some((l) => l.includes("statement timeout"))).toBe(true)
  })

  it("a failed fresh read is an error, never the old figures, once the last answer is older than LAST_ANSWER_MS", async () => {
    kept.value = keptAnswer(LAST_ANSWER_MS / 60_000 + 5, 111)
    rpc.error = TIMEOUT
    const res = await GET(req("?window=ytd&collections=ufc"))
    expect(res.status).toBe(500)
    expect((await res.json()).total_sales).toBeUndefined()
  })

  it("a failed fresh read is an error when the kept answer cannot say when it was read", async () => {
    kept.value = { total_sales: 111, prior_period: null }
    rpc.error = TIMEOUT
    const res = await GET(req("?window=y2026&collections=golazos"))
    expect(res.status).toBe(500)
    expect((await res.json()).total_sales).toBeUndefined()
  })

  it("keeps only what the Analytics pages ask for: a known window, with every collection or one known key", () => {
    expect(keptKeyFor("l30", null)).toBe("l30|all")
    expect(keptKeyFor("all", null)).toBe("all|all")
    expect(keptKeyFor("l7", ["topshot"])).toBe("l7|topshot")
    expect(keptKeyFor("l7", ["topshot", "allday"])).toBeNull()
    expect(keptKeyFor("l7", ["topshoot"])).toBeNull()
    // "all" typed as a collection key is not the all-collections request.
    expect(keptKeyFor("l7", ["all"])).toBeNull()
    expect(keptKeyFor("l7", ["top|shot"])).toBeNull()
    expect(keptKeyFor("l9999" as never, null)).toBeNull()
  })

  it("reads a request for several collections directly, without looking at the kept copy", async () => {
    kept.value = keptAnswer(1, 111)
    rpc.data = { total_sales: 3 }
    const body = await (await GET(req("?window=l30&collections=topshot,allday"))).json()
    expect(body.total_sales).toBe(3)
    expect(kept.asked).toEqual([])
    expect(rpc.calls.map((c) => c.args.p_collections)).toEqual([["topshot", "allday"]])
  })

  it("refuses a window or a key nothing has: no read, no kept copy, no figures", async () => {
    kept.value = keptAnswer(1, 111)
    rpc.data = { total_sales: 3 }
    for (const qs of ["?window=l9999", "?collections=topshoot", "?collections=all"]) {
      const res = await GET(req(qs))
      expect(res.status, qs).toBe(400)
      expect((await res.json()).total_sales).toBeUndefined()
    }
    expect(kept.asked).toEqual([])
    expect(rpc.calls).toEqual([])
  })

  it("isLastAnswer is true only for an answer past its last day that can be dated", () => {
    const now = Date.now()
    expect(isLastAnswer(keptAnswer(MAX_KEPT_AGE_MS / 60_000 - 1, 1) as never, now)).toBe(false)
    expect(isLastAnswer(keptAnswer(MAX_KEPT_AGE_MS / 60_000 + 1, 1) as never, now)).toBe(true)
    expect(isLastAnswer({ total_sales: 1, prior_period: null } as never, now)).toBe(false)
    expect(isLastAnswer({ total_sales: 1, prior_period: null, as_of: "not a time" } as never, now)).toBe(false)
  })
})

// 2026-12-28: "All time", 2026 and YTD ran 30 s and failed every time (one to four million sales read live).
describe("GET /api/analytics/sales/summary — the long windows' stored answers", () => {
  it("serves the stored answer, with its own time, and reads nothing live", async () => {
    stored.data = { total_sales: 4_000_000, prior_period: null, as_of: minutesAgo(11 * 60), source: "stored" }
    for (const [qs, args] of [
      ["?window=all", { p_window: "all", p_collection: "all" }],
      ["?window=ytd&collections=nba_top_shot", { p_window: "ytd", p_collection: "topshot" }],
    ] as const) {
      stored.calls = []
      const res = await GET(req(qs))
      const body = await res.json()
      expect(body.total_sales).toBe(4_000_000)
      expect(body.as_of).toBe(stored.data.as_of)
      // Nothing failed: an answer this old is not a stand-in, so it is not marked or kept short as one.
      expect(body.last_answer).toBeUndefined()
      expect(res.headers.get("Cache-Control")).toBe(LONG)
      expect(stored.calls).toEqual([args])
    }
    expect(rpc.calls).toEqual([])
  })

  it("reads live when nothing is stored, when the store cannot be read, and when its answer is unusable or undated", async () => {
    rpc.data = { total_sales: 7 }
    for (const [data, error] of [
      [null, null],
      [null, { message: "boom" }],
      [{ total_sales: "4" }, null],
      [{ total_sales: 4 }, null],
    ]) {
      stored.data = data
      stored.error = error
      rpc.calls = []
      const body = await (await GET(req("?window=all"))).json()
      expect(body.total_sales).toBe(7)
      expect(rpc.calls).toHaveLength(1)
    }
  })

  it("never asks the store for a short window or a combination of collections", async () => {
    rpc.data = { total_sales: 7 }
    for (const qs of ["?window=l7", "?window=l30", "?window=l90", "?window=all&collections=topshot,allday"]) await GET(req(qs))
    expect(stored.calls).toEqual([])
    expect(rpc.calls).toHaveLength(4)
  })

  it("drops a stored comparison whose earlier period starts before the floor, and keeps one that does not", async () => {
    const prior = { total_sales: 1911 }
    stored.data = { total_sales: 9, prior_period: prior, as_of: minutesAgo(60), source: "stored" }
    expect((await (await GET(req("?window=y2025"))).json()).prior_period).toBeNull()
    expect((await (await GET(req("?window=y2026"))).json()).prior_period).toEqual(prior)
  })
})
