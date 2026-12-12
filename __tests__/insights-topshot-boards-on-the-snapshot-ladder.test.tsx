// @vitest-environment jsdom
// 2026-12-12 — three Top Shot boards moved onto the board-cache ladder after each overran the 8 s live budget
// once in the week to 12-12 (Vercel "initial fetch" logs): /insights/rookie-board (12-11 4:02 AM PT),
// /insights/serial-premiums (12-10 6:02 PM PT) and /insights/underpriced-serials (12-10 10:46 AM PT).
// Pinned, per board: the builder reads the page's default view, caches only a read that returned and keeps a
// failed read as rows:null (never an empty board); the page reads the ladder under its OWN key, the cron warms
// that key, and each ladder source renders honestly — a served board under its own age (never the render
// clock), a failed read as unknown with no stamp. Underpriced serials adds a second read (listings seen-at)
// whose failure must not fail the board, and must not be dated by it either.

import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const lib = vi.hoisted(() => ({
  calls: {} as Record<string, unknown[]>,
  rows: {} as Record<string, unknown[] | undefined>,
  err: {} as Record<string, unknown>,
  seen: "2026-12-12T18:00:00Z" as string | null,
}))
function call(name: string, opts: unknown) {
  ;(lib.calls[name] ??= []).push(opts)
  if (lib.err[name]) throw lib.err[name]
  return lib.rows[name] ?? []
}
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/rookie-edition-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/rookie-edition-board")>()),
  fetchRookieEditionBoard: async (_db: unknown, opts: unknown) => call("rookie", opts),
}))
vi.mock("@/lib/serial-premiums-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/serial-premiums-board")>()),
  fetchSerialPremiums: async (_db: unknown, opts: unknown) => call("serial", opts),
}))
vi.mock("@/lib/underpriced-serials-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/underpriced-serials-board")>()),
  fetchUnderpricedSerials: async (_db: unknown, opts: unknown) => call("underpriced", opts),
  fetchUnderpricedListingsSeenAt: async () => {
    if (lib.err.seen) throw lib.err.seen
    return lib.seen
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

import { normalizeRow } from "@/lib/rookie-edition-board"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import { fetchRookieEditionBoardDefault } from "@/lib/insights/rookie-edition-board-default"
import { fetchSerialPremiumsDefault } from "@/lib/insights/serial-premiums-default"
import { fetchUnderpricedSerialsDefault } from "@/lib/insights/underpriced-serials-default"
import RookieBoardPage from "@/app/insights/rookie-board/page"
import SerialPremiumsPage from "@/app/insights/serial-premiums/page"
import UnderpricedSerialsPage from "@/app/insights/underpriced-serials/page"

const rookieRow = normalizeRow({
  player_name: "Zebulon Rookieplayer", rookie_class: "2025", set_name: "Rookie Debut", tier: "COMMON", parallel_id: 0,
  parallel_name: "Standard", external_id: "241:8449", circulation_count: 500, fmv_usd: 100,
  has_full_economics: true, series_number: 8,
})
const serialRow = {
  edition_id: "e-ts", external_id: "3:45", player_name: "Zebulon Serialplayer", set_name: "Base Set", tier: "RARE",
  circulation_count: 1000, thumbnail_url: null, moment_id: "777001", nft_id: "777001",
  edition_median_usd: 10, premium_multiple: 55, edition_sales_180d: 40, is_conflated: false,
  headline_serial: 1, headline_last_sale_usd: 550, headline_sold_at: "2026-12-01T15:21:43Z",
}
const underpricedRow = {
  edition_id: "ed-1", external_id: "3:45", edition_key: "3:45", player_name: "Zebulon Underpricedplayer",
  set_name: "Base Set", tier: "LEGENDARY", circulation_count: 499, thumbnail_url: null, nft_id: "111",
  serial_number: 1, kind: "first", ask_usd: 80, serial_fmv_usd: 200, edition_fmv_usd: 150,
  confidence: "HIGH", discount_pct: 60, discount_usd: 120, estimate_quality: "tight",
  listing_url: "https://x", listed_at: "2026-12-01T00:00:00Z", last_seen_at: "2026-12-12T18:00:00Z",
}

beforeEach(() => {
  lib.calls = {}
  lib.rows = {}
  lib.err = {}
  lib.seen = "2026-12-12T18:00:00Z"
  ladder.keys = []
  ladder.result = null
})

const BOARDS = [
  {
    key: "rookie-edition-board",
    lib: "rookie",
    fetch: fetchRookieEditionBoardDefault,
    page: RookieBoardPage,
    view: { mode: "board", tier: null, parallelId: null, player: null, set: null, sort: "fmv", limit: 1000 },
    row: rookieRow,
    name: "Zebulon Rookieplayer",
  },
  {
    key: "serial-premiums",
    lib: "serial",
    fetch: fetchSerialPremiumsDefault,
    page: SerialPremiumsPage,
    view: { mode: "no1", tier: null, windowDays: 90, minPremium: 5, sort: "premium", limit: 100 },
    row: serialRow,
    name: "Zebulon Serialplayer",
  },
  {
    key: "underpriced-serials",
    lib: "underpriced",
    fetch: fetchUnderpricedSerialsDefault,
    page: UnderpricedSerialsPage,
    view: { headline: "all", tier: null, quality: "all", minDiscount: 0, sort: "discount", limit: 100 },
    row: underpricedRow,
    name: "Zebulon Underpricedplayer",
  },
] as const

async function render(page: () => Promise<React.ReactElement>): Promise<string> {
  return renderToStaticMarkup(await page())
}

describe.each(BOARDS)("$key", (b) => {
  it("the builder reads the page's default view and stamps when it asked", async () => {
    lib.rows[b.lib] = [b.row]
    const r = await b.fetch()
    expect(lib.calls[b.lib]?.[0]).toEqual(b.view)
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.rows).toHaveLength(1)
    expect(typeof r.payload.fetchedAt).toBe("string")
  })
  it("a read that returned nothing is ok and cached as genuinely empty", async () => {
    const r = await b.fetch()
    expect(r.ok).toBe(true)
    expect(r.payload.rows).toEqual([])
  })
  it("a thrown read is not ok, keeps rows null (never an empty board) and carries no stamp", async () => {
    lib.err[b.lib] = new Error("canceling statement due to statement timeout")
    const r = await b.fetch()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.rowCount).toBeNull()
    expect(r.error).toContain("statement timeout")
  })
  it("the page reads the ladder under its own key, and the cron warms that key", async () => {
    ladder.result = { payload: { rows: [b.row], fetchedAt: "2026-12-12T15:00:00Z" }, source: "fresh-cache" }
    await render(b.page)
    expect(ladder.keys).toEqual([b.key])
    expect(WARM_BOARDS.map((w) => w.key)).toContain(b.key)
  })
  it("a served snapshot renders the board under the snapshot's own age, with no notice", async () => {
    ladder.result = { payload: { rows: [b.row], fetchedAt: "2026-12-12T15:00:00Z", meta: { cache_stale: false } }, source: "fresh-cache" }
    const html = await render(b.page)
    expect(html).toContain(b.name)
    expect(html).not.toMatch(/could not be loaded/i)
    expect(html).toContain('dateTime="2026-12-12T15:00:00.000Z"')
  })
  it("a last-good (stale) snapshot is served under ITS fetchedAt, not the render clock", async () => {
    ladder.result = { payload: { rows: [b.row], fetchedAt: "2026-12-12T09:30:00Z", meta: { cache_stale: true } }, source: "stale-cache" }
    const html = await render(b.page)
    expect(html).toContain(b.name)
    expect(html).toContain('dateTime="2026-12-12T09:30:00.000Z"')
  })
  it("live-degraded with nothing cached (a timed-out live read hands back {}) is unknown, never an empty board", async () => {
    ladder.result = { payload: {}, source: "live-degraded" }
    const html = await render(b.page)
    expect(html).toMatch(/could not be loaded/i)
    expect(html).not.toContain(b.name)
    expect(html).not.toContain('dateTime="2026')
  })
  it("a failed live read with nothing cached (rows null) is the same", async () => {
    ladder.result = { payload: { rows: null, fetchedAt: null }, source: "live-degraded" }
    const html = await render(b.page)
    expect(html).toMatch(/could not be loaded/i)
    expect(html).not.toContain('dateTime="2026')
  })
})

