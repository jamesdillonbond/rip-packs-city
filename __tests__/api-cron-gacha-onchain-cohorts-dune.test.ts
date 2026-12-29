import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"

// GET/POST /api/cron/gacha-onchain-cohorts-dune — the Dune lane behind the on-chain gacha returns board (2026-12-14).
// Pins:
//   - auth guard (401); an unset or non-numeric GACHA_COHORTS_QUERY_ID logs ok:false and 503s with no walk (INERT);
//   - the spend gate stops on a disabled lane / paused budget before any Dune call;
//   - days_back is clamped and forwarded as query_parameters;
//   - happy path: execute → status → results → upsert, ok:true with rows_written = rows the upsert RETURNED;
//   - every failure face fails the RUN: an unparseable row, a short walk, a foreign execution id, an upsert error,
//     an upsert that returns fewer rows than offered.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  rpc: {} as Record<string, (args: Record<string, unknown>) => { data: unknown; error: { message: string } | null }>,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  newest: { data: [] as Array<{ pull_date: string }> | null, error: null as { message: string } | null },
  upserts: [] as Array<{ table: string; rows: Array<Record<string, unknown>>; onConflict?: string }>,
  upsertResult: null as null | ((rows: unknown[]) => { data: unknown; error: { message: string } | null }),
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: vi.fn(async () => undefined) }))
vi.mock("@/lib/dune/budget", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dune/budget")>()),
  recordDuneUsage: vi.fn(async () => undefined),
}))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args })
      const h = state.rpc[name]
      return h ? h(args) : { data: null, error: null }
    },
    from: (table: string) => ({
      select: () => ({ order: () => ({ limit: async () => state.newest }) }),
      upsert: (rows: Array<Record<string, unknown>>, opts?: { onConflict?: string }) => ({
        select: async () => {
          state.upserts.push({ table, rows, onConflict: opts?.onConflict })
          return state.upsertResult ? state.upsertResult(rows) : { data: rows.map(() => ({ pull_date: "x" })), error: null }
        },
      }),
    }),
  },
}))

const mod = await import("@/app/api/cron/gacha-onchain-cohorts-dune/route")

const ret = (over: Record<string, unknown> = {}) => ({
  pull_date: "2026-12-05",
  path: "pack_contract",
  price_usd: 25,
  cards_pulled: 100,
  usdc_paid: 2500,
  cards_sold_back_7d: 96,
  usdc_back_7d: 1875,
  ...over,
})
const relayer = { pull_date: "2026-12-05", path: "relayer", price_usd: 0, cards_pulled: 15607, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null }

type Resp = { status?: number; json?: unknown }
function stubProxy(routes: { execute?: Resp; status?: Resp[]; results?: Resp[] }) {
  const idx = { status: 0, results: 0 }
  const calls: Array<{ url: string; body?: string }> = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined })
      let r: Resp
      if (url.includes("/execute")) r = routes.execute ?? { json: { execution_id: "EX1" } }
      else if (url.includes("/status")) {
        const l = routes.status ?? [{ json: { state: "QUERY_STATE_COMPLETED" } }]
        r = l[Math.min(idx.status++, l.length - 1)]
      } else {
        const l = routes.results ?? [{ json: { execution_id: "EX1", result: { rows: [], metadata: { total_row_count: 0 } } } }]
        r = l[Math.min(idx.results++, l.length - 1)]
      }
      const status = r.status ?? 200
      return { ok: status >= 200 && status < 300, status, json: async () => r.json ?? {} } as unknown as Response
    }),
  )
  return calls
}

function req(query: string, auth: string | null = "Bearer test-ingest-token"): NextRequest {
  return new NextRequest(`https://x.test/api/cron/gacha-onchain-cohorts-dune${query}`, {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
  })
}

async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  for (const cb of cbs) {
    let settled = false
    const p = Promise.resolve()
      .then(cb)
      .finally(() => {
        settled = true
      })
    let guard = 0
    while (!settled) {
      if (++guard > 500) throw new Error("after() work did not settle")
      await vi.advanceTimersByTimeAsync(15_000)
    }
    await p
  }
}

const logArgs = () =>
  state.rpcCalls.find((c) => c.name === "log_pipeline_run")?.args as { p_ok: boolean; p_rows_found: number; p_rows_written: number; p_error: string | null; p_extra: Record<string, unknown> }

