// 2026-12-11 — the thin-sale haircut's precheck. The property that matters is
// the THIRD state: a read that failed, or answered no number, is UNKNOWN and
// must run the leg. Only a successful count of zero may skip it.

import { describe, it, expect } from "vitest"
import { hasFloorPricedThinRows, HAIRCUT_THIN_CONFIDENCES, HAIRCUT_PRECHECK_BOUND_MS } from "@/lib/fmv/haircut-precheck"

// `thin` answers the thin-rows-with-a-floor count; `total` answers the coverage
// count (every row the table holds for the collection). Either may be an Error.
function db(thin: unknown, trace: string[] = [], total: unknown = { count: 500, error: null }) {
  return {
    from: (table: string) => {
      trace.push(`from:${table}`)
      return {
        select: (cols: string, opts: { count: string; head: boolean }) => {
          trace.push(`select:${cols}:${opts.count}:${opts.head}`)
          return {
            eq: (col: string, val: string) => {
              trace.push(`eq:${col}:${val}`)
              return {
                then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
                  trace.push("await:total")
                  return total instanceof Error ? reject(total) : resolve(total)
                },
                in: (c: string, vals: string[]) => {
                  trace.push(`in:${c}:${vals.join(",")}`)
                  return {
                    not: async (c2: string, op: string, v: null) => {
                      trace.push(`not:${c2}:${op}:${v}`)
                      if (thin instanceof Error) throw thin
                      return thin
                    },
                  }
                },
              }
            },
          }
        },
      }
    },
  }
}

describe("hasFloorPricedThinRows", () => {
  it("true when the read counts at least one", async () => {
    expect(await hasFloorPricedThinRows(db({ count: 205, error: null }), "c")).toBe(true)
    expect(await hasFloorPricedThinRows(db({ count: 1, error: null }), "c")).toBe(true)
  })

  it("false ONLY when the read succeeded and counted zero", async () => {
    expect(await hasFloorPricedThinRows(db({ count: 0, error: null }), "c")).toBe(false)
  })

  it("null (unknown) on an error, a missing count, a non-number, or a throw: never false", async () => {
    for (const r of [
      { count: null, error: { message: "canceling statement due to statement timeout" } },
      { count: 0, error: { message: "an error that arrives beside a zero" } },
      { count: null, error: null },
      { count: undefined, error: null },
      { count: "0", error: null },
      { count: Number.NaN, error: null },
      {},
      new Error("fetch failed"),
    ]) {
      expect(await hasFloorPricedThinRows(db(r), "c"), JSON.stringify(r)).toBeNull()
    }
    // A client with no such table shape at all.
    expect(await hasFloorPricedThinRows({}, "c")).toBeNull()
    expect(await hasFloorPricedThinRows(null, "c")).toBeNull()
  })

  // Pinnacle, MFL and Ballerz have no row in edition_fmv_current at all. Zero
  // thin rows there is a table that does not cover them, not an answer.
  it("null when the table holds NO row for the collection, whatever the thin count says", async () => {
    expect(await hasFloorPricedThinRows(db({ count: 0, error: null }, [], { count: 0, error: null }), "c")).toBeNull()
  })

  it("null when the coverage read itself fails, and the thin read is then never trusted", async () => {
    for (const total of [{ count: null, error: { message: "timeout" } }, { count: null, error: null }, new Error("fetch failed")]) {
      expect(await hasFloorPricedThinRows(db({ count: 0, error: null }, [], total), "c")).toBeNull()
    }
  })

  it("null when the read has not answered inside the bound: a hung precheck must not spend the job's wall", async () => {
    const never = {
      from: () => ({ select: () => ({ eq: () => ({ then: () => undefined, in: () => ({ not: () => new Promise(() => {}) }) }) }) }),
    }
    const t0 = Date.now()
    expect(await hasFloorPricedThinRows(never, "c", 40)).toBeNull()
    expect(Date.now() - t0).toBeLessThan(2_000)
    expect(HAIRCUT_PRECHECK_BOUND_MS).toBeLessThanOrEqual(10_000)
  })

  it("asks the question the RPC's own predicate asks: this collection, LOW or ASK_ONLY, a floor price present", async () => {
    const trace: string[] = []
    await hasFloorPricedThinRows(db({ count: 3, error: null }, trace), "95f28a17-224a-4025-96ad-adf8a4c63bfd")
    expect(trace).toEqual([
      "from:edition_fmv_current",
      "select:edition_id:exact:true",
      "eq:collection_id:95f28a17-224a-4025-96ad-adf8a4c63bfd",
      "await:total",
      "from:edition_fmv_current",
      "select:edition_id:exact:true",
      "eq:collection_id:95f28a17-224a-4025-96ad-adf8a4c63bfd",
      "in:confidence:LOW,ASK_ONLY",
      "not:floor_price_usd:is:null",
    ])
    expect([...HAIRCUT_THIN_CONFIDENCES]).toEqual(["LOW", "ASK_ONLY"])
  })
})
