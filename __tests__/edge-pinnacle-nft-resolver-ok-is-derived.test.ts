import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"

// ── pinnacle-nft-resolver: a run's `ok` is DERIVED from whether its work landed ──
//
// WHY THIS EXISTS (2026-12-22, handoff "Pinnacle sales without a pin", item 3).
// Through resolver v10, every run that reached the end logged `ok: true`, whatever happened.
// That covered a failed map write (`batch_upsert_err`, the lane's only write), a failed sale
// promotion (`promote_err`), a stub-edition error swallowed by a bare `catch {}`, and a run
// where every chain lookup threw. It also never read the `{ error }` that `log_pipeline_run`
// returns. This is the R120 shape CLAUDE.md names: a swallowed write error plus a hardcoded ok.
// 804 runs in 72 h showed none of these paths firing; the defect was latent, not live.
//
// ── WHY THE MODULE IS EXECUTED, NOT GREPPED ────────────────────────────────────────────
// A text pin on `ok: runOk` would pass for a `runOk` that is always true. So this transpiles
// the SHIPPED file and drives its `Deno.serve` handler with a stub client and a stub Flow
// REST, then asserts on the run row it writes. The load-bearing claims are the NEGATIVES:
// a failed write is NOT logged ok, and its rows_written is NOT a measured 0.

const SRC_PATH = path.resolve(__dirname, "../supabase/functions/pinnacle-nft-resolver/index.ts")

type Rpc = (name: string, params?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>

function load(rpc: Rpc, flow: (nftId: string) => "edition" | "none" | "throw") {
  const src = readFileSync(SRC_PATH, "utf8")
  if (!src.includes('rpc("log_pipeline_run"')) throw new Error("pinnacle-nft-resolver no longer calls log_pipeline_run — this test inspects nothing")
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  let handler: ((req: Request) => Promise<Response>) | null = null
  const Deno = {
    env: { get: (k: string) => ({ INGEST_SECRET_TOKEN: "tok", SUPABASE_URL: "http://stub", SUPABASE_SERVICE_ROLE_KEY: "stub" } as Record<string, string>)[k] },
    serve: (h: (req: Request) => Promise<Response>) => { handler = h },
  }
  const client = { rpc }
  const req = (m: string) => {
    if (m === "@supabase/supabase-js") return { createClient: () => client }
    throw new Error(`unexpected import ${m}`)
  }
  const fetchStub = async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { arguments: string[] }
    const nftId = (JSON.parse(atob(body.arguments[0])) as { value: string }).value
    const mode = flow(nftId)
    if (mode === "throw") return new Response("boom", { status: 500 })
    const editionKey = mode === "edition"
      ? { type: "Optional", value: { type: "String", value: "r:v:p" } }
      : { type: "Optional", value: null }
    const payload = { type: "Struct", value: { fields: [{ name: "editionKey", value: editionKey }] } }
    return new Response(`"${btoa(JSON.stringify(payload))}"`, { status: 200 })
  }
  const cjs = { exports: {} }
  new Function("require", "module", "exports", "Deno", "fetch", js)(req, cjs, cjs.exports, Deno, fetchStub)
  if (!handler) throw new Error("the module did not register a Deno.serve handler")
  return (h => () => h(new Request("http://x/?batch=2", { headers: { Authorization: "Bearer tok" } })))(handler as (req: Request) => Promise<Response>)
}

function harness(over: Partial<Record<string, Awaited<ReturnType<Rpc>>>>, flow: (id: string) => "edition" | "none" | "throw") {
  const runs: Record<string, unknown>[] = []
  const base: Record<string, Awaited<ReturnType<Rpc>>> = {
    pinnacle_get_unresolved_batch_v2: { data: [{ nft_id: "1", source: "sales", hint_address: "0x0000000000000001" }, { nft_id: "2", source: "sales", hint_address: "0x0000000000000002" }], error: null },
    pinnacle_upsert_nft_map_batch: { data: { inserted: 2, updated: 0 }, error: null },
    backfill_missing_pinnacle_editions: { data: { created: 0 }, error: null },
    backfill_pinnacle_sale_editions: { data: 0, error: null },
    log_pipeline_run: { data: 1, error: null },
    ...over,
  }
  const rpc: Rpc = async (name, params) => {
    if (name === "log_pipeline_run") runs.push(params ?? {})
    const r = base[name]
    if (!r) throw new Error(`unexpected rpc ${name}`)
    return r
  }
  return { run: load(rpc, flow), runs }
}

