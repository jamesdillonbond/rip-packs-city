// @vitest-environment jsdom
// 2026-12-09 — /insights/allday-serial-premiums moved onto the board-cache ladder after board-census named it
// on the 4:05 PM PT 12-08 production deploy ("1 of 1 section could not be loaded (Serial premiums)").
// Pinned: the builder reads All Day's default view, caches only a read that returned and keeps a failed read
// as rows:null (never an empty board); the page reads the ladder under its own key, the cron warms it, and
// each ladder source renders honestly — a served board under its OWN age (never the render clock), a failed
// read as unknown with no stamp, never as "no premiums".

import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const lib = vi.hoisted(() => ({ calls: [] as any[], rows: [] as any[], err: null as unknown }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/serial-premiums-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/serial-premiums-board")>()),
  fetchSerialPremiums: async (_db: unknown, opts: unknown) => {
    lib.calls.push(opts)
    if (lib.err) throw lib.err
    return lib.rows
  },
}))

const ladder = vi.hoisted(() => ({ keys: [] as string[], result: null as null | { payload: Record<string, unknown>; source: string } }))
vi.mock("@/lib/insights/board-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/board-cache")>()),
  readBoardOrLive: async (key: string) => {
    ladder.keys.push(key)
    return ladder.result
  },
}))

import { fetchAllDaySerialPremiumsDefault } from "@/lib/insights/allday-serial-premiums-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import AllDaySerialPremiumsPage from "@/app/insights/allday-serial-premiums/page"

const row = {
  edition_id: "e-ad", external_id: "4582", player_name: "Zebulon Testplayer", set_name: "Base", tier: "UNCOMMON",
  circulation_count: 10000, thumbnail_url: "https://media.nflallday.com/x.jpg", moment_id: "564428", nft_id: "564428",
  edition_median_usd: 0.28, premium_multiple: 1964.3, edition_sales_180d: 40, is_conflated: false,
  headline_serial: 1, headline_last_sale_usd: 550, headline_sold_at: "2026-08-10T15:21:43Z",
}

async function page(): Promise<string> {
  return renderToStaticMarkup(await AllDaySerialPremiumsPage())
}

beforeEach(() => {
  lib.calls = []
  lib.rows = []
  lib.err = null
  ladder.keys = []
  ladder.result = null
})

describe("fetchAllDaySerialPremiumsDefault", () => {
  it("reads All Day's default view (#1 mint, 90 days, 5x+, premium desc) and stamps when it asked", async () => {
    lib.rows = [row]
    const r = await fetchAllDaySerialPremiumsDefault()
    expect(lib.calls[0]).toMatchObject({ mode: "no1", collection: "nfl-all-day", tier: null, windowDays: 90, minPremium: 5, sort: "premium", limit: 100 })
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.rows).toHaveLength(1)
    expect(typeof r.payload.fetchedAt).toBe("string")
  })
  it("a read that returned nothing is ok and cached as genuinely empty", async () => {
    const r = await fetchAllDaySerialPremiumsDefault()
    expect(r.ok).toBe(true)
    expect(r.payload.rows).toEqual([])
  })
  it("a thrown read is not ok, keeps rows null (never an empty board) and carries no stamp", async () => {
    lib.err = new Error("canceling statement due to statement timeout")
    const r = await fetchAllDaySerialPremiumsDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.rowCount).toBeNull()
    expect(r.error).toContain("statement timeout")
  })
})

describe("wiring", () => {
  it("the page reads the ladder under its own key, and the cron warms that key", async () => {
    ladder.result = { payload: { rows: [row], fetchedAt: "2026-12-09T15:00:00Z" }, source: "fresh-cache" }
    await page()
    expect(ladder.keys).toEqual(["allday-serial-premiums"])
    expect(WARM_BOARDS.map((w) => w.key)).toContain("allday-serial-premiums")
  })
})

describe("the page, per ladder source", () => {
  it("a served snapshot renders the board under the snapshot's own age, with no notice", async () => {
    ladder.result = { payload: { rows: [row], fetchedAt: "2026-12-09T15:00:00Z", meta: { cache_stale: false } }, source: "fresh-cache" }
    const html = await page()
    expect(html).toContain("Zebulon Testplayer")
    expect(html).toContain("/nfl-all-day/moment/564428")
    expect(html).not.toMatch(/could not be loaded/i)
    expect(html).toContain('dateTime="2026-12-09T15:00:00.000Z"')
  })
  it("a last-good (stale) snapshot is served under ITS fetchedAt, not the render clock", async () => {
    ladder.result = { payload: { rows: [row], fetchedAt: "2026-12-09T09:30:00Z", meta: { cache_stale: true } }, source: "stale-cache" }
    const html = await page()
    expect(html).toContain("Zebulon Testplayer")
    expect(html).toContain('dateTime="2026-12-09T09:30:00.000Z"')
  })
  it("live-degraded with nothing cached (a timed-out live read hands back {}) is unknown, never an empty board", async () => {
    ladder.result = { payload: {}, source: "live-degraded" }
    const html = await page()
    expect(html).toMatch(/could not be loaded/i)
    expect(html).not.toContain("Zebulon Testplayer")
    expect(html).not.toContain("dateTime=")
  })
  it("a failed live read with nothing cached (rows null) is the same", async () => {
    ladder.result = { payload: { rows: null, fetchedAt: null }, source: "live-degraded" }
    const html = await page()
    expect(html).toMatch(/could not be loaded/i)
    expect(html).not.toContain("dateTime=")
  })
})
