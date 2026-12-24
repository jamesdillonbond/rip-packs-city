import { describe, it, expect, vi, afterEach } from "vitest"
import { withLastSales } from "@/lib/insights/trophy-last-sales"

type Answer = { data: unknown; error: { message: string } | null }
/** Records the ids asked for; answers each chunk from `answer`. */
function fakeDb(answer: (ids: string[]) => Answer | Promise<Answer>) {
  const asked: string[][] = []
  const tables: string[] = []
  const eqs: unknown[][] = []
  const db = {
    from(t: string) {
      tables.push(t)
      let ids: string[] = []
      const q: Record<string, unknown> = {}
      for (const fn of ["select", "gte", "gt", "order"]) q[fn] = () => q
      q.eq = (...a: unknown[]) => { eqs.push(a); return q }
      q.in = (_c: string, v: string[]) => { ids = v; asked.push(v); return q }
      q.limit = () => Promise.resolve(answer(ids))
      return q
    },
  }
  return { db, asked, tables, eqs }
}
const row = (id: string, over: Record<string, unknown> = {}) => ({ edition_id: id, collection: "nba_top_shot", is_one_of_one: true, fmv_usd: 9000, ...over })
const none = () => ({ data: [], error: null })

afterEach(() => vi.restoreAllMocks())

describe("withLastSales", () => {
  it("puts the NEWEST sale on the row and leaves an edition with no sale at null", async () => {
    const { db } = fakeDb(() => ({
      data: [
        { edition_id: "a", price_usd: "1600", sold_at: "2026-02-21T09:21:52Z" },
        { edition_id: "a", price_usd: 900, sold_at: "2025-01-02T00:00:00Z" },
      ],
      error: null,
    }))
    const r = await withLastSales([row("a"), row("b")], db)
    expect(r.ok).toBe(true)
    expect(r.rows[0]).toMatchObject({ last_sale_usd: 1600, last_sale_at: "2026-02-21T09:21:52Z", fmv_usd: 9000 })
    expect(r.rows[1]).toMatchObject({ last_sale_usd: null, last_sale_at: null })
  })

  it("asks only about 1-of-1s in collections whose sales are in sales_market", async () => {
    const { db, asked, tables, eqs } = fakeDb(none)
    await withLastSales(
      [row("a"), row("ten", { is_one_of_one: false }), row("pan", { collection: "panini_blockchain" }), row("pin", { collection: "disney_pinnacle" }), row("ad", { collection: "nfl_all_day" })],
      db,
    )
    expect(asked).toEqual([["a"], ["ad"]])
    expect(tables).toEqual(["sales_market", "sales_market"])
    // the two filters that let the read use the serial-1 index; by edition alone it took ~7 s and missed its budget
    expect(eqs).toEqual([["collection", "nba_top_shot"], ["serial_number", 1], ["collection", "nfl_all_day"], ["serial_number", 1]])
  })

  it("reads nothing when no row qualifies", async () => {
    const { db, asked } = fakeDb(none)
    const r = await withLastSales([row("x", { is_one_of_one: false })], db)
    expect(asked).toEqual([])
    expect(r).toMatchObject({ ok: true, rows: [{ last_sale_usd: null }] })
  })

  it("splits a long list, and one failed part means no row carries a sale", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const rows = Array.from({ length: 150 }, (_, i) => row(`e${i}`))
    const good = fakeDb((ids) => ({ data: [{ edition_id: ids[0], price_usd: 5, sold_at: "2026-01-01T00:00:00Z" }], error: null }))
    const ok = await withLastSales(rows, good.db)
    expect(good.asked.map((c) => c.length)).toEqual([100, 50])
    expect(ok.rows.filter((r) => r.last_sale_usd === 5)).toHaveLength(2)
    const bad = fakeDb((ids) => (ids[0] === "e0" ? { data: [{ edition_id: "e0", price_usd: 5, sold_at: "2026-01-01T00:00:00Z" }], error: null } : { data: null, error: { message: "timeout" } }))
    const r = await withLastSales(rows, bad.db)
    expect(r.ok).toBe(false)
    expect(r.rows).toHaveLength(150)
    expect(r.rows.every((x) => x.last_sale_usd === null)).toBe(true)
  })

  it("a full page is an incomplete read, a slow or throwing one is a failed read; the board's rows survive all three", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const full = fakeDb(() => ({ data: Array.from({ length: 1000 }, () => ({ edition_id: "a", price_usd: 1, sold_at: "2026-01-01T00:00:00Z" })), error: null }))
    const slow = fakeDb(() => new Promise<Answer>(() => {}))
    const throws = { from: () => { throw new Error("boom") } }
    for (const db of [full.db, slow.db, throws]) {
      const r = await withLastSales([row("a")], db, 20)
      expect(r).toMatchObject({ ok: false, rows: [{ edition_id: "a", fmv_usd: 9000, last_sale_usd: null, last_sale_at: null }] })
    }
  })
})
