import { describe, it, expect, vi } from "vitest"
import {
  readTopshotListedCounts,
  TOPSHOT_LISTED_COUNT_CHUNK,
  TOPSHOT_LISTED_COUNT_TIMEOUT_MS,
} from "@/lib/market/topshot-listed-counts"

// lib/market/topshot-listed-counts.ts — Top Shot's own listed count per edition for the Market
// tab's "# Listed" column. The property under test is what the column must NOT say: a failed
// read, an edition with no fresh count, and a zero beside an ask are all "unknown", never "0".

type Row = { external_id?: unknown; num_listed?: unknown; seen_at?: string }
const supaReturning = (answer: (ids: string[]) => { data: unknown; error: unknown }) => {
  const calls: { fn: string; ids: string[] }[] = []
  return {
    calls,
    rpc: (fn: string, args: Record<string, unknown>) => {
      const ids = args.p_external_ids as string[]
      calls.push({ fn, ids })
      return Promise.resolve(answer(ids))
    },
  }
}

describe("readTopshotListedCounts", () => {
  it("answers Top Shot's count keyed by the external_id asked for, parallels apart from Standard", async () => {
    const supa = supaReturning(() => ({
      data: [
        { external_id: "90:4045", num_listed: 341 },
        { external_id: "90:4045::17", num_listed: 3 },
      ] satisfies Row[],
      error: null,
    }))
    const res = await readTopshotListedCounts(supa, ["90:4045", "90:4045::17"])
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.counts.get("90:4045")).toBe(341)
    expect(res.counts.get("90:4045::17")).toBe(3)
    expect(supa.calls).toEqual([{ fn: "get_topshot_listed_counts", ids: ["90:4045", "90:4045::17"] }])
  })

  it("an edition the RPC did not answer is ABSENT from the map, not zero", async () => {
    const supa = supaReturning(() => ({ data: [{ external_id: "1:1", num_listed: 5 }], error: null }))
    const res = await readTopshotListedCounts(supa, ["1:1", "2:2"])
    expect(res.ok && res.counts.has("2:2")).toBe(false)
    expect(res.ok && res.counts.get("2:2")).toBeUndefined()
    expect(res.ok && res.counts.size).toBe(1)
  })

  it("a ZERO is not put in the map: beside an ask it means the two were read at different moments", async () => {
    const supa = supaReturning(() => ({
      data: [
        { external_id: "1:1", num_listed: 0 },
        { external_id: "2:2", num_listed: 4 },
      ],
      error: null,
    }))
    const res = await readTopshotListedCounts(supa, ["1:1", "2:2"])
    expect(res.ok && res.counts.has("1:1")).toBe(false)
    expect(res.ok && res.counts.get("2:2")).toBe(4)
  })

  it("skips rows that are not a count: null, negative, fractional, non-numeric, no id", async () => {
    const supa = supaReturning(() => ({
      data: [
        { external_id: "a", num_listed: null },
        { external_id: "b", num_listed: -2 },
        { external_id: "c", num_listed: 1.5 },
        { external_id: "d", num_listed: "many" },
        { external_id: "", num_listed: 9 },
        { num_listed: 9 },
        null,
        { external_id: "e", num_listed: "12" }, // PostgREST may hand an int back as a string in some paths
      ],
      error: null,
    }))
    const res = await readTopshotListedCounts(supa, ["a", "b", "c", "d", "e"])
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect([...res.counts.entries()]).toEqual([["e", 12]])
  })

  it("a failed read is { ok: false } carrying the message — never an empty map that reads as 'no counts'", async () => {
    const supa = supaReturning(() => ({ data: null, error: { message: "canceling statement due to statement timeout" } }))
    const res = await readTopshotListedCounts(supa, ["1:1"])
    expect(res).toEqual({ ok: false, error: "canceling statement due to statement timeout" })
  })

  it("a failed read with no message still fails, naming the code", async () => {
    const supa = supaReturning(() => ({ data: null, error: { code: "42883" } }))
    expect(await readTopshotListedCounts(supa, ["1:1"])).toEqual({ ok: false, error: "42883" })
  })

  it("a payload that is not an array is a failed read (a null body is not 'nothing listed')", async () => {
    const nul = supaReturning(() => ({ data: null, error: null }))
    const res = await readTopshotListedCounts(nul, ["1:1"])
    expect(res.ok).toBe(false)
    expect(!res.ok && res.error).toMatch(/unexpected get_topshot_listed_counts payload: null/)
    const obj = supaReturning(() => ({ data: { "1:1": 3 }, error: null }))
    const res2 = await readTopshotListedCounts(obj, ["1:1"])
    expect(!res2.ok && res2.error).toMatch(/payload: object/)
  })

  it("makes NO request for an empty, blank or all-null key list", async () => {
    const supa = supaReturning(() => ({ data: [], error: null }))
    const res = await readTopshotListedCounts(supa, [null, undefined, "", "   "])
    expect(res).toEqual({ ok: true, counts: new Map() })
    expect(supa.calls).toHaveLength(0)
  })

  it("collapses duplicate keys before asking", async () => {
    const supa = supaReturning(() => ({ data: [], error: null }))
    await readTopshotListedCounts(supa, ["1:1", "1:1", "2:2", null, "1:1"])
    expect(supa.calls).toHaveLength(1)
    expect(supa.calls[0].ids).toEqual(["1:1", "2:2"])
  })

  it("asks in slices of at most 500 ids (a set-returning RPC's result is clamped at 1,000 rows, silently) and merges them", async () => {
    const ids = Array.from({ length: TOPSHOT_LISTED_COUNT_CHUNK * 2 + 7 }, (_, i) => `1:${i}`)
    const supa = supaReturning((asked) => ({ data: asked.map((id) => ({ external_id: id, num_listed: 2 })), error: null }))
    const res = await readTopshotListedCounts(supa, ids)
    expect(supa.calls.map((c) => c.ids.length)).toEqual([500, 500, 7])
    expect(Math.max(...supa.calls.map((c) => c.ids.length))).toBeLessThanOrEqual(500)
    expect(res.ok && res.counts.size).toBe(ids.length)
  })

  it("one failed slice fails the whole read — a partial map would show '—' on rows that DO have a count", async () => {
    const ids = Array.from({ length: 600 }, (_, i) => `1:${i}`)
    let n = 0
    const supa = supaReturning((asked) =>
      n++ === 0
        ? { data: asked.map((id) => ({ external_id: id, num_listed: 2 })), error: null }
        : { data: null, error: { message: "boom" } },
    )
    expect(await readTopshotListedCounts(supa, ids)).toEqual({ ok: false, error: "boom" })
  })

  it("gives up on a hung read after its own short budget and reports it as failed", async () => {
    vi.useFakeTimers()
    try {
      const supa = { rpc: () => new Promise(() => {}) }
      const pending = readTopshotListedCounts(supa, ["1:1"])
      await vi.advanceTimersByTimeAsync(TOPSHOT_LISTED_COUNT_TIMEOUT_MS + 50)
      const res = await pending
      expect(res.ok).toBe(false)
      expect(TOPSHOT_LISTED_COUNT_TIMEOUT_MS).toBeLessThanOrEqual(3000)
    } finally {
      vi.useRealTimers()
    }
  })
})
