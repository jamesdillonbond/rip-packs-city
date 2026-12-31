import { describe, it, expect, beforeEach, vi } from "vitest"

// GET /api/analytics/fmv/liquidity-distribution keeps each collection's answer
// (lib/analytics/liquidity-distribution.ts, on lib/analytics/kept-read.ts).
// parseCollections and the registry's key list run for real.
//
// What must stay true:
//   - a failed read is an error, and so is an answer with no rows list (until
//     12-24 a null answer became `{ rows: [] }`, which the panel renders as a
//     collection with no editions);
//   - a kept answer inside its last day is served with the time it was read;
//   - one past its last day is neither served nor an error: the request gets a
//     fresh read;
//   - when that fresh read fails (2026-12-25): the last answer, if it was read in
//     the last LAST_ANSWER_MS, with ITS time and a one-minute life at the CDN;
//     an error for anything older, or for an answer that cannot be dated;
//   - only what the Analytics tab asks for is kept (all, or one known key).

const rpc: { data: any; error: any; throws?: boolean; calls: any[] } = { data: null, error: null, calls: [] }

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
      rpc.calls.push({ name, args })
      if (rpc.throws) throw new Error("connection reset")
      return { data: rpc.data, error: rpc.error }
    },
  },
}))

import { GET } from "@/app/api/analytics/fmv/liquidity-distribution/route"
import { LAST_ANSWER_MS, MAX_KEPT_AGE_MS, keptKeyFor } from "@/lib/analytics/liquidity-distribution"

const req = (qs = "") => ({ url: `https://t/api/analytics/fmv/liquidity-distribution${qs}` }) as any
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const answer = (asOfMinutesAgo: number, l5: number) => ({
  as_of: minutesAgo(asOfMinutesAgo),
  rows: [{ collection: "topshot", l5, l4: 0, l3: 0, l2: 0, l1: 0, l0: 0, cold: 0, total: l5, high_conf_total_fmv: 0 }],
})

