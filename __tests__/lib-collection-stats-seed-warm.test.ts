import { describe, it, expect, vi, beforeEach } from "vitest"

// lib/collection-stats/seed-warm.ts (2026-12-26): the job half of the Overview pages' stored first frame.
// Pinned here: WHO is refreshed (from the registry), HOW MANY a tick, and that only a complete read whose
// write landed is ever counted as stored.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { tag: "admin" }, supabase: {} }))

const read = vi.fn()
vi.mock("@/lib/collection-stats/read", () => ({
  normalizeStatsSlug: (s: string) => s.replace(/-/g, "_"),
  readCollectionStats: (...a: unknown[]) => read(...a),
}))

const ages = vi.fn()
const write = vi.fn()
vi.mock("@/lib/collection-stats/seed-store", async (orig) => ({
  ...(await orig<typeof import("@/lib/collection-stats/seed-store")>()),
  readSeedAges: (...a: unknown[]) => ages(...a),
  writeStoredSeed: (...a: unknown[]) => write(...a),
}))

import { COLLECTIONS, publishedCollections } from "@/lib/collections"
import { SEED_REFRESH_EVERY_MS, SEED_REPORTABLE_AGE_MS } from "@/lib/collection-stats/seed-store"
import { SEED_WARM_RPC_TIMEOUT_MS, pickDueSeeds, seedPopulation, seedsPerTick, warmCollectionStatsSeeds } from "@/lib/collection-stats/seed-warm"

const MIN = 60_000
const NOW = Date.parse("2026-12-26T23:30:00Z")
const okStats = (slug: string) => ({ ok: true, stats: { slug, edition_count: 1, recent_sale_failed: false } })

beforeEach(() => {
  read.mockReset()
  ages.mockReset()
  write.mockReset()
  write.mockResolvedValue(null)
})

describe("seedPopulation comes from the registry", () => {
  const pop = seedPopulation()
  it("is every published edition-grain collection with an Overview tab, in the function's slug vocabulary", () => {
    const want = COLLECTIONS.filter((c) => c.published && c.grain !== "item" && c.pages.includes("overview")).map((c) => c.id.replace(/-/g, "_"))
    expect(pop).toEqual(want)
    expect(pop.length).toBeGreaterThanOrEqual(5)
    expect(pop).toContain("nba_top_shot")
    expect(pop).toContain("disney_pinnacle")
    for (const slug of pop) expect(slug).not.toContain("-")
  })
  it("holds no item-grain collection: their Overview never runs this read", () => {
    const item = COLLECTIONS.filter((c) => c.grain === "item").map((c) => c.id.replace(/-/g, "_"))
    expect(item.length).toBeGreaterThan(0)
    for (const slug of item) expect(pop).not.toContain(slug)
  })
  it("the per-tick cap covers the whole population in three of an hour's four ticks", () => {
    expect(seedsPerTick(pop.length) * 3).toBeGreaterThanOrEqual(pop.length)
    expect(seedsPerTick(publishedCollections().length) * 3).toBeGreaterThanOrEqual(publishedCollections().length)
    expect(seedsPerTick(0)).toBe(3)
    expect(seedsPerTick(7)).toBe(3)
    expect(seedsPerTick(10)).toBe(4)
  })
})

describe("pickDueSeeds", () => {
  const pop = ["a", "b", "c", "d", "e"]
  it("ages unknown: everyone is due (never skip on missing evidence), capped per tick", () => {
    expect(pickDueSeeds(pop, null, 3)).toEqual(["a", "b", "c"])
    expect(pickDueSeeds(pop, null, 99)).toEqual(pop)
    // Never-stored rows keep the order they were given (the registry's), not the alphabet's. The fixture is
    // deliberately NOT alphabetical: with ["a", "b", "c"] a name-ordered tie-break passes unseen.
    expect(pickDueSeeds(["zeta", "alpha", "mid"], null, 3)).toEqual(["zeta", "alpha", "mid"])
    expect(pickDueSeeds(["zeta", "alpha", "mid"], new Map(), 2)).toEqual(["zeta", "alpha"])
  })
  it("never-stored rows go first, then the oldest; a row younger than an hour is not due", () => {
    const m = new Map([
      ["a", 30 * MIN],
      ["b", 70 * MIN],
      ["d", 95 * MIN],
      ["e", 59 * MIN],
    ])
    expect(pickDueSeeds(pop, m, 9)).toEqual(["c", "d", "b", "e"])
    expect(pickDueSeeds(pop, m, 2)).toEqual(["c", "d"])
  })
  it("a row stored on the tick an hour ago is due on this one (two minutes of slack, no more)", () => {
    expect(pickDueSeeds(["a"], new Map([["a", SEED_REFRESH_EVERY_MS - 2 * MIN]]), 3)).toEqual(["a"])
    expect(pickDueSeeds(["a"], new Map([["a", SEED_REFRESH_EVERY_MS - 2 * MIN - 1]]), 3)).toEqual([])
  })
  it("a cap of zero picks nothing", () => {
    expect(pickDueSeeds(pop, null, 0)).toEqual([])
  })
})

