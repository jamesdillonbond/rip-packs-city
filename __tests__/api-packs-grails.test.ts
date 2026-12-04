import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/packs/grails.
// Reads pack_grail_metrics_mv, then joins pack_table_rows client-side. Pins:
// missing-collection 400, unknown-collection 400, a collection with no drop
// pool 400 (before any read), the empty-grails 200 ({rows:[]}), and a happy
// path that joins meta onto the grail rows.

const state: { grails: any; gErr: any; meta: any; mErr: any; reads: number; calls: Array<[string, ...any[]]> } = {
  reads: 0,
  grails: [],
  gErr: null,
  meta: [],
  mErr: null,
  // Every filter the route applies to the pack_table_rows side, in order. The
  // 2026-09-03 freshness gate is a CLAIM about the query, not about the payload
  // (the mock returns whatever it is given), so it is pinned by what was asked.
  calls: [],
}

vi.mock("@/lib/collections", () => ({
  COLLECTION_UUID_BY_SLUG: { "nba-top-shot": "uuid-ts", "disney-pinnacle": "uuid-pin" },
  SLUG_TO_DB_SLUG: { "nba-top-shot": "nba_top_shot", "disney-pinnacle": "disney_pinnacle" },
}))

vi.mock("@/lib/supabase", () => {
  const make = (table: string) => {
    let window: [number, number] | null = null
    const payload = () =>
      table === "pack_grail_metrics_mv"
        ? { data: Array.isArray(state.grails) && window ? state.grails.slice(window[0], window[1] + 1) : state.grails, error: state.gErr }
        : { data: state.meta, error: state.mErr }
    const b: any = {
      select: () => b,
      eq: () => b,
      gte: (...a: any[]) => { if (table === "pack_table_rows") state.calls.push(["gte", ...a]); return b },
      in: () => b,
      or: (...a: any[]) => { if (table === "pack_table_rows") state.calls.push(["or", ...a]); return b },
      order: () => b,
      limit: (n: number) => { window = [0, n - 1]; return b },
      range: (from: number, to: number) => { window = [from, to]; return b },
      then: (resolve: any) => resolve(payload()),
    }
    return b
  }
  return { supabaseAdmin: { from: (t: string) => { state.reads++; return make(t) } } }
})

import { GET } from "@/app/api/packs/grails/route"

const req = (url: string) => ({ url }) as any

beforeEach(() => {
  state.grails = []
  state.gErr = null
  state.meta = []
  state.mErr = null
  state.calls = []
  state.reads = 0
})

