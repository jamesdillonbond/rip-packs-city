// The 30-day sales total above Transaction History (2026-12-31). It must never show a profit summed over part of the sales.
import { describe, expect, it } from "vitest"
import { readSaleSummary, summarizeSales } from "@/lib/wallet/sale-summary"

const TS = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const NOW = Date.parse("2026-12-31T18:00:00Z")
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString()
const sell = (id: number, d: number, usd = 5) => ({ kind: "moment_sell", occurred_at: daysAgo(d), collection_id: TS, nft_id: String(id), amount_usd: usd })
const FAIL = { data: null, error: { message: "canceling statement due to statement timeout" } }

// `pages[i]` answers the i-th page of sales; `tables` answers the cost reads.
function db(pages: unknown[], tables: Record<string, unknown> = {}) {
  const offsets: number[] = []
  return {
    offsets,
    rpc(_: string, a: { p_offset: number }) { offsets.push(a.p_offset); const p = pages[a.p_offset / 200]; return Promise.resolve(Array.isArray(p) ? { data: { events: p }, error: null } : p) },
    from(t: string) {
      const b: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in"]) b[m] = () => b
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve(tables[t] ?? { data: [], error: null }).then(ok)
      return b
    },
  }
}
const buys = (rows: Array<[number, number]>) => ({ sales: { data: rows.map(([id, usd]) => ({ nft_id: String(id), collection_id: TS, price_usd: usd, sold_at: "2025-01-01T00:00:00Z" })), error: null } })

describe("readSaleSummary", () => {
  it("adds up the last 30 days, with profit only on the sales whose cost is known", async () => {
    const c = db([[sell(1, 1, 10), sell(2, 5, 4), sell(3, 29, 2.5), sell(4, 31, 900)]], buys([[1, 3], [2, 6.5], [4, 1]]))
    expect(await readSaleSummary(c, "0xme", 1000, NOW)).toEqual({
      days: 30, sales: 3, sold_usd: 16.5, priced: 2, paid_usd: 9.5, profit_usd: 4.5, costs_failed: false, capped: false,
    })
    expect(c.offsets).toEqual([0])
  })
  it("reads on until a page reaches past 30 days", async () => {
    const full = (from: number, d: number) => Array.from({ length: 200 }, (_, i) => sell(from + i, d))
    const c = db([full(0, 1), full(200, 40), full(400, 50)])
    expect(await readSaleSummary(c, "0xme", 1000, NOW)).toMatchObject({ sales: 200, capped: false })
    expect(c.offsets).toEqual([0, 200])
    const big = db(Array.from({ length: 9 }, (_, p) => full(p * 200, 1)))
    expect(await readSaleSummary(big, "0xme", 1000, NOW)).toMatchObject({ sales: 1000, capped: true })
  })
  it("a failed page of sales is an error, never a smaller total", async () => {
    const full = Array.from({ length: 200 }, (_, i) => sell(i, 1))
    await expect(readSaleSummary(db([full, FAIL]), "0xme", 1000, NOW)).rejects.toMatchObject({ message: FAIL.error.message })
  })
  it("a cost that could not be read leaves no profit figure at all", async () => {
    const r = await readSaleSummary(db([[sell(1, 1), sell(2, 1)]], { ...buys([[1, 3]]), wallet_chain_history: FAIL }), "0xme", 1000, NOW)
    expect(r).toMatchObject({ sales: 2, sold_usd: 10, priced: null, paid_usd: null, profit_usd: null, costs_failed: true })
  })
  it("a loss is negative, and a sale with no price or no known cost adds nothing to it", () => {
    const paid = (usd: number | null) => ({ kind: usd == null ? "pack" as const : "paid" as const, usd, acquired_at: null })
    expect(summarizeSales([{ kind: "s", amount_usd: "1.10", cost: paid(3) }, { kind: "s", amount_usd: 9, cost: paid(null) }, { kind: "s", amount_usd: null, cost: paid(2) }], false, false))
      .toMatchObject({ sales: 3, sold_usd: 10.1, priced: 1, paid_usd: 3, profit_usd: -1.9 })
  })
})
