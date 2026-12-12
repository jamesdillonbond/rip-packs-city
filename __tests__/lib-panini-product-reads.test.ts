import { describe, it, expect, vi } from "vitest"

// lib/panini/product.ts readers (2026-12-11 evening; the file sat at ~39 % statements and the new first-sale read pushed
// the global coverage ratchet under its floor). Pins each reader's three states: ok + row, ok + nothing (hide / 404),
// and a failed read that is never rendered as an empty or zero result.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import {
  toProduct,
  readPaniniProduct,
  readPaniniProductTopPlayers,
  readPaniniProductMarketCap,
  listPaniniProducts,
  readPaniniProductFirstSale,
  readPaniniNewestProducts,
} from "@/lib/panini/product"

type Res = { data?: unknown; error?: { message: string } | null }
function rpcDb(res: Res | (() => never)) {
  const calls: Array<[string, unknown]> = []
  return {
    calls,
    db: {
      rpc: (fn: string, args: unknown) => {
        calls.push([fn, args])
        if (typeof res === "function") return Promise.reject(new Error("network"))
        return Promise.resolve({ data: res.data ?? null, error: res.error ?? null })
      },
    },
  }
}
function fromDb(res: Res) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select: () => q,
    order: () => q,
    range: () => Promise.resolve({ data: res.data ?? null, error: res.error ?? null }),
  }
  return { from: () => q }
}

const ROW = { product_set_id: 2332, product_set_ids: [2332, "x", 2400], name: "2026 WC", slug: "2026-wc", sport: "Soccer", editions: "10", fmv_total_usd: null, computed_at: "2026-12-11T00:00:00Z" }

describe("toProduct", () => {
  it("keeps a null FMV null (never $0) and drops non-integer set ids", () => {
    const p = toProduct(ROW)!
    expect(p.fmv_total_usd).toBeNull()
    expect(p.product_set_ids).toEqual([2332, 2400])
    expect(p.editions).toBe(10)
    expect(p.top_editions).toEqual([])
  })
  it("rejects a row without an id, slug or name", () => {
    expect(toProduct({ ...ROW, slug: null })).toBeNull()
    expect(toProduct({ ...ROW, product_set_id: null })).toBeNull()
  })
})

describe("readPaniniProduct", () => {
  it("ok + product", async () => {
    const r = await readPaniniProduct("2026-wc", rpcDb({ data: ROW }).db)
    expect(r.ok && r.product?.slug).toBe("2026-wc")
  })
  it("no row = ok + null (a 404), an error or a malformed row = ok:false (never a 404)", async () => {
    expect(await readPaniniProduct("x", rpcDb({ data: null }).db)).toEqual({ ok: true, product: null })
    expect((await readPaniniProduct("x", rpcDb({ error: { message: "boom" } }).db)).ok).toBe(false)
    expect((await readPaniniProduct("x", rpcDb({ data: "str" }).db)).ok).toBe(false)
    expect((await readPaniniProduct("x", rpcDb({ data: { name: "n" } }).db)).ok).toBe(false)
    expect((await readPaniniProduct("x", rpcDb(() => { throw new Error() }).db)).ok).toBe(false)
  })
})

describe("readPaniniProductTopPlayers", () => {
  it("drops rows without a player and keeps an unpriced total null", async () => {
    const r = await readPaniniProductTopPlayers("x", rpcDb({ data: [{ player_name: "Messi", editions: 3, fmv_total_usd: null }, { player_name: "" }] }).db)
    expect(r).toEqual({ ok: true, players: [{ player_name: "Messi", editions: 3, priced_editions: 0, fmv_total_usd: null }] })
  })
  it("null = ok + [], an error / non-array / throw = ok:false", async () => {
    expect(await readPaniniProductTopPlayers("x", rpcDb({ data: null }).db)).toEqual({ ok: true, players: [] })
    expect((await readPaniniProductTopPlayers("x", rpcDb({ error: { message: "e" } }).db)).ok).toBe(false)
    expect((await readPaniniProductTopPlayers("x", rpcDb({ data: {} }).db)).ok).toBe(false)
    expect((await readPaniniProductTopPlayers("x", rpcDb(() => { throw new Error() }).db)).ok).toBe(false)
  })
})

