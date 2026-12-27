// @vitest-environment jsdom
// 2026-12-26: /insights/mfl-player-prices moved onto the board-cache ladder after the 11:08 AM PT production
// build served it with "prices by rating and age" unread (post-deploy board-census, red). The page ran its
// three MFL ladders live under the 8 s board budget on every regeneration.
// Pinned: the builder stores only a read where EVERY part came back (a partial read keeps what it read, but
// is never stored and never stamped), the board is warmed hourly with the page's own builder, the page reads
// the stored copy first, and each ladder outcome is drawn honestly: a stored board under its OWN time, a
// part that was not read named as not read (never "too few sales"), nothing read as no board at all.

import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { stripComments } from "../scripts/lib/strip-comments.mjs"
import type { AgeCompRow, CompRow, MflDailyRow } from "@/lib/flow-items/read"

// 2026-12-26: `comps` stands for readPlayerCompsLive (the database). `storedFirst` stands for readPlayerComps, which
// may answer from the stored hourly ladders: this board stamps a read time, so it must never call it.
const h = vi.hoisted(() => ({ comps: vi.fn(), storedFirst: vi.fn(), ages: vi.fn(), daily: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/flow-items/read", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/read")>()), readPlayerCompsLive: h.comps, readPlayerComps: h.storedFirst, readMflAgeMultipliers: h.ages, readMflDailyActivity: h.daily }))

const ladder = vi.hoisted(() => ({ calls: [] as unknown[][], result: null as null | { payload: Record<string, unknown>; source: string } }))
vi.mock("@/lib/insights/board-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/insights/board-cache")>()),
  readBoardOrLive: async (...args: unknown[]) => {
    ladder.calls.push(args)
    return ladder.result
  },
}))

import { fetchMflPlayerPricesDefault } from "@/lib/insights/mfl-player-prices-default"
import { fetchMflPlayerPrices, type MflPlayerPrices } from "@/lib/insights/mfl-player-prices"
import { WARM_BOARDS, freshMsFor, BOARD_SNAPSHOT_STALE_CEILING_MS } from "@/lib/insights/board-cache"
import MflPlayerPricesPage from "@/app/insights/mfl-player-prices/page"

const comp = (overall: number, position_group: string | null, sales: number, median_usd: number): CompRow => ({ overall, position_group, sales, median_usd, p25_usd: 0, p75_usd: 0, p10_usd: 0, p90_usd: 0, mean_usd: 0, last_sale_at: "2026-12-20T00:00:00Z" })
const age = (overall: number, age_band: number, sales: number, median_usd: number): AgeCompRow => ({ ...comp(overall, null, sales, median_usd), age_band }) as unknown as AgeCompRow
const fresh = [comp(70, "DEF", 10, 30), comp(71, "MID", 10, 20), comp(72, "FWD", 10, 25)]
const other = [comp(70, "DEF", 90, 6), comp(71, "MID", 40, 4), comp(72, "FWD", 30, 5)]
const daily: MflDailyRow[] = Array.from({ length: 30 }, (_, i) => {
  const day = new Date(Date.parse("2026-11-25T12:00:00Z") + i * 86_400_000).toISOString().slice(0, 10)
  return { day, player_usd: 1, club_usd: 0, pack_resale_usd: 0, pack_primary_usd: 0, sales: 70, buyers: 1, openings: 0, openers: 0 }
})
const mult = [{ age_band: 5, sales: 3452, multiplier: 0.5 }, { age_band: 1, sales: 279, multiplier: 3.333 }]

beforeEach(() => {
  h.comps.mockResolvedValue({ ok: true, value: { all: [], fresh, nonFresh: other, freshByAge: [age(70, 1, 5, 60), age(83, 3, 5, 155)] } })
  h.ages.mockResolvedValue({ ok: true, value: mult })
  h.daily.mockResolvedValue({ ok: true, value: daily })
  ladder.calls = []
  ladder.result = null
})

