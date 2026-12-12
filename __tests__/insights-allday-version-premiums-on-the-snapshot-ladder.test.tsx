// @vitest-environment jsdom
// 2026-12-12 — /insights/allday-version-premiums moved onto the board-cache ladder after its hourly regeneration
// overran the 8 s budget at 11:28 AM PT 12-12 ("[insights/All Day version premiums] initial fetch … read exceeded
// 8000ms"; the read is 3.5 s mean, 15.9 s worst). Pinned: the builder caches only a read that returned and keeps a
// failed read as rows:null (never an empty board); the page reads the ladder under its own key, the cron warms it,
// and each ladder source renders honestly — a served board under its OWN age (never the render clock), a failed
// read as "couldn't load" with no stamp, never as "no version qualifies".

import { describe, it, expect, beforeEach, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const db = vi.hoisted(() => ({ calls: [] as any[], data: [] as unknown, error: null as null | { message: string } }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (name: string, args: unknown) => {
      db.calls.push({ name, args })
      return { data: db.error ? null : db.data, error: db.error }
    },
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

import { fetchAllDayVersionPremiumsDefault } from "@/lib/insights/allday-version-premiums-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import { toAllDayVersionPremiumRow } from "@/lib/insights/allday-version-premiums"
import AllDayVersionPremiumsPage from "@/app/insights/allday-version-premiums/page"

const RAW = {
  edition_id: "e1", external_id: "4672", player_name: "Zebulon Testplayer", team_name: "Buffalo Bills",
  set_name: "Wideout Wonders (Parallel)", tier: "RARE", circulation: 25, thumbnail_url: null,
  version_sales: 4, version_median_usd: "31.00", widest_edition_id: "e0", widest_external_id: "4670",
  widest_tier: "RARE", widest_circulation: 299, widest_sales: 9, widest_median_usd: "1.00", premium_mult: "31.00",
}
const ROW = toAllDayVersionPremiumRow(RAW)

async function page(): Promise<string> {
  return renderToStaticMarkup(await AllDayVersionPremiumsPage())
}

beforeEach(() => {
  db.calls = []
  db.data = []
  db.error = null
  ladder.keys = []
  ladder.result = null
})

describe("fetchAllDayVersionPremiumsDefault", () => {
  it("reads the board (180 days, 3 sales each side) and stamps when it asked", async () => {
    db.data = [RAW]
    const r = await fetchAllDayVersionPremiumsDefault()
    expect(db.calls[0]).toEqual({ name: "get_allday_version_premiums", args: { p_days: 180, p_min_sales: 3 } })
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.rows).toHaveLength(1)
    expect(Array.isArray(r.payload.summary)).toBe(true)
    expect(typeof r.payload.fetchedAt).toBe("string")
  })
  it("a read that returned nothing is ok and cached as genuinely empty", async () => {
    const r = await fetchAllDayVersionPremiumsDefault()
    expect(r.ok).toBe(true)
    expect(r.payload.rows).toEqual([])
  })
  it("a failed read is not ok, keeps rows null (never an empty board) and carries no stamp", async () => {
    db.error = { message: "canceling statement due to statement timeout" }
    const r = await fetchAllDayVersionPremiumsDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.rowCount).toBeNull()
    expect(r.error).toContain("statement timeout")
  })
})

describe("wiring", () => {
  it("the page reads the ladder under its own key, and the cron warms that key", async () => {
    ladder.result = { payload: { rows: [ROW], summary: [], fetchedAt: "2026-12-12T15:00:00Z" }, source: "fresh-cache" }
    await page()
    expect(ladder.keys).toEqual(["allday-version-premiums"])
    expect(WARM_BOARDS.map((w) => w.key)).toContain("allday-version-premiums")
  })
})

describe("the page, per ladder source", () => {
  it("a served snapshot renders the board under the snapshot's own age, with no notice", async () => {
    ladder.result = { payload: { rows: [ROW], summary: [], fetchedAt: "2026-12-12T15:00:00Z" }, source: "fresh-cache" }
    const html = await page()
    expect(html).toContain("Zebulon Testplayer")
    expect(html).toContain("/nfl-all-day/edition/4672")
    expect(html).not.toMatch(/could not be loaded|Couldn’t load/i)
    expect(html).toContain('dateTime="2026-12-12T15:00:00.000Z"')
  })
  it("a last-good (stale) snapshot is served under ITS fetchedAt, not the render clock", async () => {
    ladder.result = { payload: { rows: [ROW], summary: [], fetchedAt: "2026-12-12T09:30:00Z", meta: { cache_stale: true } }, source: "stale-cache" }
    const html = await page()
    expect(html).toContain("Zebulon Testplayer")
    expect(html).toContain('dateTime="2026-12-12T09:30:00.000Z"')
  })
  it("live-degraded with nothing cached (a timed-out live read hands back {}) is unknown, never an empty board", async () => {
    ladder.result = { payload: {}, source: "live-degraded" }
    const html = await page()
    expect(html).toMatch(/could not be loaded|Couldn’t load/i)
    expect(html).not.toMatch(/No version qualifies/i)
    expect(html).not.toContain("dateTime=")
  })
  it("a failed live read with nothing cached (rows null) is the same", async () => {
    ladder.result = { payload: { rows: null, summary: null, fetchedAt: null }, source: "live-degraded" }
    const html = await page()
    expect(html).toMatch(/could not be loaded|Couldn’t load/i)
    expect(html).not.toMatch(/No version qualifies/i)
    expect(html).not.toContain("dateTime=")
  })
})