describe("readPaniniProductMarketCap", () => {
  it("parses the cap, keeping unknown figures null", async () => {
    const now = Date.parse("2026-12-11T12:00:00Z")
    const r = await readPaniniProductMarketCap("x", rpcDb({ data: { editions: 5, mcap_usd: "120.5", burned: null, refreshed_at: "2026-12-11T11:00:00Z" } }).db, now)
    expect(r.ok).toBe(true)
    expect(r.cap?.mcap_usd).toBe(120.5)
    expect(r.cap?.burned).toBeNull()
    expect(r.cap?.editions).toBe(5)
  })
  it("null = ok + null; an error, array or throw = ok:false", async () => {
    expect(await readPaniniProductMarketCap("x", rpcDb({ data: null }).db)).toEqual({ ok: true, cap: null })
    expect((await readPaniniProductMarketCap("x", rpcDb({ error: { message: "e" } }).db)).ok).toBe(false)
    expect((await readPaniniProductMarketCap("x", rpcDb({ data: [] }).db)).ok).toBe(false)
    expect((await readPaniniProductMarketCap("x", rpcDb(() => { throw new Error() }).db)).ok).toBe(false)
  })
})

describe("listPaniniProducts", () => {
  it("keeps only the newest run's rows", async () => {
    const rows = [
      { name: "A", slug: "a", computed_at: "2026-12-11T02:00:00Z", editions: 3 },
      { name: "B", slug: "b", computed_at: "2026-12-11T01:00:00Z" },
      { name: "C", slug: null, computed_at: "2026-12-11T02:00:00Z" },
    ]
    const r = await listPaniniProducts(fromDb({ data: rows }))
    expect(r?.map((x) => x.slug)).toEqual(["a"])
    expect(r?.[0].fmv_total_usd).toBeNull()
  })
  it("an error or a clamped (1,000-row) page is a failed read (null), never a short list", async () => {
    expect(await listPaniniProducts(fromDb({ error: { message: "e" } }))).toBeNull()
    expect(await listPaniniProducts(fromDb({ data: Array.from({ length: 1000 }, () => ({})) }))).toBeNull()
  })
})

describe("readPaniniProductFirstSale", () => {
  it("returns the earliest sale and passes the set ids", async () => {
    const { db, calls } = rpcDb({ data: "2022-01-05T00:00:00Z" })
    expect(await readPaniniProductFirstSale([1, 2], db)).toBe("2022-01-05T00:00:00Z")
    expect(calls).toEqual([["get_panini_product_first_sale", { p_set_ids: [1, 2] }]])
  })
  it("no ids skips the read; an error, empty or throw is null (no licence claim)", async () => {
    const { db, calls } = rpcDb({ data: "x" })
    expect(await readPaniniProductFirstSale([], db)).toBeNull()
    expect(calls).toEqual([])
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await readPaniniProductFirstSale([1], rpcDb({ error: { message: "e" } }).db)).toBeNull()
    expect(await readPaniniProductFirstSale([1], rpcDb({ data: "" }).db)).toBeNull()
    expect(await readPaniniProductFirstSale([1], rpcDb(() => { throw new Error() }).db)).toBeNull()
    spy.mockRestore()
  })
})

describe("readPaniniNewestProducts", () => {
  function db(res: Res) {
    const seen: Record<string, unknown[]> = {}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = {
      select: (...a: unknown[]) => ((seen.select = a), q),
      gte: (...a: unknown[]) => ((seen.gte = a), q),
      order: () => q,
      limit: () => Promise.resolve({ data: res.data ?? null, error: res.error ?? null }),
    }
    return { seen, db: { from: () => q } }
  }
  it("reads products whose first sale is within the window and drops malformed rows", async () => {
    const now = Date.parse("2026-12-12T00:00:00Z")
    const { db: d, seen } = db({ data: [{ slug: "a", name: "A", sport: null, first_sale_at: "2026-12-10T15:00:00Z" }, { slug: "b", name: "B", first_sale_at: null }] })
    const r = await readPaniniNewestProducts(120, 8, d, now)
    expect(r).toEqual([{ slug: "a", name: "A", sport: null, first_sale_at: "2026-12-10T15:00:00Z" }])
    expect(seen.gte).toEqual(["first_sale_at", new Date(now - 120 * 86_400_000).toISOString()])
  })
  it("an error is null (a failed read), never []", async () => {
    expect(await readPaniniNewestProducts(120, 8, db({ error: { message: "e" } }).db)).toBeNull()
  })
})
