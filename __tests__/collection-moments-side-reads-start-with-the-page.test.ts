import { describe, it, expect, beforeEach, vi } from "vitest"
import { makeSupabaseFixture } from "./helpers/route-harness"

// 2026-11-30 (activity review, KnotBean's 9,208-Moment binder): the total-value
// read and the acquisition-stats read used to start only AFTER the page read
// returned, so a whale binder paid all three back to back. They must now be
// IN FLIGHT while the page read is still pending. The page read below never
// resolves until both side reads have been issued — if the route awaits the
// page first, the gate never opens and this test times out instead of passing.

const state = vi.hoisted(() => ({ sb: null as unknown }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))
vi.mock("@/lib/chains/flow/topshot", () => ({ topshotGraphql: async () => ({}) }))

import { GET } from "@/app/api/collection-moments/route"
import { __resetUpstreamCircuits } from "@/lib/upstream/host-circuit"

const req = (u: string) => ({ nextUrl: new URL(u) }) as never
const WALLET = "0xbd94cade097e50ac"

beforeEach(() => { __resetUpstreamCircuits() })

describe("GET /api/collection-moments — side reads overlap the page read", () => {
  it("issues get_wallet_total_fmv and get_acquisition_stats before the page read resolves", async () => {
    const base = makeSupabaseFixture({
      "rpc:get_wallet_total_fmv": { data: 123.45, error: null },
      "rpc:get_acquisition_stats": { data: null, error: null },
    } as never) as Record<string, unknown> & { rpc: (n: string, a?: unknown) => unknown }
    const issued: string[] = []
    let openGate: () => void = () => {}
    const gate = new Promise<void>((r) => { openGate = r })
    const maybeOpen = () => {
      if (issued.includes("get_wallet_total_fmv") && issued.includes("get_acquisition_stats")) openGate()
    }
    state.sb = new Proxy(base, {
      get(t, prop) {
        if (prop !== "rpc") return t[prop as string]
        return (name: string, args?: unknown) => {
          issued.push(name)
          if (name === "get_wallet_moments_with_fmv") {
            return gate.then(() => ({ data: { moments: [], total_count: 0 }, error: null }))
          }
          const r = t.rpc(name, args)
          maybeOpen()
          return r
        }
      },
    })

    const res = await GET(req(`http://x/api/collection-moments?wallet=${WALLET}`))
    expect(res.status).toBe(200)
    expect(issued).toContain("get_wallet_moments_with_fmv")
    expect(issued).toContain("get_wallet_total_fmv")
    expect(issued).toContain("get_acquisition_stats")
    const body = await res.json()
    expect(body.total_fmv).toBe(123.45)
  }, 5000)

  it("totals=0 reads the page alone and says null, never 0, for what it did not read", async () => {
    const base = makeSupabaseFixture({
      "rpc:get_wallet_moments_with_fmv": { data: { moments: [], total_count: 930 }, error: null },
      "rpc:get_wallet_total_fmv": { data: 123.45, error: null },
    } as never) as Record<string, unknown> & { rpc: (n: string, a?: unknown) => unknown }
    const issued: string[] = []
    state.sb = new Proxy(base, {
      get: (t, prop) => prop !== "rpc" ? t[prop as string] : (name: string, args?: unknown) => { issued.push(name); return t.rpc(name, args) },
    })
    const res = await GET(req(`http://x/api/collection-moments?wallet=${WALLET}&page=2&limit=200&totals=0`))
    expect(res.status).toBe(200)
    expect(issued).toEqual(["get_wallet_moments_with_fmv"])
    const body = await res.json()
    expect(body.total_count).toBe(930)
    expect(body.total_fmv).toBeNull()
    expect(body.acquisitionStats).toBeNull()
  })
})