describe("underpriced serials: the listings seen-at is its own read", () => {
  it("a failed seen-at read does NOT fail the board, and is carried as unknown (null)", async () => {
    lib.rows.underpriced = [underpricedRow]
    lib.err.seen = new Error("seen-at timeout")
    const r = await fetchUnderpricedSerialsDefault()
    expect(r.ok).toBe(true)
    expect(r.payload.rows).toHaveLength(1)
    expect(r.payload.listingsSeenAt).toBeNull()
  })
  it("a failed board read keeps a seen-at that DID return (it dates the listings, not the board)", async () => {
    lib.err.underpriced = new Error("board timeout")
    const r = await fetchUnderpricedSerialsDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
    expect(r.payload.listingsSeenAt).toBe("2026-12-12T18:00:00Z")
  })
  it("the page hands the snapshot's seen-at to the client, and nothing when the snapshot has none", async () => {
    ladder.result = { payload: { rows: [], fetchedAt: "2026-12-12T15:00:00Z", listingsSeenAt: null }, source: "fresh-cache" }
    const withNull = await render(UnderpricedSerialsPage)
    ladder.result = { payload: { rows: [], fetchedAt: "2026-12-12T15:00:00Z", listingsSeenAt: "2026-12-12T18:00:00Z" }, source: "fresh-cache" }
    const withSeen = await render(UnderpricedSerialsPage)
    expect(withNull).not.toBe(withSeen)
  })
})
