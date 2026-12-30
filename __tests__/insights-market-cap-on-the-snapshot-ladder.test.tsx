// @vitest-environment jsdom
// 2026-12-07 — /insights/market-cap moved onto the board-cache ladder after the 5:23 PM PT production
// build baked "1 of 3 sections could not be loaded (Collection market caps)" (board-census).
// Pinned: the builder caches only a read where all three sections returned and keeps a failed section
// as null (never an empty board), and the page renders each ladder source honestly — a served board
// under its own age, a failed section as unknown (named, not "no rows"), the sections that did read
// still shown.

import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const st = vi.hoisted(() => ({
  board: async (_db: unknown, group: string): Promise<unknown> => ({ group, collection: null, rows: [] }),
  split: async (): Promise<unknown> => [],
}))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/insights/market-cap-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/market-cap-board")>()),
  fetchMarketCapBoard: (db: unknown, group: string) => st.board(db, group),
}))
vi.mock("@/lib/insights/topshot-issuer-split", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/topshot-issuer-split")>()),
  fetchTopShotIssuerSplit: () => st.split(),
}))

const ladder = vi.hoisted(() => ({ keys: [] as string[], result: null as null | { payload: Record<string, unknown>; source: string } }))
vi.mock("@/lib/insights/board-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/board-cache")>()),
  readBoardOrLive: async (key: string) => {
    ladder.keys.push(key)
    return ladder.result
  },
}))

import { fetchMarketCapDefault } from "@/lib/insights/market-cap-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import MarketCapPage from "@/app/insights/market-cap/page"

const row = (over: Record<string, unknown> = {}) => ({
  collection_slug: "nba_top_shot",
  group_key: "nba_top_shot",
  group_label: "NBA Top Shot",
  set_name: null,
  tier: null,
  series_num: null,
  series_name: null,
  edition_external_id: null,
  editions: 100,
  editions_supply_known: 100,
  editions_priced: 100,
  minted: 1000,
  burned: 10,
  issuer_held: 5,
  collector_held: 985,
  mcap_usd: 123456789,
  mcap_high_conf_usd: 100000000,
  mcap_minted_usd: 130000000,
  mcap_usd_7d_ago: null, mcap_ask_usd: null,
  ...over,
})
const collections = () => ({ group: "collection", collection: null, rows: [row()] })
const drill = () => ({ group: "player", collection: "nba_top_shot", rows: [row({ group_key: "p1", group_label: "Zebulon Testplayer" })] })

async function page(): Promise<string> {
  return renderToStaticMarkup(await MarketCapPage())
}

beforeEach(() => {
  st.board = async (_db, group) => (group === "collection" ? collections() : drill())
  st.split = async () => []
  ladder.keys = []
  ladder.result = null
})

describe("fetchMarketCapDefault", () => {
  it("three reads that returned are ok, stamped when asked, and counted", async () => {
    const r = await fetchMarketCapDefault()
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(2)
    expect(r.payload.collections?.rows).toHaveLength(1)
    expect(r.payload.drill?.rows).toHaveLength(1)
    expect(r.payload.split).toEqual([])
    expect(r.payload.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(r.error).toBeUndefined()
  })

  it("one section that THREW: not ok (never cached), that section null — not an empty board — the others kept, reason named", async () => {
    st.board = async (_db, group) => {
      if (group === "collection") throw new Error("canceling statement due to statement timeout")
      return drill()
    }
    const r = await fetchMarketCapDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.collections).toBeNull()
    expect(r.payload.drill?.rows).toHaveLength(1)
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.rowCount).toBeNull()
    expect(r.error).toContain("Collection market caps")
    expect(r.error).toContain("statement timeout")
  })

  it("is warmed by the cron on every tick", () => {
    const b = WARM_BOARDS.find((w) => w.key === "market-cap")
    expect(b).toBeTruthy()
    expect(b?.warmEveryMs).toBeUndefined()
  })
})

describe("/insights/market-cap renders each ladder source honestly", () => {
  const full = (fetchedAt: string | undefined = "2026-12-07T23:00:00Z") => ({
    collections: collections(),
    drill: drill(),
    split: [],
    ...(fetchedAt ? { fetchedAt } : {}),
  })

  it("reads through the ladder under the `market-cap` key", async () => {
    ladder.result = { payload: full(), source: "live" }
    await page()
    expect(ladder.keys).toEqual(["market-cap"])
  })

  it("live: the rows, their age, and no notice", async () => {
    ladder.result = { payload: full(), source: "live" }
    const html = await page()
    expect(html).toContain("Zebulon Testplayer")
    expect(html).toContain('dateTime="2026-12-07T23:00:00.000Z"')
    expect(html).not.toContain("rpc-ins-degraded")
  })

  it("stale-cache: the snapshot is served under its OWN age, never the render clock", async () => {
    ladder.result = { payload: full("2026-12-07T17:05:00Z"), source: "stale-cache" }
    const html = await page()
    expect(html).toContain("Zebulon Testplayer")
    expect(html).toContain('dateTime="2026-12-07T17:05:00.000Z"')
    expect(html).not.toContain("rpc-ins-degraded")
  })

  it("live-degraded with one failed section: that section named as unknown, never 'No priced collections yet', the rest still shown, no stamp", async () => {
    ladder.result = { payload: { collections: null, drill: drill(), split: [], fetchedAt: null }, source: "live-degraded" }
    const html = await page()
    expect(html).toContain("rpc-ins-degraded")
    expect(html).toContain("Collection market caps")
    expect(html).not.toContain("No priced collections yet")
    expect(html).toContain("Zebulon Testplayer")
    expect(html).not.toContain("dateTime=")
  })

  it("live-degraded with nothing (a timed-out live read): every section failed, no rows, no stamp", async () => {
    ladder.result = { payload: {}, source: "live-degraded" }
    const html = await page()
    expect(html).toContain("rpc-ins-degraded")
    expect(html).not.toContain("Zebulon Testplayer")
    expect(html).not.toContain("No priced collections yet")
    expect(html).not.toContain("dateTime=")
  })
})
