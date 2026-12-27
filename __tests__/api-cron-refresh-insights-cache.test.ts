import { describe, it, expect, beforeEach, vi } from "vitest"

const rec: { upserts: any[]; rpcCalls: any[] } = { upserts: [], rpcCalls: [] }

vi.mock("@/lib/supabase", () => {
  const admin: any = {
    from: () => admin,
    select: () => admin,
    eq: () => admin,
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: async (row: any) => {
      rec.upserts.push(row)
      return { data: null, error: null }
    },
    rpc: async (name: string, args: any) => {
      rec.rpcCalls.push({ name, args })
      return { data: null, error: null }
    },
  }
  return { supabaseAdmin: admin, supabase: admin }
})

// The Overview seeds ride this job too; they are pinned in cron-refresh-insights-cache-collection-stats-seeds.test.ts.
// Stubbed here so this file's recorder holds the boards' reads and writes only.
vi.mock("@/lib/collection-stats/seed-warm", () => ({
  warmCollectionStatsSeeds: async () => ({ population: 0, ages_known: true, attempted: [], stored: [], failed: [], deferred: 0, oldest_age_min: null, stale: [], never_stored: [] }),
}))

// The builders are exercised on their own in lib-insights-boards.test.ts; here we
// stub them so the cron test drives warm/log behavior deterministically.
vi.mock("@/lib/insights/boards", () => ({
  fetchDealsDefault: vi.fn(async () => ({ payload: { rows: [{ id: 1 }] }, ok: true, rowCount: 1 })),
  fetchRookiesDefault: vi.fn(async () => ({ payload: { rows: [] }, ok: true, rowCount: 0 })),
  fetchFirstMintDefault: vi.fn(async () => ({ payload: { trophies: [] }, ok: false, rowCount: 0 })),
}))

vi.mock("@/lib/insights/candy-board", () => ({
  fetchCandyMlbDefault: vi.fn(async () => ({ payload: { initialRows: [{ id: 1 }] }, ok: true, rowCount: 1 })),
}))

vi.mock("@/lib/insights/panini-board", () => ({
  fetchPaniniSqueezeDefault: vi.fn(async () => ({ payload: { initialRows: [{ id: 2 }] }, ok: true, rowCount: 1 })),
}))

// 2026-09-25: the sixth board (panini-boards, warmed hourly). With no snapshot
// age readable in this mock its age is UNKNOWN, so it warms — never skipped on
// missing evidence. The skip itself is pinned in cron-refresh-insights-cache-hourly-board.test.ts.
vi.mock("@/lib/insights/panini-more-boards", () => ({
  fetchPaniniMoreBoards: vi.fn(async () => ({ payload: { deals: [] }, ok: true, rowCount: 0 })),
}))

