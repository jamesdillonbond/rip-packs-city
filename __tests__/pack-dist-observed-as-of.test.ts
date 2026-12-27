import { afterEach, describe, it, expect, vi } from "vitest"
import { asOfObservedFloors, asOfObservedFloorsDetailed, observedOpensAsOf } from "@/lib/pack-dist/observed-as-of"
import { atlasTierCounts } from "@/lib/pack-dist/tier-counts"

// The Atlas floor is opens observed UP TO the payload's stamp. Live numbers
// (11-02): dist 8905 Atlas opened 915, all-time observed 929 → refuted; observed
// as of its own stamp 924 → still refuted (a genuine ~1% contradiction). A dist
// opened 701 with all-time 705 but 700 by its stamp → admitted (lag, not lie).

function fakeDb(counts: Record<string, number | "err">) {
  const calls: Array<{ dist: string; lte: string }> = []
  const db = {
    rpc: (name: string, args: { p_dist_id: string; p_at: string }) => {
      expect(name).toBe("topshot_confirmed_opens_as_of")
      calls.push({ dist: args.p_dist_id, lte: args.p_at })
      const c = counts[args.p_dist_id]
      return Promise.resolve(c === "err" ? { data: null, error: { message: "boom" } } : { data: c, error: null })
    },
  }
  return { db, calls }
}
const row = (dist_id: string, total: number, unopened: number) => ({ dist_id, summary_fetched_at: "2026-11-02T02:33:00Z", total_pack_count: total, unopened_count: unopened })