beforeEach(() => {
  rpc.data = null
  rpc.error = null
  rpc.throws = false
  rpc.calls = []
  kept.value = undefined
  kept.asked = []
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

describe("GET /api/analytics/fmv/liquidity-distribution", () => {
  it("asks the database for the collection requested, and for every collection when none is named", async () => {
    rpc.data = answer(0, 3)
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    expect((await res.json()).rows).toHaveLength(1)
    await GET(req())
    expect(rpc.calls.map((c) => c.name)).toEqual(["analytics_liquidity_distribution_stored", "analytics_liquidity_distribution_stored"])
    expect(rpc.calls.map((c) => c.args)).toEqual([{ p_collections: ["topshot"] }, { p_collections: null }])
  })

  it("an answer with no rows list is an error, never an empty distribution", async () => {
    for (const bad of [null, [], "ok", { as_of: minutesAgo(0) }, { as_of: minutesAgo(0), rows: {} }]) {
      rpc.data = bad
      const res = await GET(req("?collections=topshot"))
      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.error).toBe("liquidity_distribution_failed")
      expect(body.rows).toBeUndefined()
    }
  })

  it("500s with liquidity_distribution_failed on an rpc error", async () => {
    rpc.error = { message: "boom" }
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("liquidity_distribution_failed")
  })

  it("500s when the rpc throws", async () => {
    rpc.throws = true
    const res = await GET(req("?collections=allday"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("liquidity_distribution_failed")
  })

  it("a kept answer inside its last day is served as it is, with the time it was read", async () => {
    kept.value = answer(MAX_KEPT_AGE_MS / 60_000 - 5, 111)
    rpc.data = answer(0, 3)
    const body = await (await GET(req("?collections=topshot"))).json()
    expect(body.rows[0].l5).toBe(111)
    expect(body.as_of).toBe(kept.value.as_of)
  })

  it("a kept answer past its last day is not served and not an error: the request gets the fresh read", async () => {
    kept.value = answer(MAX_KEPT_AGE_MS / 60_000 + 5, 111)
    rpc.data = answer(0, 3)
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows[0].l5).toBe(3)
    expect(body.as_of).toBe(rpc.data.as_of)
    // The fresh read is the one already running behind the request, not a second walk.
    expect(rpc.calls.length).toBe(1)
  })

  const TIMEOUT = { message: "canceling statement due to statement timeout", code: "57014" }
  const LONG = "public, max-age=0, s-maxage=600, stale-while-revalidate=1200"

  it("a failed fresh read answers the last counts with the time THEY were read, kept one minute at the CDN", async () => {
    // Halfway between the two limits. It was 120 min past the first, which became the second limit to the
    // millisecond when MAX_KEPT_AGE_MS went to four hours, so the test failed whenever 1 ms went by (CI, 2026-12-31).
    kept.value = answer((MAX_KEPT_AGE_MS + LAST_ANSWER_MS) / 2 / 60_000, 111)
    rpc.error = TIMEOUT
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows[0].l5).toBe(111)
    // Past its last day and it says so: the panel prints this time.
    expect(body.as_of).toBe(kept.value.as_of)
    expect(Date.now() - Date.parse(body.as_of)).toBeGreaterThan(MAX_KEPT_AGE_MS)
    // The next request must reach the database again, not a CDN copy for half an hour.
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=60")
    const errors = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]))
    expect(errors.some((l) => l.includes("statement timeout"))).toBe(true)
  })

  it("a fresh answer and a young kept one keep the long CDN life", async () => {
    rpc.data = answer(0, 3)
    expect((await GET(req("?collections=topshot"))).headers.get("Cache-Control")).toBe(LONG)
    kept.value = answer(MAX_KEPT_AGE_MS / 60_000 - 5, 111)
    expect((await GET(req("?collections=topshot"))).headers.get("Cache-Control")).toBe(LONG)
  })

  it("a failed fresh read is an error, never the old counts, once the last answer is older than LAST_ANSWER_MS", async () => {
    kept.value = answer(LAST_ANSWER_MS / 60_000 + 5, 111)
    rpc.error = TIMEOUT
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(500)
    expect((await res.json()).rows).toBeUndefined()
  })

  it("a failed fresh read is an error when the kept answer cannot say when it was read", async () => {
    kept.value = { rows: answer(0, 111).rows }
    rpc.error = TIMEOUT
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(500)
    expect((await res.json()).rows).toBeUndefined()
  })

  it("keeps only what the Analytics tab asks for: every collection, or one key the registry knows", () => {
    expect(keptKeyFor(null)).toBe("all")
    expect(keptKeyFor(["topshot"])).toBe("topshot")
    expect(keptKeyFor(["nba_top_shot"])).toBe("nba_top_shot")
    expect(keptKeyFor(["topshot", "allday"])).toBeNull()
    expect(keptKeyFor(["topshoot"])).toBeNull()
    // "all" typed as a collection key is not the all-collections request.
    expect(keptKeyFor(["all"])).toBeNull()
  })

  it("reads a request for several collections directly, without looking at the kept copy", async () => {
    kept.value = answer(1, 111)
    rpc.data = answer(0, 3)
    const body = await (await GET(req("?collections=topshot,allday"))).json()
    expect(body.rows[0].l5).toBe(3)
    expect(kept.asked).toEqual([])
    expect(rpc.calls.map((c) => c.args.p_collections)).toEqual([["topshot", "allday"]])
  })

  // 2026-12-24: these two were read directly, matched no row and answered an empty
  // panel ("all" typed as a key is not the all-collections request).
  it("refuses a key no collection has: no read, no kept copy, no rows", async () => {
    kept.value = answer(1, 111)
    rpc.data = answer(0, 3)
    for (const qs of ["?collections=topshoot", "?collections=all"]) {
      const res = await GET(req(qs))
      expect(res.status, qs).toBe(400)
      const body = await res.json()
      expect(body.error).toBe("invalid_collection")
      expect(body.rows).toBeUndefined()
    }
    expect(kept.asked).toEqual([])
    expect(rpc.calls).toEqual([])
  })

  it("answers the long spelling of a collection from the same kept copy as the short one", async () => {
    kept.value = answer(1, 111)
    rpc.data = answer(0, 3)
    const body = await (await GET(req("?collections=nba_top_shot"))).json()
    expect(body.rows[0].l5).toBe(111)
    expect(kept.asked).toEqual(["topshot"])
    // The mock re-reads behind the request, as the real one does; that read asks for the short key.
    expect(rpc.calls.map((c) => c.args.p_collections)).toEqual([["topshot"]])
  })
})