// 2026-10-10 (#33): the seventh board, pack-drops (every tick).
vi.mock("@/lib/insights/pack-drops-default", () => ({
  fetchPackDropsDefault: vi.fn(async () => ({ payload: { drops: [], fetchedAt: "2026-10-10T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-06: the thirteenth board, drops ("Pack drops this week"; two builds baked its failed read).
// 2026-12-07: the fourteenth board, market-cap (the 5:23 PM PT build baked its failed collection read).
vi.mock("@/lib/insights/market-cap-default", () => ({
  fetchMarketCapDefault: vi.fn(async () => ({ payload: { collections: null, drill: null, split: null, fetchedAt: "2026-12-07T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

vi.mock("@/lib/insights/drops-default", () => ({
  fetchDropsDefault: vi.fn(async () => ({ payload: { board: null, fetchedAt: "2026-12-06T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-11-26: the eighth board, squeeze (every tick).
vi.mock("@/lib/insights/squeeze-board", () => ({
  fetchSqueezeDefault: vi.fn(async () => ({ payload: { rows: [{ id: 3 }], fetched_at: "2026-11-26T00:00:00Z" }, ok: true, rowCount: 1 })),
  // 2026-12-04: the twelfth board, allday-squeeze (every tick; its page overran the 8 s budget 6 times in a week).
  fetchAllDaySqueezeDefault: vi.fn(async () => ({ payload: { rows: [{ id: 4 }], fetched_at: "2026-12-04T00:00:00Z" }, ok: true, rowCount: 1 })),
}))

// 2026-11-30: the ninth board, pack-sniper (every tick; read live-first by its page).
vi.mock("@/lib/insights/pack-sniper-default", () => ({
  fetchPackSniperDefault: vi.fn(async () => ({ payload: { deals: [], book: null, fetchedAt: "2026-11-30T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-04: the tenth board, autographs (every tick; a cold hourly regeneration overran the 8 s budget).
vi.mock("@/lib/insights/autographs-default", () => ({
  fetchAutographsDefault: vi.fn(async () => ({ payload: { rows: [{ edition_id: "e1" }], fetchedAt: "2026-12-04T00:00:00Z" }, ok: true, rowCount: 1 })),
}))
// 2026-12-04: the eleventh board, parallel-premiums (every tick; a deploy's build prerender overran its 25 s read).
// 2026-12-09: the fifteenth board, allday-serial-premiums (board-census named it on the 4:05 PM PT 12-08 deploy).
vi.mock("@/lib/insights/allday-serial-premiums-default", () => ({
  fetchAllDaySerialPremiumsDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-09T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-12: the sixteenth board, allday-version-premiums (its hourly regeneration overran the 8 s budget 12-12).
vi.mock("@/lib/insights/allday-version-premiums-default", () => ({
  fetchAllDayVersionPremiumsDefault: vi.fn(async () => ({ payload: { rows: [], summary: [], fetchedAt: "2026-12-12T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-12: the seventeenth board, allday-set-squeeze (overran the 8 s budget twice in a week).
vi.mock("@/lib/insights/allday-set-squeeze-default", () => ({
  fetchAllDaySetSqueezeDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-12T00:00:00Z" }, ok: true, rowCount: 0 })),
}))
// 2026-12-12: boards 18-20, three Top Shot boards that each overran the 8 s budget once in a week.
vi.mock("@/lib/insights/rookie-edition-board-default", () => ({
  fetchRookieEditionBoardDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-12T00:00:00Z" }, ok: true, rowCount: 0 })),
}))
vi.mock("@/lib/insights/serial-premiums-default", () => ({
  fetchSerialPremiumsDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-12T00:00:00Z" }, ok: true, rowCount: 0 })),
}))
vi.mock("@/lib/insights/underpriced-serials-default", () => ({
  fetchUnderpricedSerialsDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-12T00:00:00Z", listingsSeenAt: null }, ok: true, rowCount: 0 })),
}))
// 2026-12-14: boards 21-22, allday-scarcity and Top Shot set-squeeze (board-census named both on production deploys).
vi.mock("@/lib/insights/allday-scarcity-default", () => ({
  fetchAllDayScarcityDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-14T00:00:00Z" }, ok: true, rowCount: 0 })),
}))
vi.mock("@/lib/insights/set-squeeze-default", () => ({
  fetchSetSqueezeDefault: vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-14T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-25: board 24, trade-in (board-census named it on the 4:09 PM PT production deploy). Hourly, live-first.
vi.mock("@/lib/insights/trade-in-default", () => ({
  fetchTradeInDefault: vi.fn(async () => ({ payload: { rows: [{ edition_id: "t1" }], fetchedAt: "2026-12-25T00:00:00Z" }, ok: true, rowCount: 1 })),
}))

// 2026-12-26: board 25, mfl-player-prices (board-census named it on the 11:08 AM PT production deploy). Hourly, stored copy first.
vi.mock("@/lib/insights/mfl-player-prices-default", () => ({
  fetchMflPlayerPricesDefault: vi.fn(async () => ({ payload: { prices: { pulled_vs_others: [] }, fetchedAt: "2026-12-26T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-26: row 26, mfl-player-comps. Not a board: the three MFL price ladders, stored hourly for readPlayerComps.
vi.mock("@/lib/flow-items/player-comps-default", () => ({
  fetchMflPlayerCompsDefault: vi.fn(async () => ({ payload: { comps: { all: [], fresh: [], nonFresh: [], freshByAge: [] }, days: 30, fetchedAt: "2026-12-26T00:00:00Z" }, ok: true, rowCount: 0 })),
}))

// 2026-12-21: board 23, pinnacle-pack-reality (board-census named it on two consecutive production deploys).
vi.mock("@/lib/insights/pinnacle-pack-reality-default", () => ({
  fetchPinnaclePackRealityDefault: vi.fn(async () => ({ payload: { since: "2026-09-01", min_opens: 25, drops: [], fetchedAt: "2026-12-21T00:00:00Z" }, ok: true, rowCount: 0 })),
}))
vi.mock("@/lib/insights/parallel-premiums-default", () => ({
  fetchParallelPremiumsDefault: vi.fn(async () => ({ payload: { rows: [{ edition_id: "p1" }], fetchedAt: "2026-12-04T00:00:00Z" }, ok: true, rowCount: 1 })),
}))

import { POST, GET } from "@/app/api/cron/refresh-insights-cache/route"
import { fetchDropsDefault } from "@/lib/insights/drops-default"

const req = (auth?: string) =>
  ({
    headers: { get: (k: string) => (k.toLowerCase() === "authorization" ? auth ?? null : null) },
  }) as any

beforeEach(() => {
  rec.upserts = []
  rec.rpcCalls = []
  process.env.INGEST_SECRET_TOKEN = "test-token"
  process.env.CRON_SECRET = "cron-token"
})

describe("POST /api/cron/refresh-insights-cache", () => {
  it("401s without the ingest bearer", async () => {
    const res = await POST(req())
    expect(res.status).toBe(401)
    expect(rec.upserts).toHaveLength(0)
    expect(rec.rpcCalls).toHaveLength(0)
  })

  it("401s with a wrong bearer (matches neither secret)", async () => {
    const res = await POST(req("Bearer nope"))
    expect(res.status).toBe(401)
  })

  it("accepts the Vercel-cron CRON_SECRET bearer", async () => {
    const res = await POST(req("Bearer cron-token"))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.pipeline).toBe("refresh-insights-cache")
  })

  it("warms the ok boards, skips the failing one, and logs a partial-but-ok run", async () => {
    const res = await POST(req("Bearer test-token"))
    const body = await res.json()
    // deals + rookies + candy-mlb + panini-squeeze + panini-boards + pack-drops + squeeze + pack-sniper + autographs + parallel-premiums + allday-squeeze + drops + market-cap are ok (written); first-mint ok:false.
    expect(body.warmed).toBe(25)
    expect(body.total).toBe(26)
    // A partial warm is still ok=true (>=1 board warmed) so a single saturated
    // board doesn't read as a red pipeline; the failure is recorded in p_error/extra.
    expect(body.ok).toBe(true)
    expect(rec.upserts.map((u) => u.board_key).sort()).toEqual([
      "allday-scarcity",
      "allday-serial-premiums",
      "allday-set-squeeze",
      "allday-squeeze",
      "allday-version-premiums",
      "autographs",
      "candy-mlb",
      "deals",
      "drops",
      "market-cap",
      "mfl-player-comps",
      "mfl-player-prices",
      "pack-drops",
      "pack-sniper",
      "panini-boards",
      "panini-squeeze",
      "parallel-premiums",
      "pinnacle-pack-reality",
      "rookie-edition-board",
      "rookies",
      "serial-premiums",
      "set-squeeze",
      "squeeze",
      "trade-in",
      "underpriced-serials",
    ])
    expect(rec.rpcCalls).toHaveLength(1)
    expect(rec.rpcCalls[0].name).toBe("log_pipeline_run")
    expect(rec.rpcCalls[0].args.p_pipeline).toBe("refresh-insights-cache")
    expect(rec.rpcCalls[0].args.p_rows_written).toBe(25)
    expect(rec.rpcCalls[0].args.p_ok).toBe(true)
    expect(rec.rpcCalls[0].args.p_error).toContain("first-mint")
    expect(rec.rpcCalls[0].args.p_extra.warmed).toBe(25)
  })

  // 2026-12-26: this job is the one caller nobody waits on, so it waits longer than a page does for the
  // Drops board's "opens as of" read (13 reads past the page's 8 s here in 23 hours).
  it("builds the Drops board with the longer wait for its opens-as-of read", async () => {
    vi.mocked(fetchDropsDefault).mockClear()
    await POST(req("Bearer test-token"))
    expect(vi.mocked(fetchDropsDefault).mock.calls).toEqual([[{ asOfTimeoutMs: 20_000 }]])
  })

  it("GET works the same as POST (both auth-gated)", async () => {
    const res = await GET(req("Bearer test-token"))
    const body = await res.json()
    expect(body.pipeline).toBe("refresh-insights-cache")
  })
})