describe("GET /api/packs/grails", () => {
  it("400s when collection is missing", async () => {
    const res = await GET(req("https://t/api/packs/grails"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("collection required")
  })

  it("400s on an unknown collection", async () => {
    const res = await GET(req("https://t/api/packs/grails?collection=made-up"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("unknown collection")
  })

  // 2026-12-04: Pinnacle is a registered collection with no drop pool, so the view has no rows
  // for it by construction. The route used to answer 200 { rows: [] } — "no grail packs" about a
  // market nothing measured. The mock would hand back rows here if the route asked for them.
  it.each(["disney-pinnacle", "disney_pinnacle"])("refuses %s (no drop pool) before any read, and returns no rows", async (slug) => {
    state.grails = [{ dist_id: "d1", collection_id: "uuid-pin" }]
    state.meta = [{ dist_id: "d1", title: "A pack" }]
    const res = await GET(req("https://x/api/packs/grails?collection=" + slug))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.reason).toBe("no_drop_pool")
    expect(json).not.toHaveProperty("rows")
    expect(state.reads).toBe(0)
  })

  it("CONTROL: a collection with a drop pool is read", async () => {
    await GET(req("https://x/api/packs/grails?collection=nba-top-shot"))
    expect(state.reads).toBeGreaterThan(0)
  })

  it("returns an empty rows set when no grail rows match", async () => {
    state.grails = []
    const res = await GET(req("https://t/api/packs/grails?collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toEqual([])
    expect(body.collection_id).toBe("uuid-ts")
  })

  it("joins pack_table_rows meta onto grail rows", async () => {
    state.grails = [{ dist_id: "d1", grails_100: 5, max_pull_fmv: 1000 }]
    state.meta = [{ dist_id: "d1", title: "Premium Pack", primary_available: true }]
    const res = await GET(req("https://t/api/packs/grails?collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.rows[0].meta.title).toBe("Premium Pack")
    expect(body.sort).toBe("weightedGrailValue")
  })

  it("accepts the DB underscore collection slug too", async () => {
    state.grails = []
    const res = await GET(req("https://t/api/packs/grails?collection=nba_top_shot"))
    expect(res.status).toBe(200)
    expect((await res.json()).collection_id).toBe("uuid-ts")
  })
})

// ── 2026-09-03: "buyable" is an affirmative claim, so it is freshness-gated ──
//
// primary_available / secondary_available are columns on the pack_ev_latest
// snapshot, exactly as fresh as ev_snapshotted_at. Measured the day this landed:
// 654 of 1,210 Top Shot rows over three days old still said secondary_available,
// the oldest 135 days. The same 72 h bar the pack page and deals surface use.
describe("GET /api/packs/grails — buyableOnly is freshness-gated", () => {
  it("applies the availability OR **and** an ev_snapshotted_at lower bound inside the 72 h bar", async () => {
    state.grails = [{ dist_id: "d1", grails_100: 5, max_pull_fmv: 1000 }]
    state.meta = [{ dist_id: "d1", title: "Premium Pack", secondary_available: true }]
    const before = Date.now()
    const res = await GET(req("https://t/api/packs/grails?collection=nba-top-shot&buyableOnly=true"))
    expect(res.status).toBe(200)

    const or = state.calls.find((c) => c[0] === "or")
    expect(or?.[1]).toBe("primary_available.eq.true,secondary_available.eq.true")

    const gte = state.calls.find((c) => c[0] === "gte")
    expect(gte, "no ev_snapshotted_at bound was applied").toBeDefined()
    expect(gte![1]).toBe("ev_snapshotted_at")
    const cutoff = Date.parse(gte![2])
    // 72 h ago, give or take the test's own wall clock.
    expect(before - cutoff).toBeGreaterThan(71 * 3600 * 1000)
    expect(before - cutoff).toBeLessThan(73 * 3600 * 1000)
  })

  it("applies NEITHER filter when buyableOnly is off — the leaderboard still shows every pack", async () => {
    state.grails = [{ dist_id: "d1", grails_100: 5, max_pull_fmv: 1000 }]
    state.meta = [{ dist_id: "d1", title: "Premium Pack" }]
    const res = await GET(req("https://t/api/packs/grails?collection=nba-top-shot"))
    expect(res.status).toBe(200)
    expect(state.calls.some((c) => c[0] === "or")).toBe(false)
    expect(state.calls.some((c) => c[0] === "gte")).toBe(false)
  })
})

// 2026-11-14 (fresh-eyes review of the pack EV pages): the top-`limit` grail rows
// were read FIRST and filtered to buyable AFTER, so a page of retired top dists
// emptied the answer while buyable grail packs sat further down.
describe("GET /api/packs/grails — buyableOnly reads past retired top dists", () => {
  it("finds a buyable grail pack ranked below the first page", async () => {
    state.grails = Array.from({ length: 250 }, (_, i) => ({ dist_id: `d${i}`, grails_100: 5, max_pull_fmv: 10_000 - i }))
    state.meta = [{ dist_id: "d230", title: "Still On Sale", secondary_available: true }]
    const res = await GET(req("https://t/api/packs/grails?collection=nba-top-shot&buyableOnly=true&limit=10"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows.map((r: any) => r.dist_id)).toEqual(["d230"])
  })

  it("stops at `limit` buyable rows", async () => {
    state.grails = Array.from({ length: 50 }, (_, i) => ({ dist_id: `d${i}`, grails_100: 5, max_pull_fmv: 1000 - i }))
    state.meta = state.grails.map((g: any) => ({ dist_id: g.dist_id, secondary_available: true }))
    const res = await GET(req("https://t/api/packs/grails?collection=nba-top-shot&buyableOnly=true&limit=3"))
    expect((await res.json()).rows.map((r: any) => r.dist_id)).toEqual(["d0", "d1", "d2"])
  })
})

// 2026-11-14 (packs review): the buyable walk's page ceiling was sized for 3,148 rows; a walk that
// stops AT the ceiling without filling the page says so instead of reading as the whole answer.
describe("GET /api/packs/grails — the buyable walk says when it could not finish", () => {
  const mv = (n: number) => Array.from({ length: n }, (_, i) => ({ dist_id: `d${i}`, grails_100: 1, max_pull_fmv: 200 }))
  it("a view longer than the ceiling with nothing buyable → complete:false", async () => {
    state.grails = mv(9000)   // > 40 pages × 200
    state.meta = []           // nothing buyable
    const body = await (await GET(req("https://t/api/packs/grails?collection=nba-top-shot&buyableOnly=true&limit=10"))).json()
    expect(body.rows).toEqual([])
    expect(body.complete).toBe(false)
  })
  it("CONTROL: a view walked to its end with nothing buyable is complete — a true 'none'", async () => {
    state.grails = mv(450)
    state.meta = []
    const body = await (await GET(req("https://t/api/packs/grails?collection=nba-top-shot&buyableOnly=true&limit=10"))).json()
    expect(body.complete).toBe(true)
  })
})