describe("fetchMflPlayerPricesDefault", () => {
  it("every part read: ok, counted, and stamped with when it was asked", async () => {
    const before = Date.now()
    const r = await fetchMflPlayerPricesDefault()
    expect(r.ok).toBe(true)
    expect(r.error).toBeUndefined()
    // 1 rating group + 2 rating rows + 2 age bands
    expect(r.rowCount).toBe(5)
    expect(r.payload.prices?.pulled_vs_others).toHaveLength(1)
    const at = Date.parse(r.payload.fetchedAt ?? "")
    expect(at).toBeGreaterThanOrEqual(before - 1)
    expect(at).toBeLessThanOrEqual(Date.now())
  })

  it("every part read with too few sales is still a complete read: ok, zero rows, stamped", async () => {
    h.comps.mockResolvedValue({ ok: true, value: { all: [], fresh: [], nonFresh: [], freshByAge: [age(50, 1, 1, 3)] } })
    h.ages.mockResolvedValue({ ok: true, value: [] })
    const r = await fetchMflPlayerPricesDefault()
    expect(r).toMatchObject({ ok: true, rowCount: 0 })
    expect(r.payload.fetchedAt).not.toBeNull()
    expect(r.payload.prices?.pulled_vs_others).toEqual([])
  })

  for (const [name, breakIt, part] of [
    ["the age ladder", () => h.comps.mockResolvedValue({ ok: true, value: { all: [], fresh, nonFresh: other, freshByAge: [] } }), "prices by rating and age"],
    ["the age multipliers", () => h.ages.mockResolvedValue({ ok: false, error: "statement timeout" }), "what age does to a price"],
    ["the daily activity", () => h.daily.mockResolvedValue({ ok: false, error: "statement timeout" }), "sales a day"],
    ["both comp ladders", () => h.comps.mockResolvedValue({ ok: false, error: "statement timeout" }), "pulled Players against the rest"],
  ] as const) {
    it(`${name} not read: not ok (so never stored), no row count, no read time, the part named, the rest kept`, async () => {
      breakIt()
      const r = await fetchMflPlayerPricesDefault()
      expect(r.ok).toBe(false)
      expect(r.rowCount).toBeNull()
      expect(r.payload.fetchedAt).toBeNull()
      expect(r.error).toContain(part)
      // What WAS read travels with it, for the one case with no stored copy to fall back to.
      expect(r.payload.prices).not.toBeNull()
    })
  }

  it("nothing read at all: not ok, no prices object, the reason kept for the cron's row", async () => {
    for (const f of [h.comps, h.ages, h.daily]) f.mockResolvedValue({ ok: false, error: "canceling statement due to statement timeout" })
    const r = await fetchMflPlayerPricesDefault()
    expect(r).toMatchObject({ ok: false, rowCount: null })
    expect(r.payload).toEqual({ prices: null, fetchedAt: null })
    expect(r.error).toContain("statement timeout")
  })
})

