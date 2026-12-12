// 2026-12-12 — the /insights/allday-set-squeeze board's ladder builder: caches only a read that returned; a failed
// read is rows:null (never an empty board) with no stamp.
import { describe, it, expect, beforeEach, vi } from "vitest"

const setBoard = vi.hoisted(() => ({ calls: [] as any[], result: { data: [] as unknown[] | null, error: null as null | { message: string } }, throws: null as unknown }))
vi.mock("@/lib/insights/set-squeeze-board", () => ({
  fetchSetSqueezeBoard: async (opts: unknown) => {
    setBoard.calls.push(opts)
    if (setBoard.throws) throw setBoard.throws
    return setBoard.result
  },
}))

import { fetchAllDaySetSqueezeDefault } from "@/lib/insights/allday-set-squeeze-default"

beforeEach(() => {
  setBoard.calls = []
  setBoard.result = { data: [], error: null }
  setBoard.throws = null
})

describe("fetchAllDaySetSqueezeDefault", () => {
  it("reads All Day's default view (100 sets) and stamps when it asked", async () => {
    setBoard.result = { data: [{ set_id: "s1" }], error: null }
    const r = await fetchAllDaySetSqueezeDefault()
    expect(setBoard.calls[0]).toEqual({ collection: "nfl-all-day", limit: 100 })
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.rows).toEqual([{ set_id: "s1" }])
    expect(typeof r.payload.fetchedAt).toBe("string")
  })
  it("a read that returned nothing is ok and genuinely empty", async () => {
    const r = await fetchAllDaySetSqueezeDefault()
    expect(r.ok).toBe(true)
    expect(r.payload.rows).toEqual([])
  })
  it("an error result is not ok, rows null (never an empty board), no stamp", async () => {
    setBoard.result = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const r = await fetchAllDaySetSqueezeDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.rowCount).toBeNull()
    expect(r.error).toContain("statement timeout")
  })
  it("a thrown read and a missing rows array are failures too", async () => {
    setBoard.throws = new Error("fetch failed")
    expect((await fetchAllDaySetSqueezeDefault()).payload.rows).toBeNull()
    setBoard.throws = null
    setBoard.result = { data: null, error: null }
    const r = await fetchAllDaySetSqueezeDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.rows).toBeNull()
  })
})
