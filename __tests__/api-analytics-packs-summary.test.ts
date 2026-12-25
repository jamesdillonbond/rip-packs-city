import { describe, it, expect, beforeEach, vi } from "vitest"

// GET /api/analytics/packs/summary asks the database for EVERY collection once
// and picks the requested ones out of that answer (lib/analytics/packs-summary.ts).
// What must stay true:
//   - the database is never asked for a subset (that is the walk-per-collection
//     this replaced);
//   - the picked answer is what the database's own filter would have given:
//     exact lowercase key match, every collection when none is named, `{}` for a
//     key it does not answer;
//   - minutes_since_refresh is derived when the answer is served;
//   - a failed read is an error, never an empty summary, and is not kept;
//   - a kept answer past its last day is neither served nor answered with an
//     error: the request gets a fresh read (the 1:04 PM 12-24 version answered
//     500 here, to the first visitor after every quiet hour);
//   - when that fresh read fails (2026-12-25): the last answer, if it was read in
//     the last LAST_ANSWER_MS, with ITS read time, each collection's age derived
//     at serve time, and a one-minute life at the CDN; an error for anything
//     older or undatable.

const rpc: { data: any; error: any; throws?: boolean; calls: any[] } = {
  data: null,
  error: null,
  calls: [],
}

// `kept.value` set: what `unstable_cache` does with something kept, however old:
// hand it back at once and read again behind the request. Unset: nothing is
// kept, so the read runs and its result is returned.
const kept: { value: any; behind: Promise<unknown>[] } = vi.hoisted(() => ({ value: undefined, behind: [] }))

