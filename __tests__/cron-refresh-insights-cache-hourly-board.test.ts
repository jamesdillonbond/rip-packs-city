import { describe, it, expect, beforeEach, vi } from "vitest"

/**
 * panini-boards is warmed HOURLY, not every 5-minute tick (its four views cost
 * ~270k buffers per warm). Pinned both ways: a fresh snapshot is skipped, a due
 * or UNKNOWN-age one is warmed (never skip on missing evidence), and the reader's
 * freshness window covers the interval so a healthy hourly board is never "stale".
 */

const { state, upserts, rpcCalls, ok, paniniBoards } = vi.hoisted(() => {
  const ok = async () => ({ payload: { x: 1 }, ok: true, rowCount: 1 })
  return {
    state: { ages: [] as Array<{ board_key: string; refreshed_at: string }> | null },
    upserts: [] as any[],
    rpcCalls: [] as any[],
    ok,
    paniniBoards: vi.fn(ok),
  }
})

vi.mock("@/lib/supabase", () => {
  const admin: any = {
    from: () => admin,
    select: () => ({
      then: (resolve: any) => resolve(state.ages === null ? { data: null, error: { message: "boom" } } : { data: state.ages, error: null }),
      eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }),
    upsert: async (row: any) => {
      upserts.push(row)
      return { data: null, error: null }
    },
    rpc: async (name: string, args: any) => {
      rpcCalls.push({ name, args })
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

vi.mock("@/lib/insights/boards", () => ({ fetchDealsDefault: ok, fetchRookiesDefault: ok, fetchFirstMintDefault: ok }))
vi.mock("@/lib/insights/candy-board", () => ({ fetchCandyMlbDefault: ok }))
vi.mock("@/lib/insights/panini-board", () => ({ fetchPaniniSqueezeDefault: ok }))
vi.mock("@/lib/insights/panini-more-boards", () => ({ fetchPaniniMoreBoards: () => paniniBoards() }))
vi.mock("@/lib/insights/pack-drops-default", () => ({ fetchPackDropsDefault: ok }))
vi.mock("@/lib/insights/drops-default", () => ({ fetchDropsDefault: ok }))
vi.mock("@/lib/insights/market-cap-default", () => ({ fetchMarketCapDefault: ok }))
vi.mock("@/lib/insights/allday-serial-premiums-default", () => ({ fetchAllDaySerialPremiumsDefault: ok }))
vi.mock("@/lib/insights/allday-version-premiums-default", () => ({ fetchAllDayVersionPremiumsDefault: ok }))
vi.mock("@/lib/insights/allday-set-squeeze-default", () => ({ fetchAllDaySetSqueezeDefault: ok }))
vi.mock("@/lib/insights/rookie-edition-board-default", () => ({ fetchRookieEditionBoardDefault: ok }))
vi.mock("@/lib/insights/serial-premiums-default", () => ({ fetchSerialPremiumsDefault: ok }))
vi.mock("@/lib/insights/underpriced-serials-default", () => ({ fetchUnderpricedSerialsDefault: ok }))
vi.mock("@/lib/insights/allday-scarcity-default", () => ({ fetchAllDayScarcityDefault: ok }))
vi.mock("@/lib/insights/set-squeeze-default", () => ({ fetchSetSqueezeDefault: ok }))
vi.mock("@/lib/insights/squeeze-board", () => ({ fetchSqueezeDefault: ok, fetchAllDaySqueezeDefault: ok }))
vi.mock("@/lib/insights/pack-sniper-default", () => ({ fetchPackSniperDefault: ok }))
vi.mock("@/lib/insights/autographs-default", () => ({ fetchAutographsDefault: ok }))
vi.mock("@/lib/insights/parallel-premiums-default", () => ({ fetchParallelPremiumsDefault: ok }))
vi.mock("@/lib/insights/pinnacle-pack-reality-default", () => ({ fetchPinnaclePackRealityDefault: ok }))
// 2026-12-25: a second hourly board (the Trade-In Finder). Its age is set beside panini-boards' where a
// case is about panini-boards alone, so this file still measures one board at a time.
const tradeIn = vi.hoisted(() => vi.fn(async () => ({ payload: { rows: [], fetchedAt: "2026-12-25T00:00:00Z" }, ok: true, rowCount: 0 })))
vi.mock("@/lib/insights/trade-in-default", () => ({ fetchTradeInDefault: tradeIn }))
// 2026-12-26: a third hourly board (MFL Player Prices), handled the same way as the Trade-In Finder above.
const mflPrices = vi.hoisted(() => vi.fn(async () => ({ payload: { prices: { pulled_vs_others: [] }, fetchedAt: "2026-12-26T00:00:00Z" }, ok: true, rowCount: 0 })))
vi.mock("@/lib/insights/mfl-player-prices-default", () => ({ fetchMflPlayerPricesDefault: mflPrices }))
// 2026-12-26: a fourth hourly row, the MFL price ladders (not a board; readPlayerComps reads it).
const mflComps = vi.hoisted(() => vi.fn(async () => ({ payload: { comps: { all: [], fresh: [], nonFresh: [], freshByAge: [] }, days: 30, fetchedAt: "2026-12-26T00:00:00Z" }, ok: true, rowCount: 0 })))
vi.mock("@/lib/flow-items/player-comps-default", () => ({ fetchMflPlayerCompsDefault: mflComps }))

import { POST } from "@/app/api/cron/refresh-insights-cache/route"
import { freshMsFor, BOARD_CACHE_FRESH_MS, WARM_BOARDS } from "@/lib/insights/board-cache"

const req = () => ({ headers: { get: (k: string) => (k.toLowerCase() === "authorization" ? "Bearer t" : null) } }) as any
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "t"
  upserts.length = 0
  rpcCalls.length = 0
  paniniBoards.mockClear()
  tradeIn.mockClear()
  mflPrices.mockClear()
  mflComps.mockClear()
})

describe("the hourly panini-boards warm", () => {
  it("is SKIPPED while its snapshot is younger than the interval", async () => {
    state.ages = [
      { board_key: "panini-boards", refreshed_at: minsAgo(20) },
      { board_key: "trade-in", refreshed_at: minsAgo(20) },
      { board_key: "mfl-player-prices", refreshed_at: minsAgo(20) },
      { board_key: "mfl-player-comps", refreshed_at: minsAgo(20) },
    ]
    const body = await (await POST(req())).json()
    expect(paniniBoards).not.toHaveBeenCalled()
    expect(tradeIn).not.toHaveBeenCalled()
    expect(mflPrices).not.toHaveBeenCalled()
    expect(mflComps).not.toHaveBeenCalled()
    expect(upserts.map((u) => u.board_key)).not.toContain("panini-boards")
    expect(upserts.map((u) => u.board_key)).not.toContain("trade-in")
    expect([...rpcCalls[0].args.p_extra.skipped_not_due].sort()).toEqual(["mfl-player-comps", "mfl-player-prices", "panini-boards", "trade-in"])
    // The other boards still warm every tick.
    // Derived from the registry, not a literal, so a new every-tick board is not a re-pin (2026-10-10).
    expect(body.warmed).toBe(WARM_BOARDS.filter((b) => !b.warmEveryMs).length)
  })

  it("is WARMED once the interval has passed", async () => {
    state.ages = [
      { board_key: "panini-boards", refreshed_at: minsAgo(59) },
      { board_key: "trade-in", refreshed_at: minsAgo(20) },
      { board_key: "mfl-player-prices", refreshed_at: minsAgo(20) },
      { board_key: "mfl-player-comps", refreshed_at: minsAgo(20) },
    ]
    await POST(req())
    expect(paniniBoards).toHaveBeenCalledTimes(1)
    expect(upserts.map((u) => u.board_key)).toContain("panini-boards")
    // Each hourly board is judged on its OWN age: the other two, 20 minutes old, are still not due.
    expect(tradeIn).not.toHaveBeenCalled()
    expect(mflPrices).not.toHaveBeenCalled()
    expect(mflComps).not.toHaveBeenCalled()
  })

  it("is WARMED when its age is UNKNOWN — never skipped on missing evidence", async () => {
    state.ages = null
    await POST(req())
    expect(paniniBoards).toHaveBeenCalledTimes(1)
    expect(tradeIn).toHaveBeenCalledTimes(1)
    expect(mflPrices).toHaveBeenCalledTimes(1)
    expect(mflComps).toHaveBeenCalledTimes(1)
  })

  it("the reader's freshness window covers the interval; every other board keeps the 10-minute window", () => {
    const every = WARM_BOARDS.find((b) => b.key === "panini-boards")?.warmEveryMs ?? 0
    expect(every).toBeGreaterThan(0)
    expect(freshMsFor("panini-boards")).toBeGreaterThan(every)
    for (const b of WARM_BOARDS.filter((w) => !w.warmEveryMs)) {
      expect(freshMsFor(b.key)).toBe(BOARD_CACHE_FRESH_MS)
    }
  })
})
