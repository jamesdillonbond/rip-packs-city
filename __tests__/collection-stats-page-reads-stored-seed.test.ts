import { describe, it, expect, vi, beforeEach } from "vitest"

// lib/collection-stats/read.ts `readCollectionStatsForPage` (2026-12-26): the Overview page's first frame.
// The order is pinned here: a fresh stored copy (no heavy read at all) → the live read → after a FAILED
// live read only, a stored copy up to six hours old → the failure. A copy never carries `fmv_age_minutes`.

const rpc = vi.fn()
vi.mock("@/lib/supabase", () => {
  const share: Record<string, unknown> = {}
  Object.assign(share, {
    select: () => share,
    eq: () => share,
    limit: () => share,
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve({
        data: [{ editions: 10, editions_sold_30d: 5, recent_sale_pct: 50, computed_at: new Date().toISOString() }],
        error: null,
      }).then(res, rej),
  })
  const admin = { rpc: (...a: unknown[]) => rpc(...a), from: () => share }
  return { supabaseAdmin: admin, supabase: admin }
})

const stored = vi.fn()
vi.mock("@/lib/collection-stats/seed-store", async (orig) => ({
  ...(await orig<typeof import("@/lib/collection-stats/seed-store")>()),
  readStoredSeed: (...a: unknown[]) => stored(...a),
}))

import type { SupabaseClient } from "@supabase/supabase-js"
import { readCollectionStats, readCollectionStatsForPage } from "@/lib/collection-stats/read"
import { SEED_FRESH_MS, SEED_STALE_CEILING_MS } from "@/lib/collection-stats/seed-store"

const NOW = Date.parse("2026-12-26T23:30:00Z")
const READ_AT = "2026-12-26T22:45:00.000Z"
const COPY = { slug: "nba_top_shot", edition_count: 111, fmv_age_minutes: 7, fmv_last_at: "2026-12-26T22:38:00Z", recent_sale_failed: false }
const LIVE = { slug: "nba_top_shot", edition_count: 222, fmv_age_minutes: 2, fmv_last_at: "2026-12-26T23:28:00Z" }
const seed = (ageMs: number) => ({ stats: COPY, readAt: READ_AT, ageMs })
const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" }

let errSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  rpc.mockReset()
  stored.mockReset()
  errSpy?.mockRestore()
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
})
const lines = () => errSpy.mock.calls.map((c: unknown[]) => String(c[0]))

describe("a fresh stored copy is the first frame", () => {
  it("serves it WITHOUT running the heavy read, asking for the collection in the function's vocabulary", async () => {
    stored.mockResolvedValue(seed(20 * 60_000))
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(rpc).not.toHaveBeenCalled()
    expect(stored).toHaveBeenCalledWith("nba_top_shot", NOW)
    expect(out).toEqual({ ok: true, stats: { ...COPY, fmv_age_minutes: null, stats_seed_read_at: READ_AT } })
    expect(lines()).toEqual([])
  })
  it("never passes the copy's read-relative age through", async () => {
    stored.mockResolvedValue(seed(0))
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(out.ok && out.stats.fmv_age_minutes).toBeNull()
  })
  it("a copy exactly at the fresh limit still serves; one millisecond older reads live", async () => {
    stored.mockResolvedValue(seed(SEED_FRESH_MS))
    await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(rpc).not.toHaveBeenCalled()
    stored.mockResolvedValue(seed(SEED_FRESH_MS + 1))
    rpc.mockResolvedValue({ data: LIVE, error: null })
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(out.ok && out.stats.edition_count).toBe(222)
  })
})

describe("no fresh copy: the live read, exactly as before", () => {
  it("no stored row: the live answer, with its own age", async () => {
    stored.mockResolvedValue(null)
    rpc.mockResolvedValue({ data: LIVE, error: null })
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(rpc).toHaveBeenCalledWith("get_collection_stats", { p_slug: "nba_top_shot" })
    expect(out.ok && out.stats.edition_count).toBe(222)
    expect(out.ok && out.stats.fmv_age_minutes).toBe(2)
    expect(out.ok && "stats_seed_read_at" in out.stats).toBe(false)
  })
  it("an older copy does NOT replace a live read that answered", async () => {
    stored.mockResolvedValue(seed(3 * 60 * 60_000))
    rpc.mockResolvedValue({ data: LIVE, error: null })
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(out.ok && out.stats.edition_count).toBe(222)
    expect(lines()).toEqual([])
  })
  it("no stored row and a failed live read: the failure, nothing in its place", async () => {
    stored.mockResolvedValue(null)
    rpc.mockResolvedValue({ data: null, error: TIMEOUT })
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(out).toEqual({ ok: false, kind: "unavailable", error: TIMEOUT })
  })
})

describe("the live read FAILED and an older copy exists", () => {
  it("up to six hours old: the copy is the first frame, and the failed read is logged with its cause", async () => {
    stored.mockResolvedValue(seed(3 * 60 * 60_000))
    rpc.mockResolvedValue({ data: null, error: TIMEOUT })
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(out).toEqual({ ok: true, stats: { ...COPY, fmv_age_minutes: null, stats_seed_read_at: READ_AT } })
    expect(lines()).toEqual([
      "[overview/page/stats-live-served-stored-copy-180min-old] read failed (57014): canceling statement due to statement timeout",
    ])
  })
  it("exactly at the ceiling serves; past it the failure stands and no copy is shown", async () => {
    rpc.mockResolvedValue({ data: null, error: TIMEOUT })
    stored.mockResolvedValue(seed(SEED_STALE_CEILING_MS))
    expect((await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)).ok).toBe(true)
    stored.mockResolvedValue(seed(SEED_STALE_CEILING_MS + 1))
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(out).toEqual({ ok: false, kind: "unavailable", error: TIMEOUT })
  })
  it("a slug the function does not know stays not_found: an old copy is not an answer to that", async () => {
    stored.mockResolvedValue(seed(3 * 60 * 60_000))
    rpc.mockResolvedValue({ data: { error: "unknown collection" }, error: null })
    const out = await readCollectionStatsForPage("nba-top-shot", "overview/page", NOW)
    expect(out).toEqual({ ok: false, kind: "not_found", body: { error: "unknown collection" } })
    expect(lines()).toEqual([])
  })
})

describe("readCollectionStats takes the heavy function's budget from its caller", () => {
  const slowClient = (ms: number) =>
    ({
      rpc: () => new Promise((resolve) => setTimeout(() => resolve({ data: LIVE, error: null }), ms)),
      from: () => {
        throw new Error("the share read is not reached in these cases")
      },
    }) as unknown as SupabaseClient
  it("a budget shorter than the read: unavailable, with the timeout code and THAT budget in the message", async () => {
    const out = await readCollectionStats(slowClient(60), "nba_top_shot", "warm", 10)
    expect(out.ok).toBe(false)
    expect(out).toMatchObject({ kind: "unavailable", error: { code: "RPC_READ_TIMEOUT", message: "[warm/get_collection_stats] read exceeded 10ms" } })
  })
  it("no budget given: the page bound applies, so the same 60 ms read is not cut off at 10 ms", async () => {
    const out = await readCollectionStats(slowClient(60), "nba_top_shot", "warm")
    // The heavy read answered. (The share read this client refuses is withheld by its own contract.)
    expect(out.ok && out.stats.edition_count).toBe(222)
  })
})

