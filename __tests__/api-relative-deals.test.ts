import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/relative-deals (GET). getCollectionUuid stays
// real (pure): an unknown/empty collection slug → 400 before any DB call. The
// get_relative_deals RPC is reached via @/lib/supabase's supabaseAdmin.rpc seam;
// pins the happy path (valid slug) and the RPC error → 500.
//
// 2026-12-04: an EMPTY ranking is followed by one read of cached_listings_v2 (does this collection
// have any open listing with an edition id?). On prod only All Day and Golazos do; the route had
// been answering `count: 0, deals: []` for the other five. `book` is that read's answer.

const state: { data: any; error: any } = { data: [], error: null }
const book: { data: any; error: any; reads: number; filters: string[] } = { data: [{ edition_id: "e1" }], error: null, reads: 0, filters: [] }

vi.mock("@/lib/supabase", () => {
  const chain: any = {
    select: () => chain,
    eq: (c: string, v: string) => { book.filters.push(`${c}=${v}`); return chain },
    is: (c: string, v: unknown) => { book.filters.push(`${c} is ${v}`); return chain },
    not: (c: string, op: string, v: unknown) => { book.filters.push(`${c} not ${op} ${v}`); return chain },
    limit: async () => { book.reads++; return { data: book.data, error: book.error } },
  }
  return {
    supabaseAdmin: {
      rpc: async () => ({ data: state.data, error: state.error }),
      from: (t: string) => { book.filters.push(`from ${t}`); return chain },
    },
  }
})

import { GET } from "@/app/api/relative-deals/route"

const req = (url: string) => ({ nextUrl: new URL(url) }) as any

beforeEach(() => {
  state.data = []
  state.error = null
  book.data = [{ edition_id: "e1" }]
  book.error = null
  book.reads = 0
  book.filters = []
})

describe("GET /api/relative-deals", () => {
  it("400s on an unknown collection slug", async () => {
    const res = await GET(req("https://t/api/relative-deals"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("unknown collection")
  })

  it("returns deals for a valid collection, without asking whether a book exists", async () => {
    state.data = [{ listing_id: "l1", discount_pct: 22 }]
    const res = await GET(
      req("https://t/api/relative-deals?collection=laliga-golazos&minDiscount=15&limit=25")
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.collection).toBe("laliga-golazos")
    expect(body.minDiscount).toBe(15)
    expect(body.count).toBe(1)
    expect(body.deals).toHaveLength(1)
    expect(book.reads).toBe(0)
  })

  it("500s on an RPC error", async () => {
    state.error = { message: "boom" }
    const res = await GET(req("https://t/api/relative-deals?collection=ufc"))
    expect(res.status).toBe(500)
    // The driver message must NOT be published — lib/api-error.ts classifies it.
    expect((await res.json()).error).not.toContain("boom")
  })

  it("an empty ranking over a collection that HAS a book is a real 0 deals", async () => {
    const res = await GET(req("https://t/api/relative-deals?collection=laliga-golazos&minDiscount=10"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.count).toBe(0)
    expect(body.deals).toEqual([])
    expect(book.reads).toBe(1)
    // The probe reads this collection's OPEN, edition-linked rows — not the whole table.
    expect(book.filters).toContain("from cached_listings_v2")
    expect(book.filters).toContain("collection_id=06248cc4-b85f-47cd-af67-1855d14acd75")
    expect(book.filters).toContain("completed_at is null")
    expect(book.filters).toContain("edition_id not is null")
  })

  it("an empty ranking over a collection with NO book is refused: no count, no deals, no collection name", async () => {
    book.data = []
    const res = await GET(req("https://t/api/relative-deals?collection=nba-top-shot"))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe("unsupported_collection")
    expect(body).not.toHaveProperty("deals")
    expect(body).not.toHaveProperty("count")
    expect(body).not.toHaveProperty("collection")
  })

  it("a book probe that fails is a failed read — neither 0 deals nor a refusal", async () => {
    book.data = null
    book.error = { message: "canceling statement due to statement timeout", code: "57014" }
    const res = await GET(req("https://t/api/relative-deals?collection=ufc"))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body).not.toHaveProperty("deals")
    expect(body.error).not.toBe("unsupported_collection")
  })
})
