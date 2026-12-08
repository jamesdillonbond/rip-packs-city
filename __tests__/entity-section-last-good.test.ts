import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// 2026-12-07 (#266): entity-page sections read through Next's data cache, so a read that
// times out in an IO spell serves the section's last good copy instead of baking
// "couldn't be loaded" into the ISR page for 10 minutes.
//
// Pinned here, against an in-memory stand-in for the data cache that behaves like Next's:
// an entry is returned as stored (stale or not), and a loader that THROWS stores nothing.
//   - a fresh copy is served with NO database call (the load this removes from the spells)
//   - a copy past SECTION_FRESH_MS triggers a live read, and a good live read wins
//   - a failed live read serves the copy, marked stale and carrying its own age
//   - a copy past LAST_GOOD_MAX_AGE_MS is never served: that is a failed read (ok:false)
//   - a FAILED read is never cached: the next request asks the database again
//   - a structural section with a usable copy does not throw; without one it still throws
//   - the cache runtime missing (no Next request scope) is not a failed read

const rpcMock = vi.fn()
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    get rpc() {
      return rpcMock
    },
  },
}))

const cache = vi.hoisted(() => ({ store: new Map<string, unknown>(), broken: false }))
vi.mock("next/cache", () => ({
  unstable_cache:
    (cb: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      if (cache.broken) throw new Error("Invariant: incrementalCache missing in unstable_cache")
      const key = keyParts.join(",") + JSON.stringify(args)
      if (cache.store.has(key)) return cache.store.get(key)
      const v = await cb(...args) // a throw propagates and stores nothing
      cache.store.set(key, v)
      return v
    },
}))

import { sectionRowsResult, sectionRowResult, SECTION_FRESH_MS, LAST_GOOD_MAX_AGE_MS } from "@/lib/entity-section-rpc"

const ok = (data: unknown) => ({ data, error: null })
// A 42xxx error is not retried, which keeps each failing call to exactly one rpc attempt.
const fail = () => ({ data: null, error: { code: "42P01", message: "canceling statement due to statement timeout" } })
const KEY = 'entity-section-v1["get_set_activity",{"p_set":"s1"}]'
const ARGS = { p_set: "s1" }

function seed(rows: unknown, ageMs: number, now: number) {
  cache.store.set(KEY, { data: rows, fetchedAt: new Date(now - ageMs).toISOString() })
}

beforeEach(() => {
  rpcMock.mockReset()
  cache.store.clear()
  cache.broken = false
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("entity sections read through a last-good copy", () => {
  const NOW = Date.parse("2026-12-08T06:00:00Z")

  it("a miss reads live and caches the copy; the next request within the window makes NO database call", async () => {
    rpcMock.mockResolvedValue(ok([{ id: 1 }]))
    const first = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(first).toMatchObject({ rows: [{ id: 1 }], ok: true })
    expect(rpcMock).toHaveBeenCalledTimes(1)
    const fetchedAt = (cache.store.get(KEY) as { fetchedAt: string }).fetchedAt
    const second = await sectionRowsResult("set", "get_set_activity", ARGS, {}, Date.parse(fetchedAt) + 60_000)
    expect(second).toMatchObject({ rows: [{ id: 1 }], ok: true, asOf: fetchedAt })
    expect(second.stale).toBeUndefined()
    expect(rpcMock).toHaveBeenCalledTimes(1)
  })

  it("a copy past the fresh window asks the database, and a good live read wins", async () => {
    seed([{ id: "old" }], SECTION_FRESH_MS + 60_000, NOW)
    rpcMock.mockResolvedValue(ok([{ id: "new" }]))
    const r = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(r).toMatchObject({ rows: [{ id: "new" }], ok: true })
    expect(r.stale).toBeUndefined()
    expect(rpcMock).toHaveBeenCalledTimes(1)
  })

  it("a failed live read serves the last good copy, marked stale under its OWN age — never 'couldn't be loaded'", async () => {
    seed([{ id: "kept" }], 30 * 60_000, NOW)
    rpcMock.mockResolvedValue(fail())
    const r = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(r.ok).toBe(true)
    expect(r.rows).toEqual([{ id: "kept" }])
    expect(r.stale).toBe(true)
    expect(r.asOf).toBe(new Date(NOW - 30 * 60_000).toISOString())
  })

  it("a copy past the ceiling is NOT served: the failed read stays a failed read", async () => {
    seed([{ id: "ancient" }], LAST_GOOD_MAX_AGE_MS + 60_000, NOW)
    rpcMock.mockResolvedValue(fail())
    const r = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(r.ok).toBe(false)
    expect(r.rows).toEqual([])
    expect(JSON.stringify(r)).not.toContain("ancient")
  })

  it("a failed read is never cached: the next request asks the database again", async () => {
    rpcMock.mockResolvedValueOnce(fail()).mockResolvedValueOnce(ok([{ id: 2 }]))
    const a = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(a.ok).toBe(false)
    expect(cache.store.size).toBe(0)
    const b = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(b).toMatchObject({ rows: [{ id: 2 }], ok: true })
    expect(rpcMock).toHaveBeenCalledTimes(2)
  })

  it("a structural section with a usable copy does not throw; with none it still throws", async () => {
    seed([{ id: "roster" }], 20 * 60_000, NOW)
    rpcMock.mockResolvedValue(fail())
    const r = await sectionRowsResult("set", "get_set_activity", ARGS, { structural: true }, NOW)
    expect(r).toMatchObject({ rows: [{ id: "roster" }], ok: true, stale: true })
    cache.store.clear()
    await expect(sectionRowsResult("set", "get_set_activity", ARGS, { structural: true }, NOW)).rejects.toThrow(/unavailable/)
  })

  it("object sections get the same ladder", async () => {
    cache.store.set('entity-section-v1["get_team_squeeze",{"p_team":"t"}]', {
      data: [{ pct: 40 }],
      fetchedAt: new Date(NOW - 45 * 60_000).toISOString(),
    })
    rpcMock.mockResolvedValue(fail())
    const r = await sectionRowResult("team", "get_team_squeeze", { p_team: "t" }, {}, NOW)
    expect(r).toMatchObject({ row: { pct: 40 }, ok: true, stale: true })
  })

  it("the cache runtime missing is not a failed read: the section reads live", async () => {
    cache.broken = true
    rpcMock.mockResolvedValue(ok([{ id: 3 }]))
    const r = await sectionRowsResult("set", "get_set_activity", ARGS, {}, NOW)
    expect(r).toMatchObject({ rows: [{ id: 3 }], ok: true })
    expect(r.asOf).toBeUndefined()
  })
})
