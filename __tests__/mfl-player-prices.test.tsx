// @vitest-environment jsdom
// MFL Player Prices (2026-12-24): the comparison is like for like, a thin cell has no price, and a part that was not
// read is never drawn as "too few sales" (nor the other way round).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import type { AgeCompRow, CompRow, MflDailyRow } from "@/lib/flow-items/read"

// 2026-12-26: `comps` stands for readPlayerCompsLive (the database). `storedFirst` stands for readPlayerComps, which
// may answer from the stored hourly ladders: this board stamps a read time, so it must never call it.
const h = vi.hoisted(() => ({ comps: vi.fn(), storedFirst: vi.fn(), ages: vi.fn(), daily: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/flow-items/read", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/read")>()), readPlayerCompsLive: h.comps, readPlayerComps: h.storedFirst, readMflAgeMultipliers: h.ages, readMflDailyActivity: h.daily }))

import { ageEffects, fetchMflPlayerPrices, pulledByAge, pulledPremiums, unreadParts } from "@/lib/insights/mfl-player-prices"
import MflPlayerPricesBoard, { shortUsd, times } from "@/components/item-collection/MflPlayerPrices"
import { GET } from "@/app/api/public/insights/mfl-player-prices/route"

const NOW = Date.parse("2026-12-24T20:00:00Z")
const comp = (overall: number, position_group: string | null, sales: number, median_usd: number): CompRow => ({ overall, position_group, sales, median_usd, p25_usd: 0, p75_usd: 0, p10_usd: 0, p90_usd: 0, mean_usd: 0, last_sale_at: "2026-12-20T00:00:00Z" })
const age = (overall: number, age_band: number, sales: number, median_usd: number): AgeCompRow => ({ ...comp(overall, null, sales, median_usd), age_band }) as unknown as AgeCompRow
const fresh = [comp(70, "DEF", 10, 30), comp(71, "MID", 10, 20), comp(72, "FWD", 10, 25), comp(73, "GK", 4, 900), comp(60, "MID", 9, 6)]
const other = [comp(70, "DEF", 90, 6), comp(71, "MID", 40, 4), comp(72, "FWD", 30, 5), comp(73, "GK", 40, 5), comp(60, "MID", 50, 1)]
const daily: MflDailyRow[] = Array.from({ length: 30 }, (_, i) => {
  const day = new Date(Date.parse("2026-11-25T12:00:00Z") + i * 86_400_000).toISOString().slice(0, 10)
  return { day, player_usd: 1, club_usd: 0, pack_resale_usd: 0, pack_primary_usd: 0, sales: day > "2026-12-08" && day < "2026-12-18" ? 500 : 70, buyers: 1, openings: 0, openers: 0 }
})
const mult = [{ age_band: 5, sales: 3452, multiplier: 0.5 }, { age_band: 1, sales: 279, multiplier: 3.333 }, { age_band: 2, sales: 19, multiplier: 2 }, { age_band: 3, sales: 0, multiplier: null }]

// Unmount before the DOM goes away: React work left queued threw "window is not defined" after the last test (CI, 12-24).
afterEach(cleanup)
beforeEach(() => {
  h.comps.mockResolvedValue({ ok: true, value: { all: [], fresh, nonFresh: other, freshByAge: [age(70, 1, 5, 60), age(70, 3, 19, 21), age(70, 4, 4, 9), age(83, 3, 5, 155)] } })
  h.ages.mockResolvedValue({ ok: true, value: mult })
  h.daily.mockResolvedValue({ ok: true, value: daily })
})

describe("the numbers", () => {
  it("compares pulled with the rest at the same mix of ratings and positions; thin pairs and thin rating groups are left out", () => {
    const r = pulledPremiums(fresh, other)
    // weights 100 / 50 / 40 on BOTH sides; the 4-sale $900 pair is not used; 55–64 has one pair, so no row
    expect(r).toEqual([{ tier: "65–74", pairs: 3, pulled_usd: 26.32, pulled_sales: 30, other_usd: 5.26, other_sales: 160, ratio: 5 }])
  })
  it("a rating + age price needs 5 sales; highest rating first", () => {
    const r = pulledByAge([age(70, 1, 5, 60), age(70, 4, 4, 9), age(83, 3, 5, 155), age(50, 2, 1, 3)])
    expect(r.map((x) => x.overall)).toEqual([83, 70])
    expect(r[1].cells).toEqual([{ sales: 5, median_usd: 60 }, null, null, null, null])
  })
  it("an age band without enough sales is absent, not ×1", () => {
    expect(ageEffects(mult)).toEqual([{ age: "22 or under", sales: 279, ratio: 3.33 }, { age: "32 or over", sales: 3452, ratio: 0.5 }])
  })
  it("prices and ratios read short", () => {
    expect([shortUsd(60.5), shortUsd(5.5), shortUsd(1), shortUsd(1234.4)]).toEqual(["$61", "$5.50", "$1", "$1,234"])
    expect([times(3.33), times(1), times(0.91)]).toEqual(["3.3×", "1.0×", "0.91×"])
  })
})

