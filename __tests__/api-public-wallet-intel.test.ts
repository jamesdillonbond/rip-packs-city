import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/public/wallet-intel. Constructs a module-level
// service-role client via @supabase/supabase-js createClient and wraps the
// get_wallet_intel_summary RPC. Pins the pre-DB Flow-address guard (400), the
// happy path, and the rpc-error paths (a timeout is a retryable 503; anything else a safe 500).

const state: { data: any; error: any; tables: Record<string, { data: any; error: any }>; reads: string[]; delayMs: number } = {
  delayMs: 0,
  data: null,
  error: null,
  tables: {},
  reads: [],
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: () =>
      new Promise((resolve) => setTimeout(() => resolve({ data: state.data, error: state.error }), state.delayMs)),
    // lib/wallet-indexed.ts existence reads: .from(t).select().eq().limit()
    from: (t: string) => ({
      select: () => ({
        eq: (_c: string, v: string) => ({
          limit: async () => {
            state.reads.push(`${t}:${v}`)
            return state.tables[t] ?? { data: [], error: null }
          },
        }),
      }),
    }),
  }),
}))

import { GET } from "@/app/api/public/wallet-intel/route"

const req = (url: string) => ({ nextUrl: new URL(url) }) as any
const BASE = "https://t/api/public/wallet-intel"

beforeEach(() => {
  state.data = null
  state.error = null
  state.tables = { wallet_moments_cache: { data: [{ wallet_address: "x" }], error: null } }
  state.reads = []
  state.delayMs = 0
})

describe("GET /api/public/wallet-intel", () => {
  it("400s when wallet is missing", async () => {
    const res = await GET(req(BASE))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("Flow address")
  })

  it("400s when wallet is not a Flow address", async () => {
    const res = await GET(req(`${BASE}?wallet=0xabc`))
    expect(res.status).toBe(400)
  })

  it("returns the intel object on the happy path", async () => {
    state.data = { rookie_count: 3, trophy_count: 1, highlights: [] }
    const res = await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ rookie_count: 3, trophy_count: 1, highlights: [], indexed: true })
  })

  // 2026-12-21: a whale wallet's COLD read runs 16–30 s (1 s warm); the old 8 s default failed every one.
  it("a 12 s cold whale read answers 200 instead of timing out at the old 8 s bound", async () => {
    vi.useFakeTimers()
    try {
      state.delayMs = 12_000
      state.data = { ts_moments: 52120, rookie_count: 3, trophy_count: 1, highlights: [] }
      const p = GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))
      await vi.advanceTimersByTimeAsync(12_000)
      const res = await p
      expect(res.status).toBe(200)
      expect((await res.json()).ts_moments).toBe(52120)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a read past the 25 s budget is still bounded (an error, never a hang)", async () => {
    vi.useFakeTimers()
    try {
      state.delayMs = 45_000
      state.data = { ts_moments: 1, highlights: [] }
      const p = GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))
      await vi.advanceTimersByTimeAsync(26_000)
      const res = await p
      // a timeout is transient: retryable 503 with Retry-After, never a flat 500
      expect(res.status).toBe(503)
      expect(res.headers.get("Retry-After")).toBe("30")
      const body = await res.json()
      expect(body.code).toBe("timeout")
      expect(body.retryable).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  // #237 (2026-11-08): three states, never two.
  const ZEROS = { wallet: "0xbd94cade097e50ac", ts_moments: 0, ts_fmv: 0, rookie_count: 0, trophy_count: 0, squeezed_count: 0, highlights: [] }

  it("⚠ a wallet RPC never walked is indexed:false with NULL figures, not a complete object of zeros", async () => {
    state.data = ZEROS
    state.tables = {}
    const res = await GET(req(`${BASE}?wallet=0xBD94CADE097E50AC`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.indexed).toBe(false)
    for (const k of ["ts_moments", "ts_fmv", "rookie_count", "trophy_count", "squeezed_count"]) expect(body[k]).toBeNull()
    expect(body.wallet).toBe("0xbd94cade097e50ac")
    // both kinds of evidence were consulted, on the normalised address
    // (after the two finished-read records every request reads first, 2027-01-01)
    expect(state.reads.slice(2)).toEqual(["wallet_moments_cache:0xbd94cade097e50ac", "wmc_clean_walks:0xbd94cade097e50ac"])
  })

  it("a wallet walked clean that holds nothing keeps its measured zeros (indexed:true)", async () => {
    state.data = ZEROS
    state.tables = { wmc_clean_walks: { data: [{ wallet_address: "0xbd94cade097e50ac" }], error: null } }
    const body = await (await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))).json()
    expect(body.indexed).toBe(true)
    expect(body.ts_moments).toBe(0)
  })

  it("⚠ a failed index-state read is a 503, not a claim either way", async () => {
    state.data = ZEROS
    state.tables = { wallet_moments_cache: { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } } }
    const res = await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.indexed).toBeUndefined()
    expect(body.ts_moments).toBeUndefined()
  })

  it("a wallet with moments pays no index read", async () => {
    state.data = { ...ZEROS, ts_moments: 12 }
    const body = await (await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))).json()
    expect(body.indexed).toBe(true)
    expect(state.reads.slice(2)).toEqual([])
  })

  // 2027-01-01: rookie / trophy counts of a part-read Top Shot wallet were stored at the CDN.
  it("counts taken before Top Shot is fully read are not stored; a fully read wallet's are", async () => {
    state.data = { ts_moments: 61, highlights: [] }
    const row = (n: number) => ({ data: [{ collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd", last_found_count: n, last_scanned_at: "2027-01-01T00:00:00Z" }], error: null })
    state.tables = { ...state.tables, wallet_backfill_state: row(5444) }
    expect((await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))).headers.get("Cache-Control")).toBe("no-store")
    state.tables = { ...state.tables, wallet_backfill_state: row(61) }
    expect((await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))).headers.get("Cache-Control")).toContain("s-maxage=300")
  })

  it("500s on an RPC error without passing the driver's message through, and logs it at error level", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      state.error = { message: "internal rpc detail" }
      const res = await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))
      expect(res.status).toBe(500)
      const text = JSON.stringify(await res.json())
      expect(text).not.toContain("internal rpc detail")
      expect(text).toContain('"code":"internal"')
      // the detail reaches the log at error level, where Vercel groups it
      expect(spy.mock.calls.some((c) => String(c[0]).includes("api/public/wallet-intel") && String(c[0]).includes("internal rpc detail"))).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it("answers a statement timeout as a retryable 503", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      state.error = { code: "57014", message: "canceling statement due to statement timeout" }
      const res = await GET(req(`${BASE}?wallet=0xbd94cade097e50ac`))
      expect(res.status).toBe(503)
      const body = await res.json()
      expect(body.retryable).toBe(true)
      expect(JSON.stringify(body)).not.toContain("canceling statement")
    } finally {
      spy.mockRestore()
    }
  })
})