describe("warmCollectionStatsSeeds", () => {
  const pop = seedPopulation()
  it("first run: nothing stored, the cap's worth is read and written, the rest is deferred and named never stored", async () => {
    ages.mockResolvedValue(new Map())
    read.mockImplementation(async (_c: unknown, slug: string) => okStats(slug))
    const out = await warmCollectionStatsSeeds(NOW)
    const cap = seedsPerTick(pop.length)
    expect(out.attempted).toEqual(pop.slice(0, cap))
    expect(out.stored).toEqual(pop.slice(0, cap))
    expect(out.failed).toEqual([])
    expect(out.deferred).toBe(pop.length - cap)
    expect(out.never_stored).toEqual(pop.slice(cap))
    expect(out.population).toBe(pop.length)
    expect(out.ages_known).toBe(true)
    expect(out.oldest_age_min).toBe(0)
    expect(write).toHaveBeenCalledTimes(cap)
  })
  it("gives the heavy read the job's budget, not the page's, and labels it as this job's", async () => {
    ages.mockResolvedValue(new Map())
    read.mockImplementation(async (_c: unknown, slug: string) => okStats(slug))
    await warmCollectionStatsSeeds(NOW)
    expect(SEED_WARM_RPC_TIMEOUT_MS).toBeGreaterThan(8_000)
    expect(SEED_WARM_RPC_TIMEOUT_MS).toBeLessThanOrEqual(25_000)
    for (const c of read.mock.calls) {
      expect(c[0]).toEqual({ tag: "admin" })
      expect(c[2]).toBe("cron/refresh-insights-cache/collection-stats")
      expect(c[3]).toBe(SEED_WARM_RPC_TIMEOUT_MS)
    }
  })
  it("writes the stats under the slug it read, stamped with a time taken BEFORE the read", async () => {
    ages.mockResolvedValue(new Map(pop.slice(1).map((s) => [s, 5 * MIN])))
    let readStarted = 0
    read.mockImplementation(async (_c: unknown, slug: string) => {
      readStarted = Date.now()
      await new Promise((r) => setTimeout(r, 15))
      return okStats(slug)
    })
    const out = await warmCollectionStatsSeeds(NOW)
    expect(out.attempted).toEqual([pop[0]])
    expect(write).toHaveBeenCalledTimes(1)
    const [slug, readAt, stats] = write.mock.calls[0]
    expect(slug).toBe(pop[0])
    expect(stats).toEqual(okStats(pop[0]).stats)
    expect(Date.parse(readAt as string)).toBeLessThanOrEqual(readStarted)
  })
  it("everything fresh: no read, no write, nothing failed", async () => {
    ages.mockResolvedValue(new Map(pop.map((s) => [s, 10 * MIN])))
    const out = await warmCollectionStatsSeeds(NOW)
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(out).toMatchObject({ attempted: [], stored: [], failed: [], deferred: 0, stale: [], never_stored: [], oldest_age_min: 10 })
  })
  it("a failed read is not written and is named with its cause", async () => {
    ages.mockResolvedValue(new Map(pop.slice(1).map((s) => [s, 5 * MIN])))
    read.mockResolvedValue({ ok: false, kind: "unavailable", error: { code: "RPC_READ_TIMEOUT", message: "read exceeded 20000ms" } })
    const out = await warmCollectionStatsSeeds(NOW)
    expect(write).not.toHaveBeenCalled()
    expect(out.stored).toEqual([])
    expect(out.failed).toEqual([{ slug: pop[0], why: "read failed: RPC_READ_TIMEOUT read exceeded 20000ms" }])
    expect(out.never_stored).toEqual([pop[0]])
  })
  it("an answer with a failed side read is not written: a partial read is not stored as the fact", async () => {
    ages.mockResolvedValue(new Map(pop.slice(1).map((s) => [s, 5 * MIN])))
    read.mockResolvedValue({ ok: true, stats: { slug: pop[0], top_sales_failed: true, coverage_failed: true, recent_sale_failed: false } })
    const out = await warmCollectionStatsSeeds(NOW)
    expect(write).not.toHaveBeenCalled()
    expect(out.stored).toEqual([])
    expect(out.failed).toEqual([{ slug: pop[0], why: "incomplete: coverage_failed, top_sales_failed" }])
  })
  it("a slug the function does not know, and an answer naming no collection, are refused with the reason", async () => {
    ages.mockResolvedValue(new Map(pop.slice(2).map((s) => [s, 5 * MIN])))
    read.mockResolvedValueOnce({ ok: false, kind: "not_found", body: { error: "unknown collection" } }).mockResolvedValueOnce({ ok: true, stats: { value: 3 } })
    const out = await warmCollectionStatsSeeds(NOW)
    expect(write).not.toHaveBeenCalled()
    expect(out.failed).toEqual([
      { slug: pop[0], why: "the function does not know this slug" },
      { slug: pop[1], why: "incomplete: the answer does not name its collection" },
    ])
  })
  it("a write that did not land is a failure, never counted as stored, and the row keeps its old age", async () => {
    ages.mockResolvedValue(new Map([[pop[0], 130 * MIN], ...pop.slice(1).map((s): [string, number] => [s, 5 * MIN])]))
    read.mockImplementation(async (_c: unknown, slug: string) => okStats(slug))
    write.mockResolvedValue("write failed: 42501 permission denied")
    const out = await warmCollectionStatsSeeds(NOW)
    expect(out.attempted).toEqual([pop[0]])
    expect(out.stored).toEqual([])
    expect(out.failed).toEqual([{ slug: pop[0], why: "write failed: 42501 permission denied" }])
    expect(out.oldest_age_min).toBe(130)
    expect(out.stale).toEqual([{ slug: pop[0], age_min: 130 }])
  })
  it("a row past the reportable age that IS rewritten this tick is no longer reported", async () => {
    ages.mockResolvedValue(new Map([[pop[0], SEED_REPORTABLE_AGE_MS + MIN], ...pop.slice(1).map((s): [string, number] => [s, 5 * MIN])]))
    read.mockImplementation(async (_c: unknown, slug: string) => okStats(slug))
    const out = await warmCollectionStatsSeeds(NOW)
    expect(out.stored).toEqual([pop[0]])
    expect(out.stale).toEqual([])
    expect(out.oldest_age_min).toBe(5)
  })
  it("a row exactly at the reportable age is not yet reported; one minute past is", async () => {
    ages.mockResolvedValue(new Map(pop.map((s, i): [string, number] => [s, i === 0 ? SEED_REPORTABLE_AGE_MS : SEED_REPORTABLE_AGE_MS + MIN])))
    read.mockResolvedValue({ ok: false, kind: "unavailable", error: new Error("down") })
    const out = await warmCollectionStatsSeeds(NOW)
    expect(out.stale.map((r) => r.slug)).toEqual(pop.slice(1))
    expect(out.stale.every((r) => r.age_min === 121)).toBe(true)
  })
  it("ages unreadable: the cap's worth is still refreshed, and nothing is concluded about age", async () => {
    ages.mockResolvedValue(null)
    read.mockImplementation(async (_c: unknown, slug: string) => okStats(slug))
    const out = await warmCollectionStatsSeeds(NOW)
    expect(out.ages_known).toBe(false)
    expect(out.stored).toEqual(pop.slice(0, seedsPerTick(pop.length)))
    expect(out.oldest_age_min).toBeNull()
    expect(out.stale).toEqual([])
    expect(out.never_stored).toEqual([])
  })
  it("a reader that throws for one collection does not stop the others or the job", async () => {
    ages.mockResolvedValue(new Map())
    read.mockImplementation(async (_c: unknown, slug: string) => {
      if (slug === pop[0]) throw new Error("boom")
      return okStats(slug)
    })
    const out = await warmCollectionStatsSeeds(NOW)
    expect(out.failed).toEqual([{ slug: pop[0], why: "threw: boom" }])
    expect(out.stored).toEqual(pop.slice(1, seedsPerTick(pop.length)))
  })
})
