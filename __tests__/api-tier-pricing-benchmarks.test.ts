import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/tier-pricing-benchmarks. Wraps
// get_tier_pricing_benchmarks; an unknown collection slug → 400 (getCollectionUuid),
// a valid slug returns the benchmarks payload, and an RPC error → 500. Mocks
// supabaseAdmin.rpc.
//
// 2026-12-04: empty benchmarks are followed by one read of cached_listings_v2 (see
// lib/market/edition-book.ts). `book` is that read's answer.

const rpc: { data: any; error: any } = { data: {}, error: null }
const book: { data: any; error: any; reads: number } = { data: [{ edition_id: "e1" }], error: null, reads: 0 }
vi.mock("@/lib/supabase", () => {
  const chain: any = {
    select: () => chain, eq: () => chain, is: () => chain, not: () => chain,
    limit: async () => { book.reads++; return { data: book.data, error: book.error } },
  }
  return { supabaseAdmin: { rpc: async () => ({ data: rpc.data, error: rpc.error }), from: () => chain } }
})

import { GET } from "@/app/api/tier-pricing-benchmarks/route"

const req = (u: string) => ({ nextUrl: new URL(u) }) as any

beforeEach(() => { rpc.data = {}; rpc.error = null; book.data = [{ edition_id: "e1" }]; book.error = null; book.reads = 0 })

describe("GET /api/tier-pricing-benchmarks", () => {
  it("400s on an unknown collection", async () => {
    expect((await GET(req("https://t/api/tier-pricing-benchmarks"))).status).toBe(400)
    expect((await GET(req("https://t/api/tier-pricing-benchmarks?collection=not-real"))).status).toBe(400)
  })

  it("returns benchmarks for a valid collection, without asking whether a book exists", async () => {
    rpc.data = { RARE: { count: 5, floor: 10 } }
    const res = await GET(req("https://t/api/tier-pricing-benchmarks?collection=laliga-golazos"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.collection).toBe("laliga-golazos")
    expect(body.benchmarks.RARE.count).toBe(5)
    expect(book.reads).toBe(0)
  })

  it("500s on an RPC error", async () => {
    rpc.error = { message: "db" }
    expect((await GET(req("https://t/api/tier-pricing-benchmarks?collection=nba-top-shot"))).status).toBe(500)
  })

  it("empty benchmarks over a collection that HAS a book are published as empty", async () => {
    const res = await GET(req("https://t/api/tier-pricing-benchmarks?collection=laliga-golazos"))
    expect(res.status).toBe(200)
    expect((await res.json()).benchmarks).toEqual({})
    expect(book.reads).toBe(1)
  })

  it("empty benchmarks over a collection with NO book are refused, with no benchmarks key", async () => {
    book.data = []
    const res = await GET(req("https://t/api/tier-pricing-benchmarks?collection=nba-top-shot"))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe("unsupported_collection")
    expect(body).not.toHaveProperty("benchmarks")
  })

  it("a book probe that fails is a failed read, not empty benchmarks and not a refusal", async () => {
    book.data = null
    book.error = { message: "timeout", code: "57014" }
    const res = await GET(req("https://t/api/tier-pricing-benchmarks?collection=ufc"))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.json()).not.toHaveProperty("benchmarks")
  })
})