describe("the read", () => {
  it("reads the ladders from the database, never through the reader that may answer from the stored hourly copy", async () => {
    h.storedFirst.mockClear()
    h.comps.mockClear()
    await fetchMflPlayerPrices(NOW)
    expect(h.comps).toHaveBeenCalledTimes(1)
    // The 30-day window, from the database. 2026-12-27: the refresh job may pass a longer wait for the
    // ladders as a third argument; a caller that names none (a page, this call) passes none on.
    expect(h.comps.mock.calls[0][0]).toBe(30)
    expect(h.comps.mock.calls[0][2]).toEqual({ timeoutMs: undefined })
    expect(h.storedFirst).not.toHaveBeenCalled()
  })

  it("reads every part, with the transfer window's pace", async () => {
    const p = await fetchMflPlayerPrices(NOW)
    expect(unreadParts(p)).toEqual([])
    expect(p.pace).toMatchObject({ open: 500, closed: 70, reopens: "2026-12-30" })
  })
  it("a failed age ladder is that part's null, not an empty table; the rest stands", async () => {
    h.comps.mockResolvedValue({ ok: true, value: { all: [], fresh, nonFresh: other, freshByAge: [] } })
    const p = await fetchMflPlayerPrices(NOW)
    expect(p.pulled_by_age).toBeNull()
    expect(p.pulled_vs_others).toHaveLength(1)
    expect(unreadParts(p)).toEqual(["prices by rating and age"])
  })
  it("nothing read at all is an outage", async () => {
    for (const f of [h.comps, h.ages, h.daily]) f.mockResolvedValue({ ok: false, error: "statement timeout" })
    await expect(fetchMflPlayerPrices(NOW)).rejects.toThrow("statement timeout")
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
  })
  it("the JSON names what was not read and keeps a partial answer only briefly", async () => {
    expect((await GET()).headers.get("Cache-Control")).toContain("s-maxage=300")
    h.ages.mockResolvedValue({ ok: false, error: "x" })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=30")
    expect(await res.json()).toMatchObject({ meta: { not_read: ["what age does to a price"] }, age_effect: null })
  })
})

describe("the board", () => {
  it("draws the tables, leaves out an age column nobody fills, and says when the window reopens", async () => {
    const { container } = render(<MflPlayerPricesBoard data={await fetchMflPlayerPrices(NOW)} now={NOW} />)
    expect(screen.getByRole("columnheader", { name: "18 or under" })).toBeTruthy()
    expect(screen.queryByRole("columnheader", { name: "28 or over" })).toBeNull()
    expect(container.querySelector('[data-panel="just-pulled"]')!.textContent).toContain("5.0×")
    expect(container.querySelector('[data-panel="age"]')!.textContent).toContain("Season 20 starts Jan 19.")
    expect(container.querySelector('[data-fact="window-pace"]')!.textContent).toContain("It reopens Dec 30.")
    expect(container.querySelector('[data-state="not-read"], [data-state="too-few"]')).toBeNull()
  })
  it("not read, too few sales, and no closed spell to compare are three different answers", async () => {
    const base = await fetchMflPlayerPrices(NOW)
    const { container } = render(<MflPlayerPricesBoard data={{ ...base, pulled_vs_others: null, pulled_by_age: [], pace: null, pace_read: true }} now={NOW} />)
    expect(container.querySelector('[data-panel="just-pulled"] [data-state="not-read"]')).toBeTruthy()
    expect(container.querySelector('[data-panel="rating-and-age"] [data-state="too-few"]')).toBeTruthy()
    expect(container.querySelector('[data-panel="window"]')).toBeNull()
  })
})
