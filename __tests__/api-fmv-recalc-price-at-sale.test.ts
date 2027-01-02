import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { makeInstrumentedSupabaseFixture } from "./helpers/route-harness"

// A re-price deletes the day's earlier snapshots, so the price a sale sold against has to be kept
// before this run writes anything (2027-01-01). What must hold:
//   - the capture runs before the first snapshot insert and before the purge;
//   - a failed capture never stops pricing, and is recorded as a failure, not as 0 rows.

const state = vi.hoisted(() => ({ afterCbs: [] as Array<() => unknown>, sb: null as unknown }))
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))
vi.mock("@/lib/pipeline-chain", () => ({ fireNextPipelineStep: async () => {} }))

const { POST } = await import("@/app/api/fmv-recalc/route")
const TOPSHOT = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

async function run(capture: { data: unknown; error: unknown }) {
  const spy = makeInstrumentedSupabaseFixture({
    pipeline_runs: { data: null, error: null },
    "rpc:capture_topshot_price_at_sale": capture as never,
    "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed" }], error: null },
    "rpc:fmv_recalc_hot_editions": { data: [], error: null },
    editions: { data: [{ id: "ed", tier: "COMMON", circulation_count: 1000, external_id: "1:100", jersey_number: null }], error: null },
    sales_market: {
      data: [1, 3, 6, 10].map((d, i) => ({
        edition_id: "ed", collection_id: TOPSHOT, price_usd: 10, sold_at: daysAgo(d), serial_number: 300 + i,
      })),
      error: null,
    },
    edition_offers: { data: [], error: null },
    fmv_snapshots: { data: [], error: null },
    "rpc:query_sql": { data: [], error: null },
    "rpc:log_pipeline_run": { data: null, error: null },
  })
  const order: string[] = []
  const sb = spy.fixture as { from: (t: string) => Record<string, unknown>; rpc: (n: string, a?: unknown) => unknown }
  const from = sb.from.bind(sb)
  const rpc = sb.rpc.bind(sb)
  sb.rpc = (n, a) => (order.push(n), rpc(n, a))
  sb.from = (t) => {
    const b = from(t)
    if (t === "fmv_snapshots") {
      const insert = b.insert as (r: unknown) => unknown
      b.insert = (r: unknown) => (order.push("insert:fmv_snapshots"), insert.call(b, r))
    }
    return b
  }
  state.sb = sb
  await POST(new NextRequest("https://t/api/fmv-recalc", {
    method: "POST",
    headers: new Headers({ "content-type": "application/json", authorization: "Bearer ingest-secret" }),
    body: "{}",
  }))
  for (const cb of state.afterCbs.splice(0)) await cb()
  const last = spy.rpcCalls.filter((c) => c.name === "log_pipeline_run").at(-1)?.args as { p_extra: Record<string, unknown> }
  return { order, extra: last.p_extra }
}

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "ingest-secret"
  state.afterCbs.length = 0
})

describe("fmv-recalc keeps the price at the sale", () => {
  it("captures before any snapshot is written or purged", async () => {
    const { order, extra } = await run({ data: 7, error: null })
    const at = order.indexOf("capture_topshot_price_at_sale")
    const firstWrite = order.findIndex((o) => o === "insert:fmv_snapshots" || o.startsWith("purge_fmv_snapshots"))
    expect(at).toBeGreaterThanOrEqual(0)
    expect(firstWrite).toBeGreaterThan(at)
    expect(extra).toMatchObject({ price_at_sale_rows: 7, price_at_sale_error: null })
  })

  it("prices as usual when the capture fails, and never records the failure as 0", async () => {
    const { order, extra } = await run({ data: null, error: { message: "boom" } })
    expect(order).toContain("insert:fmv_snapshots")
    expect(extra.price_at_sale_rows).toBeNull()
    expect(extra.price_at_sale_error).toBe("boom")
  })
})