describe("asOfObservedFloors", () => {
  it("re-reads ONLY rows the all-time count refutes, at the row's own stamp", async () => {
    const { db, calls } = fakeDb({ lag: 700, lie: 924 })
    const out = await asOfObservedFloors(db, [row("ok", 719, 18), row("lag", 719, 18), row("lie", 1500, 585)], new Map<string, number>([["ok", 701], ["lag", 705], ["lie", 929]]))
    expect(calls).toEqual([{ dist: "lag", lte: "2026-11-02T02:33:00Z" }, { dist: "lie", lte: "2026-11-02T02:33:00Z" }])
    expect(out.get("ok")).toBe(701)
    expect(out.get("lag")).toBe(700)
    expect(out.get("lie")).toBe(924)
    // and the floor then admits the lag row, still refutes the genuine one
    const payload = (r: any) => ({ ...r, remaining_by_tier: { legendary: 1, common: 3 * r.unopened_count - 1 }, original_by_tier: { legendary: 3, common: 3 * r.total_pack_count - 3 } })
    expect(atlasTierCounts(payload(row("lag", 719, 18)), out.get("lag"))).not.toBeNull()
    expect(atlasTierCounts(payload(row("lie", 1500, 585)), out.get("lie"))).toBeNull()
  })
  it("a failed as-of read keeps the all-time count (unknown never admits)", async () => {
    const { db } = fakeDb({ lag: "err" })
    const out = await asOfObservedFloors(db, [row("lag", 719, 18)], new Map([["lag", 705]]))
    expect(out.get("lag")).toBe(705)
  })
  it("observedOpensAsOf refuses a missing stamp without a read", async () => {
    const { db, calls } = fakeDb({})
    expect(await observedOpensAsOf(db, "x", null)).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

// 2026-12-26: a row whose as-of count could not be read keeps the all-time floor and is dropped by the gate
// exactly as a refuted row is. That is UNKNOWN, not refuted, and a caller that shows a list has to be able to
// say so (the Chase board left such packs out with nothing said).
describe("asOfObservedFloorsDetailed names the rows it could not check", () => {
  it("a failed read is unchecked; a read that answered is not; an admitted row is never asked", async () => {
    const { db, calls } = fakeDb({ lag: 700, down: "err" })
    const out = await asOfObservedFloorsDetailed(
      db,
      [row("ok", 719, 18), row("lag", 719, 18), row("down", 719, 18)],
      new Map<string, number>([["ok", 701], ["lag", 705], ["down", 705]]),
    )
    expect(out.unchecked).toEqual(["down"])
    expect(calls.map((c) => c.dist)).toEqual(["lag", "down"])
    expect(out.floors.get("ok")).toBe(701)
    expect(out.floors.get("lag")).toBe(700)
    // the floor of an unchecked row is still the all-time count: unknown never admits
    expect(out.floors.get("down")).toBe(705)
  })

  it("an as-of count of 0 is an answer, not a failed read", async () => {
    const { db } = fakeDb({ z: 0 })
    const out = await asOfObservedFloorsDetailed(db, [row("z", 719, 18)], new Map([["z", 705]]))
    expect(out.unchecked).toEqual([])
    expect(out.floors.get("z")).toBe(0)
  })

  it("a refuted row past the query cap was never checked, so it is unchecked too", async () => {
    const { db, calls } = fakeDb({ a: 1, b: 1, c: 1 })
    const out = await asOfObservedFloorsDetailed(
      db,
      [row("a", 719, 18), row("b", 719, 18), row("c", 719, 18)],
      new Map([["a", 705], ["b", 705], ["c", 705]]),
      2,
    )
    expect(calls.map((c) => c.dist)).toEqual(["a", "b"])
    expect(out.unchecked).toEqual(["c"])
    expect(out.floors.get("c")).toBe(705)
  })

  it("a refuted row with no usable stamp cannot be checked: unchecked, and no read is made", async () => {
    const { db, calls } = fakeDb({})
    const out = await asOfObservedFloorsDetailed(db, [{ ...row("nostamp", 719, 18), summary_fetched_at: null }], new Map([["nostamp", 705]]))
    expect(calls).toHaveLength(0)
    expect(out.unchecked).toEqual(["nostamp"])
  })

  it("nothing refuted: nothing unchecked and no read", async () => {
    const { db, calls } = fakeDb({})
    const out = await asOfObservedFloorsDetailed(db, [row("ok", 719, 18)], new Map([["ok", 701]]))
    expect(out.unchecked).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it("asOfObservedFloors is the same floors map (the callers that drop an unknown are unchanged)", async () => {
    const args = [[row("ok", 719, 18), row("lag", 719, 18), row("down", 719, 18)], new Map<string, number>([["ok", 701], ["lag", 705], ["down", 705]])] as const
    const a = await asOfObservedFloors(fakeDb({ lag: 700, down: "err" }).db, args[0], args[1])
    const b = await asOfObservedFloorsDetailed(fakeDb({ lag: 700, down: "err" }).db, args[0], args[1])
    expect(Array.from(a.entries())).toEqual(Array.from(b.floors.entries()))
  })
})

// 2026-12-26: how long ONE read is waited for. The default bound is the budget for a read a visitor waits
// on; the insights refresh job is the one caller nobody waits on, and the read ran past the default there 13
// times in 23 hours. The wait is the only thing that changes: same function, same arguments, same answer.
describe("timeoutMs: how long one read is waited for", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  // A database that answers `n` after `ms`, and counts its reads.
  function slowDb(ms: number, n = 924) {
    const calls: string[] = []
    const db = {
      rpc: (_name: string, args: { p_dist_id: string }) => {
        calls.push(args.p_dist_id)
        return new Promise((resolve) => setTimeout(() => resolve({ data: n, error: null }), ms))
      },
    }
    return { db, calls }
  }
  const STAMP = "2026-11-02T02:33:00Z"
  const quiet = () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    return { error: () => error.mock.calls.map((c) => String(c[0])), warn: () => warn.mock.calls.map((c) => String(c[0])) }
  }

  it("an answer that arrives after the default wait is lost; the same answer inside a longer wait is kept", async () => {
    vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
    const log = quiet()
    expect(await observedOpensAsOf(slowDb(80).db, "lag", STAMP)).toBeNull()
    expect(log.error()).toEqual(["[pack-dist/observed-as-of] read failed (RPC_READ_TIMEOUT): [pack-dist/observed-as-of] read exceeded 15ms"])
    expect(await observedOpensAsOf(slowDb(80).db, "lag", STAMP, { timeoutMs: 2_000 })).toBe(924)
    // the longer wait logged nothing more: one line, from the first read
    expect(log.error()).toHaveLength(1)
  })

  it("the longer wait is still a bound: a read that never answers ends at it, and the line says which bound", async () => {
    const log = quiet()
    const never = { rpc: () => new Promise(() => {}) }
    expect(await observedOpensAsOf(never, "lag", STAMP, { timeoutMs: 25 })).toBeNull()
    expect(log.error()).toEqual(["[pack-dist/observed-as-of] read failed (RPC_READ_TIMEOUT): [pack-dist/observed-as-of] read exceeded 25ms"])
  })

  it("a wait that is not a positive number is ignored: the default bound applies, never an endless or a zero wait", async () => {
    quiet()
    const BAD = [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "2000" as unknown as number, null as unknown as number]
    // Not a ZERO wait. A timer handed 0, a negative, NaN or Infinity fires at once, which would lose an answer
    // that arrives well inside the default bound (20 ms here, against a 400 ms default).
    vi.stubEnv("API_DB_READ_TIMEOUT_MS", "400")
    for (const bad of BAD) expect(await observedOpensAsOf(slowDb(20).db, "lag", STAMP, { timeoutMs: bad })).toBe(924)
    // Not a LONGER wait either: an answer that arrives after the default bound is lost under every one of them.
    vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
    for (const bad of BAD) expect(await observedOpensAsOf(slowDb(80).db, "lag", STAMP, { timeoutMs: bad })).toBeNull()
  })

  it("a failed read says WHICH drop, once, as a warning; an answer and a missing stamp say nothing", async () => {
    const log = quiet()
    const down = { rpc: () => Promise.resolve({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }) }
    expect(await observedOpensAsOf(down, "6409", STAMP)).toBeNull()
    expect(log.warn()).toEqual([`[pack-dist/observed-as-of] no count for drop "6409" as of ${STAMP}: the read failed`])
    // the failed read's own line is still written, at error level, exactly once
    expect(log.error()).toEqual(["[pack-dist/observed-as-of] read failed (57014): canceling statement due to statement timeout"])
    expect(await observedOpensAsOf(slowDb(0).db, "6409", STAMP)).toBe(924)
    expect(await observedOpensAsOf(down, "6409", null)).toBeNull()
    // an answer that is not a number is not a failed read: null, and no line names the drop
    expect(await observedOpensAsOf({ rpc: () => Promise.resolve({ data: "many", error: null }) }, "6409", STAMP)).toBeNull()
    expect(log.warn()).toHaveLength(1)
    expect(log.error()).toHaveLength(1)
  })

  it("a drop id that is not plain text cannot break the line or the answer", async () => {
    const log = quiet()
    const down = { rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }) }
    const odd = 'x"' + String.fromCharCode(10) + "y".repeat(200)
    expect(await observedOpensAsOf(down, odd, STAMP)).toBeNull()
    expect(log.warn()).toHaveLength(1)
    // one line, bounded, and the id's own quote and line break are escaped
    expect(log.warn()[0].split(String.fromCharCode(10))).toHaveLength(1)
    expect(log.warn()[0].length).toBeLessThan(160)
    expect(log.warn()[0]).toContain('no count for drop "x\\"\\nyyy')
  })

  it("the floors pass the wait to EVERY read they make, and make the same reads", async () => {
    vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
    quiet()
    const rows = [row("ok", 719, 18), row("a", 719, 18), row("b", 719, 18)]
    const all = new Map<string, number>([["ok", 701], ["a", 705], ["b", 705]])
    // default wait: both slow reads are lost, both drops unchecked
    const short = slowDb(80, 700)
    const lost = await asOfObservedFloorsDetailed(short.db, rows, all)
    expect(lost.unchecked).toEqual(["a", "b"])
    expect(lost.floors.get("a")).toBe(705)
    // longer wait: both answers kept, nothing unchecked, and the admitted row is still never asked
    const long = slowDb(80, 700)
    const kept = await asOfObservedFloorsDetailed(long.db, rows, all, 64, { timeoutMs: 2_000 })
    expect(kept.unchecked).toEqual([])
    expect(kept.floors.get("a")).toBe(700)
    expect(kept.floors.get("b")).toBe(700)
    expect(long.calls).toEqual(short.calls)
    expect(long.calls).toEqual(["a", "b"])
    // the floors-only form passes it too
    const viaFloors = await asOfObservedFloors(slowDb(80, 700).db, rows, all, 64, { timeoutMs: 2_000 })
    expect(Array.from(viaFloors.entries())).toEqual(Array.from(kept.floors.entries()))
    const viaFloorsShort = await asOfObservedFloors(slowDb(80, 700).db, rows, all)
    expect(viaFloorsShort.get("a")).toBe(705)
  })
})