const BUDGET_OK = { configured: true, paused: false, pipeline_enabled: true, can_start: false, datapoints_allowed_now: 0, rows_allowed_now: 250000, min_start_datapoints: 0, credits_est_left: 3800 }

const results = (rows: unknown[], over: Record<string, unknown> = {}) => [
  { json: { execution_id: "EX1", result: { rows, metadata: { total_row_count: rows.length, column_names: ["a", "b", "c", "d", "e", "f", "g"] } }, ...over } },
]

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "test-ingest-token"
  process.env.CRON_SECRET = "test-cron-secret"
  process.env.DUNE_PROXY_URL = "https://dune-proxy.example/"
  process.env.DUNE_PROXY_SECRET = "s"
  process.env.GACHA_COHORTS_QUERY_ID = "9400001"
  state.afterCbs.length = 0
  state.newest = { data: [], error: null }
  state.rpc = { dune_budget_status: () => ({ data: BUDGET_OK, error: null }) }
  state.rpcCalls = []
  state.upserts = []
  state.upsertResult = null
  vi.useFakeTimers()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete process.env.GACHA_COHORTS_QUERY_ID
})

describe("gacha-onchain-cohorts-dune — gates", () => {
  it("401s without a bearer", async () => {
    expect((await mod.POST(req("", null))).status).toBe(401)
  })
  it("is INERT with no query id: 503, logged ok:false, no walk", async () => {
    delete process.env.GACHA_COHORTS_QUERY_ID
    const calls = stubProxy({})
    const res = await mod.POST(req(""))
    expect(res.status).toBe(503)
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_extra.skipped).toBe("dune_not_configured")
    expect(state.afterCbs).toHaveLength(0)
    expect(calls).toHaveLength(0)
  })
  it("treats a non-numeric query id as unconfigured", async () => {
    process.env.GACHA_COHORTS_QUERY_ID = "abc"
    expect((await mod.POST(req(""))).status).toBe(503)
  })
  it("stops at a disabled lane before any Dune call", async () => {
    state.rpc.dune_budget_status = () => ({ data: { ...BUDGET_OK, pipeline_enabled: false }, error: null })
    const calls = stubProxy({})
    const res = await mod.POST(req(""))
    expect(res.status).toBe(202)
    expect((await res.json()).skipped).toBe("budget")
    expect(state.afterCbs).toHaveLength(0)
    expect(calls).toHaveLength(0)
  })
  it("stops (ok:false) when the budget is unreadable", async () => {
    state.rpc.dune_budget_status = () => ({ data: null, error: { message: "boom" } })
    const res = await mod.POST(req(""))
    expect((await res.json()).ok).toBe(false)
    expect(state.afterCbs).toHaveLength(0)
  })
  it("stops when the budget is paused", async () => {
    state.rpc.dune_budget_status = () => ({ data: { ...BUDGET_OK, paused: true }, error: null })
    const res = await mod.POST(req(""))
    expect((await res.json()).reason).toMatch(/paused/)
  })
})