vi.mock("next/cache", () => ({
  unstable_cache: (fn: any) => async (...args: any[]) => {
    if (kept.value === undefined) return fn(...args)
    kept.behind.push(fn(...args).catch(() => {}))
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

import { GET } from "@/app/api/analytics/packs/summary/route"
import { LAST_ANSWER_MS, MAX_KEPT_AGE_MS, pickPacksSummary } from "@/lib/analytics/packs-summary"

const req = (qs = "") => ({ url: `https://t/api/analytics/packs/summary${qs}` }) as any

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

function all(asOfMinutesAgo = 0) {
  return {
    collections: {
      topshot: { packs_tracked: 3000, sellable_packs: 40, last_refresh: minutesAgo(7), minutes_since_refresh: 1 },
      allday: { packs_tracked: 900, sellable_packs: 12, last_refresh: minutesAgo(31), minutes_since_refresh: 25 },
      pinnacle: { packs_tracked: 20, sellable_packs: 9, last_refresh: minutesAgo(3), minutes_since_refresh: 0, ev_grain: "drop" },
    },
    as_of: minutesAgo(asOfMinutesAgo),
    note: "Sellable packs are those priced between $1 and $5,000.",
  }
}

beforeEach(() => {
  kept.value = undefined
  kept.behind = []
  rpc.data = null
  rpc.error = null
  rpc.throws = false
  rpc.calls = []
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

describe("GET /api/analytics/packs/summary", () => {
  it("asks the database for every collection, whatever the request names", async () => {
    rpc.data = all()
    await GET(req("?collections=topshot"))
    await GET(req("?collections=allday,pinnacle"))
    await GET(req())
    expect(rpc.calls.length).toBe(3)
    for (const c of rpc.calls) {
      // The stored copy, never the walk: analytics_packs_summary_stored decides
      // in the database whether its row is young enough.
      expect(c.name).toBe("analytics_packs_summary_stored")
      expect(c.args).toEqual({})
    }
  })

  it("passes on which source answered: the stored copy or the walk", async () => {
    rpc.data = { ...all(), source: "stored" }
    expect((await (await GET(req("?collections=topshot"))).json()).source).toBe("stored")
    kept.value = undefined
    rpc.data = { ...all(), source: "walk" }
    expect((await (await GET(req())).json()).source).toBe("walk")
  })

  it("answers one named collection with that collection only", async () => {
    rpc.data = all()
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body.collections)).toEqual(["topshot"])
    expect(body.collections.topshot.packs_tracked).toBe(3000)
    expect(body.as_of).toBe(rpc.data.as_of)
    expect(body.note).toBe(rpc.data.note)
  })

  it("answers several named collections, and every collection when none is named", async () => {
    rpc.data = all()
    const two = await (await GET(req("?collections=allday,pinnacle"))).json()
    expect(Object.keys(two.collections).sort()).toEqual(["allday", "pinnacle"])
    const every = await (await GET(req())).json()
    expect(Object.keys(every.collections).sort()).toEqual(["allday", "pinnacle", "topshot"])
  })

  it("folds case and the long spelling to the key the summary is filed under", async () => {
    rpc.data = all()
    for (const k of ["TopShot", "nba_top_shot", "NBA_TOP_SHOT", "topshot,nba_top_shot"]) {
      const body = await (await GET(req(`?collections=${k}`))).json()
      expect(Object.keys(body.collections), k).toEqual(["topshot"])
    }
  })

  // 2026-12-24 (evening): a typo answered 200 with `collections: {}`, which the
  // dashboard draws as a collection with no packs.
  it("refuses a key no collection has, and reads nothing for it", async () => {
    rpc.data = all()
    for (const k of ["top", "topshot2", "topshot,nope"]) {
      rpc.calls = []
      const res = await GET(req(`?collections=${k}`))
      expect(res.status, k).toBe(400)
      const body = await res.json()
      expect(body.error).toBe("invalid_collection")
      expect(body.collections).toBeUndefined()
      expect(rpc.calls, k).toEqual([])
    }
  })

  it("answers a real collection that has no tracked packs with no entry, not a refusal", async () => {
    rpc.data = all()
    const res = await GET(req("?collections=ufc"))
    expect(res.status).toBe(200)
    expect((await res.json()).collections).toEqual({})
  })

  it("derives minutes_since_refresh when the answer is served, not when it was read", async () => {
    rpc.data = all()
    const body = await (await GET(req())).json()
    // The fixture's stored figures (1, 25, 0) are what a ten-minute-old read would carry.
    expect(body.collections.topshot.minutes_since_refresh).toBe(7)
    expect(body.collections.allday.minutes_since_refresh).toBe(31)
    expect(body.collections.pinnacle.minutes_since_refresh).toBe(3)
  })

  it("says the age is unknown when a collection carries no readable last_refresh", () => {
    const picked = pickPacksSummary(
      { collections: { topshot: { packs_tracked: 1, last_refresh: null, minutes_since_refresh: 4 } }, as_of: minutesAgo(0) },
      null,
      Date.now()
    )
    expect(picked.collections.topshot.minutes_since_refresh).toBeNull()
    expect(picked.collections.topshot.packs_tracked).toBe(1)
  })

  it("a failed read is an error and never an empty summary", async () => {
    rpc.error = { message: "canceling statement due to statement timeout", code: "57014" }
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe("packs_summary_failed")
    expect(body.collections).toBeUndefined()
  })

  it("a read that throws is an error", async () => {
    rpc.throws = true
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("packs_summary_failed")
  })

  it("an answer with no collections object is an error, not a blank dashboard", async () => {
    for (const bad of [null, [], "ok", { as_of: minutesAgo(0) }, { collections: [] }]) {
      rpc.data = bad
      const res = await GET(req())
      expect(res.status).toBe(500)
    }
  })

  it("a read that found no packs is a 200 with no collections, which is a real answer", async () => {
    rpc.data = { collections: {}, as_of: minutesAgo(0) }
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    expect((await res.json()).collections).toEqual({})
  })

  it("a kept answer inside its last day is served as it is, with its own read time", async () => {
    kept.value = all(MAX_KEPT_AGE_MS / 60_000 - 5)
    kept.value.collections.topshot.packs_tracked = 111
    rpc.data = all(0)
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.collections.topshot.packs_tracked).toBe(111)
    expect(body.as_of).toBe(kept.value.as_of)
  })

  it("a kept answer past its last day is not served and not an error: the request gets the fresh read", async () => {
    kept.value = all(MAX_KEPT_AGE_MS / 60_000 + 5)
    kept.value.collections.topshot.packs_tracked = 111
    rpc.data = all(0)
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.collections.topshot.packs_tracked).toBe(3000)
    expect(body.as_of).toBe(rpc.data.as_of)
    // The fresh read is the one already running behind the request, not a second walk.
    expect(rpc.calls.length).toBe(1)
  })

  const TIMEOUT = { message: "canceling statement due to statement timeout", code: "57014" }
  const LONG = "public, max-age=0, s-maxage=600, stale-while-revalidate=1200"

  it("a failed fresh read answers the last summary with the time IT was read, kept one minute at the CDN", async () => {
    kept.value = all(180)
    kept.value.collections.topshot.packs_tracked = 111
    // As the database left it three hours ago: "refreshed 1 minute ago".
    kept.value.collections.topshot.last_refresh = minutesAgo(181)
    rpc.error = TIMEOUT
    const res = await GET(req("?collections=topshot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.collections.topshot.packs_tracked).toBe(111)
    // Three hours old and it says so twice: the read time, and the collection's own age.
    expect(body.as_of).toBe(kept.value.as_of)
    expect(Date.now() - Date.parse(body.as_of)).toBeGreaterThan(MAX_KEPT_AGE_MS)
    expect(body.collections.topshot.minutes_since_refresh).toBeGreaterThanOrEqual(181)
    // The next request must reach the database again, not a CDN copy for half an hour.
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=60")
    const errors = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]))
    expect(errors.some((l) => l.includes("statement timeout"))).toBe(true)
  })

  it("a fresh answer and a young kept one keep the long CDN life", async () => {
    rpc.data = all(0)
    expect((await GET(req("?collections=topshot"))).headers.get("Cache-Control")).toBe(LONG)
    kept.value = all(MAX_KEPT_AGE_MS / 60_000 - 5)
    expect((await GET(req("?collections=topshot"))).headers.get("Cache-Control")).toBe(LONG)
  })

  it("a failed fresh read is an error, never the old counts, once the last answer is older than LAST_ANSWER_MS", async () => {
    kept.value = all(LAST_ANSWER_MS / 60_000 + 5)
    rpc.error = TIMEOUT
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).collections).toBeUndefined()
  })

  it("a failed fresh read is an error when the kept answer cannot say when it was read", async () => {
    kept.value = { ...all(0), as_of: undefined }
    rpc.error = TIMEOUT
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect((await res.json()).collections).toBeUndefined()
  })

  it("a kept answer with no readable read time is not served: the request gets the fresh read", async () => {
    kept.value = { ...all(0), as_of: undefined }
    kept.value.collections.topshot.packs_tracked = 111
    rpc.data = all(0)
    const body = await (await GET(req("?collections=topshot"))).json()
    expect(body.collections.topshot.packs_tracked).toBe(3000)
  })
})
