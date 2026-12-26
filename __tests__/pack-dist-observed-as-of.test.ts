import { describe, it, expect } from "vitest"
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
