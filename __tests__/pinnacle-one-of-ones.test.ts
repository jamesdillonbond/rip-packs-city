// Disney Pinnacle 1-of-1s on the Trophy Room board (2026-12-24): last sale, and "not pulled yet" from the issuer's
// own supply record. The rule under test: unknown stays unknown, and a pin that sold was pulled.
import { afterEach, describe, expect, it, vi } from "vitest"
import { readPinnacleOneOfOnes } from "@/lib/insights/pinnacle-one-of-ones"
import { withLastSales } from "@/lib/insights/trophy-last-sales"

type Answer = { data: unknown; error: { message: string } | null }
const TABLES: Record<string, Answer> = {
  pinnacle_sales: { data: [
    { render_id: "QUIG", sale_price_usd: "30150.0000", sold_at: "2025-07-26T00:12:14Z" },
    { render_id: "QUIG", sale_price_usd: 100, sold_at: "2024-07-26T00:12:14Z" },
    { render_id: "ODD", sale_price_usd: 5, sold_at: "2026-01-01T00:00:00Z" },
  ], error: null },
  pinnacle_catalog: { data: [["QUIG", "1"], ["SNOW", "2"], ["ALIN", "3"], ["ODD", "4"], ["HELD", "5"]].map(([render_id, edition_id]) => ({ render_id, edition_id })), error: null },
  atlas_edition_supply: { data: [
    { edition_id: "1", minted: 1, owned: 1, listed: 0, hidden: 0 },
    { edition_id: "2", minted: 1, owned: 0, listed: 0, hidden: 1 },
    { edition_id: "4", minted: 1, owned: 0, listed: 0, hidden: 1 },
    { edition_id: "5", minted: 1, owned: 0, listed: 1, hidden: 0 },
  ], error: null },
}
const fakeDb = (over: Record<string, Answer> = {}) => ({
  from(t: string) {
    const q: Record<string, unknown> = {}
    for (const fn of ["select", "in", "gt", "gte", "eq", "order"]) q[fn] = () => q
    q.limit = async () => over[t] ?? TABLES[t] ?? { data: [], error: null }
    return q
  },
})
const IDS = ["QUIG", "SNOW", "ALIN", "ODD", "HELD"]
afterEach(() => vi.restoreAllMocks())

describe("readPinnacleOneOfOnes", () => {
  it("newest sale, not pulled only when the record says so, unknown where there is no record", async () => {
    const m = (await readPinnacleOneOfOnes(fakeDb(), IDS))!
    expect(m.get("QUIG")).toEqual({ usd: 30150, at: "2025-07-26T00:12:14Z", not_pulled: false })
    expect(m.get("SNOW")).toEqual({ usd: null, at: null, not_pulled: true })
    expect(m.get("ALIN")?.not_pulled).toBeNull()
    expect(m.get("ODD")?.not_pulled).toBe(false) // it sold, so somebody pulled it
    expect(m.get("HELD")?.not_pulled).toBe(false)
  })
  it.each(["pinnacle_sales", "pinnacle_catalog", "atlas_edition_supply"])("a failed %s read is no answer at all", async (t) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await readPinnacleOneOfOnes(fakeDb({ [t]: { data: null, error: { message: "timeout" } } }), IDS)).toBeNull()
  })
  it("reads nothing for no pins", async () => {
    expect((await readPinnacleOneOfOnes({ from: () => { throw new Error("no read expected") } }, []))?.size).toBe(0)
  })
})

describe("withLastSales on Pinnacle rows", () => {
  const row = (id: string, one = true) => ({ edition_id: id, collection: "disney_pinnacle", is_one_of_one: one })
  it("puts the sale and the pull state on 1-of-1s only", async () => {
    const r = await withLastSales([row("QUIG"), row("SNOW"), row("many", false)], fakeDb())
    expect(r.ok).toBe(true)
    expect(r.rows).toMatchObject([
      { last_sale_usd: 30150, not_pulled: false }, { last_sale_usd: null, not_pulled: true }, { last_sale_usd: null, not_pulled: null },
    ])
  })
  it("a failed read leaves every row unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await withLastSales([row("SNOW")], fakeDb({ atlas_edition_supply: { data: null, error: { message: "x" } } }))
    expect(r).toMatchObject({ ok: false, rows: [{ last_sale_usd: null, not_pulled: null }] })
  })
})