describe("gacha-onchain-cohorts-dune — walk", () => {
  it("writes every row and logs rows_written from the upsert's RETURN", async () => {
    const calls = stubProxy({ results: results([ret(), ret({ price_usd: 2, cards_pulled: 42000, usdc_paid: 84000, cards_sold_back_7d: 41000, usdc_back_7d: 60000 }), relayer]) })
    const res = await mod.POST(req(""))
    expect(res.status).toBe(202)
    await runDeferred()
    const log = logArgs()
    expect(log.p_error).toBeNull()
    expect(log.p_ok).toBe(true)
    expect(log.p_rows_found).toBe(3)
    expect(log.p_rows_written).toBe(3)
    expect(state.upserts[0].table).toBe("gacha_onchain_cohorts")
    expect(state.upserts[0].onConflict).toBe("platform,path,pull_date,price_usd")
    expect(state.upserts[0].rows[0]).toMatchObject({ platform: "courtyard", chain: "polygon", dune_query_id: "9400001", dune_execution_id: "EX1" })
    // the relayer row carries NO money columns — never a fabricated 0
    expect(state.upserts[0].rows[2]).toMatchObject({ path: "relayer", price_usd: 0, usdc_paid: null, usdc_back_7d: null })
    const ex = calls.find((c) => c.url.includes("/execute"))
    expect(JSON.parse(ex?.body ?? "{}")).toEqual({ query_parameters: { days_back: 3 } })
  })
  it("skips pull dates before COHORT_FLOOR (no buyback-router data) — never writes a false 0 %", async () => {
    stubProxy({ results: results([ret({ pull_date: "2026-10-20", cards_sold_back_7d: 0, usdc_back_7d: 0 }), ret()]) })
    await mod.POST(req("?days_back=60"))
    await runDeferred()
    expect(logArgs().p_ok).toBe(true)
    expect(logArgs().p_rows_written).toBe(1)
    expect(logArgs().p_extra.rows_before_floor).toBe(1)
    expect(state.upserts[0].rows.map((r) => r.pull_date)).toEqual(["2026-12-05"])
  })
  it("clamps a backfill days_back to 60 and forwards it", async () => {
    const calls = stubProxy({ results: results([ret()]) })
    await mod.POST(req("?days_back=999"))
    await runDeferred()
    const ex = calls.find((c) => c.url.includes("/execute"))
    expect(JSON.parse(ex?.body ?? "{}").query_parameters.days_back).toBe(60)
  })
  it("fails the run on an unparseable row and writes nothing", async () => {
    stubProxy({ results: results([ret(), ret({ cards_sold_back_7d: 500 })]) })
    await mod.POST(req(""))
    await runDeferred()
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_error).toMatch(/failed to parse/)
    expect(logArgs().p_rows_written).toBe(0)
    expect(state.upserts).toHaveLength(0)
  })
  it("fails the run on a short walk", async () => {
    stubProxy({ results: [{ json: { execution_id: "EX1", result: { rows: [ret()], metadata: { total_row_count: 5 } } } }] })
    await mod.POST(req(""))
    await runDeferred()
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_error).toMatch(/received 1 of 5/)
  })
  it("refuses results from another execution", async () => {
    stubProxy({ results: results([ret()], { execution_id: "OLD" }) })
    await mod.POST(req(""))
    await runDeferred()
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_error).toMatch(/OLD/)
    expect(state.upserts).toHaveLength(0)
  })
  it("fails the run on a failed execution", async () => {
    stubProxy({ status: [{ json: { state: "QUERY_STATE_FAILED", error: "syntax" } }] })
    await mod.POST(req(""))
    await runDeferred()
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_error).toMatch(/FAILED/)
  })
  it("fails the run on an upsert error", async () => {
    stubProxy({ results: results([ret()]) })
    state.upsertResult = () => ({ data: null, error: { message: "check violation" } })
    await mod.POST(req(""))
    await runDeferred()
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_error).toMatch(/upsert: check violation/)
    expect(logArgs().p_rows_written).toBe(0)
  })
  it("fails the run when the upsert returns fewer rows than offered", async () => {
    stubProxy({ results: results([ret(), ret({ price_usd: 5 })]) })
    state.upsertResult = () => ({ data: [{ pull_date: "x" }], error: null })
    await mod.POST(req(""))
    await runDeferred()
    expect(logArgs().p_ok).toBe(false)
    expect(logArgs().p_error).toMatch(/returned 1 of 2/)
  })
  it("asks for every closed day since the newest stored one, not just the daily 3", async () => {
    const d = new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10)
    state.newest = { data: [{ pull_date: d }], error: null }
    const calls = stubProxy({ results: results([ret()]) })
    await mod.POST(req("?days_back=3"))
    await runDeferred()
    expect(JSON.parse(calls.find((c) => c.url.includes("/execute"))?.body ?? "{}").query_parameters.days_back).toBe(20)
    expect(logArgs().p_extra).toMatchObject({ days_back: 20, days_back_requested: 3 })
  })
  it("stops, spending nothing, when the newest stored date cannot be read", async () => {
    state.newest = { data: null, error: { message: "statement timeout" } }
    const calls = stubProxy({})
    const res = await mod.POST(req(""))
    expect(res.status).toBe(503)
    expect(calls).toEqual([])
    expect(logArgs().p_ok).toBe(false)
  })
})