describe("the wiring", () => {
  const src = (...p: string[]) => stripComments(readFileSync(join(process.cwd(), ...p), "utf8"))

  it("the cron warms the board hourly, with the page's own builder", () => {
    const entry = WARM_BOARDS.find((b) => b.key === "mfl-player-prices")
    expect(entry, "mfl-player-prices must be in WARM_BOARDS").toBeTruthy()
    expect(entry?.warmEveryMs).toBe(60 * 60 * 1000)
    // The page reads the stored copy FIRST, so the copy must stay fresh from one warm to the next,
    // and a healthy hourly board must sit well inside the stale-board alarm's ceiling.
    expect(freshMsFor("mfl-player-prices")).toBeGreaterThan(60 * 60 * 1000)
    expect(freshMsFor("mfl-player-prices")).toBeLessThan(BOARD_SNAPSHOT_STALE_CEILING_MS)
    const cron = src("app", "api", "cron", "refresh-insights-cache", "route.ts")
    // 2026-12-27: the job passes its own longer wait for the ladders (__tests__/mfl-ladders-job-wait.test.ts
    // pins the argument); what this case holds is WHICH builder the key is warmed with.
    expect(cron).toMatch(/"mfl-player-prices":\s*\(\)\s*=>\s*fetchMflPlayerPricesDefault\(/)
  })

  it("the page reads through the ladder, stored copy first, and no longer runs the ladders itself", async () => {
    ladder.result = { payload: { prices: await fetchMflPlayerPrices(), fetchedAt: "2026-12-26T19:00:00Z" }, source: "fresh-cache" }
    await MflPlayerPricesPage()
    expect(ladder.calls).toHaveLength(1)
    expect(ladder.calls[0][0]).toBe("mfl-player-prices")
    // Stored copy first: no live-first option, no budget of its own.
    expect(ladder.calls[0]).toHaveLength(2)
    const page = src("app", "insights", "mfl-player-prices", "page.tsx")
    expect(page).toMatch(/readBoardOrLive\("mfl-player-prices",\s*\(\)\s*=>\s*fetchMflPlayerPricesDefault\(\)\)/)
    expect(page).not.toContain("liveFirst")
    // The copy behind the page changes hourly; rebuilding the page more often only buys ISR writes.
    const warmEveryS = (WARM_BOARDS.find((b) => b.key === "mfl-player-prices")?.warmEveryMs ?? 0) / 1000
    expect(Number(/export const revalidate = (\d+)/.exec(page)?.[1])).toBe(warmEveryS)
    // The direct, unladdered read is what served a build with a part missing.
    expect(page).not.toContain("fetchBoardForPage")
    expect(page).not.toContain("fetchMflPlayerPrices(")
  })
})

describe("/insights/mfl-player-prices draws each ladder outcome honestly", () => {
  const page = async () => renderToStaticMarkup(await MflPlayerPricesPage())
  const full = async (): Promise<MflPlayerPrices> => fetchMflPlayerPrices()

  it("a stored copy: the tables, under the copy's OWN read time, and no notice", async () => {
    ladder.result = { payload: { prices: await full(), fetchedAt: "2026-12-26T17:05:00Z", meta: { served_from_cache: true } }, source: "stale-cache" }
    const html = await page()
    expect(html).toContain('data-testid="mfl-player-prices"')
    expect(html).toContain("5.0×")
    expect(html).toContain('dateTime="2026-12-26T17:05:00.000Z"')
    expect(html).toContain("Prices read")
    expect(html).not.toContain("rpc-ins-degraded")
    expect(html).not.toContain('data-state="not-read"')
  })

  it("a live read: the same board under the time it was asked", async () => {
    ladder.result = { payload: { prices: await full(), fetchedAt: "2026-12-26T19:58:00Z" }, source: "live" }
    const html = await page()
    expect(html).toContain('dateTime="2026-12-26T19:58:00.000Z"')
    expect(html).not.toContain("rpc-ins-degraded")
  })

  it("a part not read and no stored copy: the part is named, drawn as not read (never 'too few sales'), the rest shown, and there is no read time", async () => {
    const prices = { ...(await full()), pulled_by_age: null }
    // Even if a time arrives beside a partial board, it is not shown: the board was not fully read.
    ladder.result = { payload: { prices, fetchedAt: "2026-12-26T19:58:00Z" }, source: "live-degraded" }
    const html = await page()
    expect(html).toContain("rpc-ins-degraded")
    expect(html).toContain("prices by rating and age")
    const panel = html.slice(html.indexOf('data-panel="rating-and-age"'), html.indexOf('data-panel="age"'))
    expect(panel).toContain('data-state="not-read"')
    expect(panel).not.toContain('data-state="too-few"')
    expect(html).toContain("5.0×")
    expect(html).not.toContain("Prices read")
    expect(html).not.toContain("<time")
  })

  for (const [name, payload] of [
    ["nothing read and no stored copy (the live read ran out of time)", {}],
    ["nothing read and no stored copy (the live read answered with nothing)", { prices: null, fetchedAt: null }],
  ] as const) {
    it(`${name}: the notice, no board, no price, no 'too few sales', no read time`, async () => {
      ladder.result = { payload: payload as Record<string, unknown>, source: "live-degraded" }
      const errors = vi.spyOn(console, "error").mockImplementation(() => {})
      const html = await page()
      expect(html).toContain("rpc-ins-degraded")
      expect(html).toContain("MFL Player prices")
      expect(html).not.toContain('data-testid="mfl-player-prices"')
      expect(html).not.toContain("Too few sales")
      expect(html).not.toContain("×")
      expect(html).not.toContain("<time")
      // The one outcome with nothing to show is the one that is logged as an error.
      expect(errors.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining("[insights/MFL Player prices] initial fetch")])
      errors.mockRestore()
    })
  }

  it("a board that WAS read does not log an error", async () => {
    ladder.result = { payload: { prices: await full(), fetchedAt: "2026-12-26T19:58:00Z" }, source: "live" }
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    await page()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
})