describe("pinnacle-nft-resolver — ok is derived from the run's own work", () => {
  it("a healthy run that names Pins is ok, 200, with rows_written = rows the map write reports", async () => {
    const { run, runs } = harness({}, () => "edition")
    const res = await run()
    expect(res.status).toBe(200)
    expect(runs).toHaveLength(1)
    expect(runs[0].p_ok).toBe(true)
    expect(runs[0].p_error).toBeNull()
    expect(runs[0].p_rows_written).toBe(2)
  }, 10_000)

  it("0 named with no error stays ok: the chain answering 'no edition' is an outcome, not a failure", async () => {
    const { run, runs } = harness({}, () => "none")
    const res = await run()
    expect(res.status).toBe(200)
    expect(runs[0].p_ok).toBe(true)
    expect(runs[0].p_rows_written).toBe(0)
  }, 10_000)

  it("a FAILED map write is NOT logged ok, and its rows_written is NOT a measured 0", async () => {
    const { run, runs } = harness({ pinnacle_upsert_nft_map_batch: { data: null, error: { message: "deadlock detected" } } }, () => "edition")
    const res = await run()
    expect(res.status).toBe(500)
    expect(runs[0].p_ok).toBe(false)
    expect(String(runs[0].p_error)).toContain("map write: deadlock detected")
    expect(runs[0].p_rows_written).toBeNull()
    expect((await res.json()).ok).toBe(false)
  }, 10_000)

  it("a failed sale promotion and a stub-edition error each fail the run, and are named", async () => {
    let h = harness({ backfill_pinnacle_sale_editions: { data: null, error: { message: "timeout" } } }, () => "edition")
    await h.run()
    expect(h.runs[0].p_ok).toBe(false)
    expect(String(h.runs[0].p_error)).toContain("promote: timeout")

    h = harness({ backfill_missing_pinnacle_editions: { data: null, error: { message: "permission denied" } } }, () => "edition")
    await h.run()
    expect(h.runs[0].p_ok).toBe(false)
    expect(String(h.runs[0].p_error)).toContain("stub editions: permission denied")
    expect((h.runs[0].p_extra as Record<string, unknown>).stub_editions_err).toBe("permission denied")
  }, 10_000)

  it("every lookup throwing is not ok; one of two throwing is", async () => {
    let h = harness({}, () => "throw")
    await h.run()
    expect(h.runs[0].p_ok).toBe(false)
    expect(String(h.runs[0].p_error)).toContain("every lookup failed (2/2")

    h = harness({}, id => (id === "1" ? "throw" : "edition"))
    await h.run()
    expect(h.runs[0].p_ok).toBe(true)
  }, 10_000)

  it("a log_pipeline_run { error } is surfaced, not silent", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const { run } = harness({ log_pipeline_run: { data: null, error: { message: "pipeline_runs insert failed" } } }, () => "edition")
    await run()
    expect(log.mock.calls.some(c => String(c[0]).includes("log_pipeline_run err: pipeline_runs insert failed"))).toBe(true)
    log.mockRestore()
  }, 10_000)
})

// ── 2026-12-23 (v12): the run answers inside cron-job.org's 30 s cut ───────────────────
// 12 of 50 console executions read "Failed (timeout)" on 12-22 evening while every run
// finished and logged ok: the trade leg's lookups resolve, so 100 of them took 22-34 s.
// The loop now stops taking new Pins once its lookup budget is spent and still writes
// what it resolved. The clock is the module's own Date.now, moved by the Flow stub.
describe("pinnacle-nft-resolver — the lookup budget", () => {
  const five = [1, 2, 3, 4, 5].map(n => ({ nft_id: String(n), source: "trade", hint_address: `0x000000000000000${n}` }))

  function clocked(msPerLookup: number) {
    let now = 1_800_000_000_000
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now)
    const h = harness({ pinnacle_get_unresolved_batch_v2: { data: five, error: null }, pinnacle_upsert_nft_map_batch: { data: { inserted: 0, updated: 0 }, error: null } }, () => {
      now += msPerLookup
      return "edition"
    })
    return { ...h, restore: () => spy.mockRestore() }
  }

  it("stops starting lookups once the budget is spent, writes what it resolved, and counts what it left", async () => {
    const h = clocked(9_000) // 9 s a lookup: the 4th would start at 27 s
    try {
      const res = await h.run()
      const extra = h.runs[0].p_extra as Record<string, unknown>
      expect(extra.lookup_budget_ms).toBe(20_000)
      expect(h.runs[0].p_rows_found).toBe(3) // attempted, not offered
      expect(extra.not_attempted).toBe(2)
      expect(extra.resolved_pairs_count).toBe(3) // the three it did resolve still reach the map write
      expect(h.runs[0].p_ok).toBe(true)
      expect((await res.json()).not_attempted).toBe(2)
    } finally {
      h.restore()
    }
  }, 10_000)

  it("a batch that fits the budget attempts every Pin (the control)", async () => {
    const h = clocked(300)
    try {
      await h.run()
      const extra = h.runs[0].p_extra as Record<string, unknown>
      expect(h.runs[0].p_rows_found).toBe(5)
      expect(extra.not_attempted).toBe(0)
    } finally {
      h.restore()
    }
  }, 10_000)

  it("the default batch leaves room under the 30 s cut at the slowest lookup measured (0.34 s a Pin)", () => {
    const src = readFileSync(SRC_PATH, "utf8")
    const batch = Number(/const DEFAULT_BATCH_SIZE = (\d+)/.exec(src)?.[1])
    expect(batch).toBeGreaterThan(0)
    expect(batch * 0.34).toBeLessThan(25)
  })
})

