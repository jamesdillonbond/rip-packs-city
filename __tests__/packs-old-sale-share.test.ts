import { describe, expect, it, vi } from "vitest"
import { oldSaleHeavyPct, oldSaleNote, oldSaleShareOf, readOldSaleHeavy } from "@/lib/packs/old-sale-share"
import { packEvAskHint, packEvAskTint } from "@/lib/packs-wallet-view-format"

const f = (id: string, fmv: number, confidence: string) => [id, { edition_id: id, fmv_usd: fmv, confidence }] as const

function db(tables: Record<string, { data: unknown; error: unknown }>) {
  const reads: string[] = []
  return {
    reads,
    from(t: string) {
      reads.push(t)
      const b: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "gt", "limit"]) b[m] = () => b
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve(tables[t] ?? { data: [], error: null }).then(ok)
      return b
    },
  }
}

describe("oldSaleShareOf", () => {
  it("weighs by copies left and price; an unpriced edition is in neither half", () => {
    const pool = [{ edition_id: "a", drop_weight: 1 }, { edition_id: "b", drop_weight: "0.5" }, { edition_id: "c", drop_weight: 1 }]
    expect(oldSaleShareOf(pool, new Map([f("a", 100, "STALE"), f("b", 200, "LOW")]))).toBe(50)
    expect(oldSaleShareOf(pool, new Map())).toBeNull()
  })
})

describe("oldSaleHeavyPct", () => {
  it("speaks from half up", () => {
    expect(oldSaleHeavyPct("49.9")).toBeNull()
    expect(oldSaleHeavyPct(50)).toBe(50)
    expect(oldSaleHeavyPct("97.7")).toBe(98)
    expect(oldSaleHeavyPct(null)).toBeNull()
  })
})

describe("readOldSaleHeavy", () => {
  it("Toronto Raptors Fit Check (Diced): one May 2023 sale is the whole EV", async () => {
    const d = db({
      pack_drop_pool: { data: [{ edition_id: "r", drop_weight: 1 }], error: null },
      edition_fmv_current: { data: [{ edition_id: "r", fmv_usd: 525, confidence: "STALE" }], error: null },
    })
    expect([...(await readOldSaleHeavy(d, "nba_top_shot", ["3158"]))]).toEqual([["3158", 100]])
  })
  it("NFL All Day reads the figure on its view", async () => {
    const d = db({ v_allday_pack_detail_ev: { data: [{ dist_id: 4341, stale_value_share_pct: "97.7" }, { dist_id: 1, stale_value_share_pct: 3 }], error: null } })
    expect([...(await readOldSaleHeavy(d, "nfl-all-day", ["4341", "1"]))]).toEqual([["4341", 98]])
    expect(d.reads).toEqual(["v_allday_pack_detail_ev"])
  })
  it("a pack priced on recent sales is not marked (control), and other collections are not read", async () => {
    const d = db({
      pack_drop_pool: { data: [{ edition_id: "r", drop_weight: 1 }], error: null },
      edition_fmv_current: { data: [{ edition_id: "r", fmv_usd: 30, confidence: "MEDIUM" }], error: null },
    })
    expect((await readOldSaleHeavy(d, "nba-top-shot", ["8915"])).size).toBe(0)
    const none = db({})
    expect((await readOldSaleHeavy(none, "disney-pinnacle", ["1"])).size).toBe(0)
    expect((await readOldSaleHeavy(none, "nba-top-shot", [])).size).toBe(0)
    expect(none.reads).toEqual([])
  })
  it("a failed read marks nothing and is logged; a pool cut off at the row cap is not judged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    expect((await readOldSaleHeavy(db({ pack_drop_pool: { data: null, error: { message: "timeout" } } }), "nba-top-shot", ["1"])).size).toBe(0)
    expect(log).toHaveBeenCalled()
    log.mockRestore()
    const cut = db({ pack_drop_pool: { data: Array.from({ length: 1000 }, () => ({ edition_id: "r", drop_weight: 1 })), error: null } })
    expect((await readOldSaleHeavy(cut, "nba-top-shot", ["1"])).size).toBe(0)
    expect(cut.reads).toEqual(["pack_drop_pool"])
  })
})

describe("the binder's EV / ask cell", () => {
  it("an old-sales EV above the ask is not green and says why", () => {
    expect(packEvAskTint(1.4, 98)).not.toBe(packEvAskTint(1.4))
    expect(packEvAskHint(1.4, 98)).toContain(oldSaleNote(98))
    expect(packEvAskHint(1.4)).toContain("Worth more ripped")
    expect(packEvAskHint(0.4, 98)).toContain("Worth more sealed")
  })
})
