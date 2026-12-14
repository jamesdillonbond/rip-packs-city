import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { makeInstrumentedSupabaseFixture, installFetchMock, type RecordedRpcCall } from "./helpers/route-harness"

// /api/cron/stage-topshot-acquisitions-dune?lane=reveals (#263, 2026-12-14). Pins: the lane pages the
// Dune PackNFT.Revealed result into pack_reveal_import keyed by (collection, pack, kind, item); a key
// repeated within the walk is skipped and counted, not upserted twice; the loader
// load_pack_reveal_import runs after each page it wrote (one page of rows per call, so no call has to
// load the whole 106k-row execution) and on an up-to-date tick, and its summed result is logged; a
// loader error fails the run and resumes at that page; a page with nothing mappable never calls it.

const state = vi.hoisted(() => ({ afterCbs: [] as Array<() => unknown>, sb: null as unknown }))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))

const { GET } = await import("@/app/api/cron/stage-topshot-acquisitions-dune/route")

const ROW = {
  collection: "ts",
  pack_nft_id: "1234567",
  item_kind: "moment",
  item_id: "53186932",
  reveal_tx: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  reveal_block: 21000000,
  set_id: 84,
  play_id: 4321,
  subedition_id: 0,
  edition_key: null,
  serial_number: 777,
}
const ROWS = [ROW, { ...ROW, item_id: "53186933" }, { ...ROW }] // third repeats the first key

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures) {
  const spy = makeInstrumentedSupabaseFixture({
    "rpc:log_pipeline_run": { data: null, error: null },
    "rpc:load_pack_reveal_import": {
      data: { pulls_written: 2, named_at_load: 2, inner_packs_written: 0, waiting_no_rip: 0 },
      error: null,
    },
    dune_api_usage: { data: null, error: null },
    dune_budget_state: { data: { paused: false }, error: null },
    // the invocation heartbeat insert, the completion count, the resume read
    pipeline_runs: [{ data: null, error: null }, { data: null, error: null, count: 0 }, { data: [], error: null }],
    pack_reveal_import: [
      { data: null, error: null, count: 0 }, // rows held for this execution before the walk
      { data: null, error: null }, // the upsert
      { data: null, error: null, count: 2 }, // read back after the walk
    ],
    ...fixtures,
  })
  state.sb = spy.fixture
  return spy
}
const req = () =>
  new NextRequest("https://t/api/cron/stage-topshot-acquisitions-dune?lane=reveals", {
    headers: new Headers({ authorization: "Bearer cron-secret" }),
  })
type LogArgs = { p_ok: boolean; p_error: string | null; p_extra: Record<string, unknown> } & Record<string, unknown>
const terminalLog = (calls: RecordedRpcCall[]) =>
  calls.filter((c) => c.name === "log_pipeline_run").at(-1)?.args as LogArgs

async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  vi.useFakeTimers()
  try {
    const done = Promise.all(cbs.map((cb) => cb()))
    await vi.advanceTimersByTimeAsync(900_000)
    await done
  } finally {
    vi.useRealTimers()
  }
}

const results = () => ({
  json: { execution_id: "EX1", result: { rows: ROWS, metadata: { total_row_count: 3 } }, next_offset: null },
})

let fetchMock: ReturnType<typeof installFetchMock> | null = null
afterEach(() => {
  fetchMock?.restore()
  fetchMock = null
})
beforeEach(() => {
  state.afterCbs.length = 0
  process.env.CRON_SECRET = "cron-secret"
  process.env.DUNE_PROXY_URL = "https://dune-proxy.example"
  process.env.DUNE_PROXY_SECRET = "s"
})

describe("stage-topshot-acquisitions-dune ?lane=reveals", () => {
  it("reads query 9302464, stages each key once, then runs the loader and logs its result", async () => {
    const spy = install({})
    fetchMock = installFetchMock([{ match: (u) => u.includes("/results"), respond: results }])
    await GET(req())
    await runDeferred()
    expect(fetchMock.calls.every((c) => c.url.includes("query_id=9302464"))).toBe(true)
    const up = spy.writes.pack_reveal_import ?? []
    expect(up).toHaveLength(1)
    expect(up[0].options).toMatchObject({ onConflict: "collection_id,pack_nft_id,item_kind,item_id" })
    expect(up[0].rows.map((r) => r.item_id)).toEqual(["53186932", "53186933"])
    expect(up[0].rows[0]).toMatchObject({ source: "dune", dune_execution_id: "EX1" })
    expect(spy.rpcCalls.some((c) => c.name === "load_pack_reveal_import")).toBe(true)
    const log = terminalLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 3, p_rows_skipped: 1, p_rows_written: 2 })
    expect(log.p_extra).toMatchObject({
      completed: true,
      duplicate_keys: 1,
      loader: "load_pack_reveal_import",
      loader_calls: 1,
      loader_result: { pulls_written: 2, named_at_load: 2 },
      loader_error: null,
    })
    // the loader ran AFTER the page's rows were written
    expect(spy.rpcCalls.filter((c) => c.name === "load_pack_reveal_import")).toHaveLength(1)
  })

  it("a loader error fails the run instead of reporting a staged success", async () => {
    const spy = install({ "rpc:load_pack_reveal_import": { data: null, error: { message: "canceling statement" } } })
    fetchMock = installFetchMock([{ match: (u) => u.includes("/results"), respond: results }])
    await GET(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(false)
    expect(log.p_error).toMatch(/load_pack_reveal_import after offset 0: canceling statement/)
    expect(log.p_extra.loader_error).toBe("canceling statement")
    expect(log.p_extra.resume_offset).toBe(0)
    expect(log.p_extra.completed).toBeUndefined()
  })

  it("a page with no mappable row writes nothing and never calls the loader", async () => {
    const spy = install({
      pack_reveal_import: [{ data: null, error: null, count: 0 }, { data: null, error: null, count: 0 }],
    })
    fetchMock = installFetchMock([
      {
        match: (u) => u.includes("/results"),
        respond: () => ({
          json: {
            execution_id: "EX1",
            result: { rows: [{ ...ROW, collection: "gl" }], metadata: { total_row_count: 1 } },
            next_offset: null,
          },
        }),
      },
    ])
    await GET(req())
    await runDeferred()
    expect(spy.writes.pack_reveal_import ?? []).toHaveLength(0)
    expect(spy.rpcCalls.some((c) => c.name === "load_pack_reveal_import")).toBe(false)
    expect(terminalLog(spy.rpcCalls)).toMatchObject({ p_rows_skipped: 1 })
  })

  it("an up-to-date tick (execution already staged) still runs the loader", async () => {
    const spy = install({ pipeline_runs: [{ data: null, error: null }, { data: null, error: null, count: 1 }] })
    fetchMock = installFetchMock([{ match: (u) => u.includes("/results"), respond: results }])
    await GET(req())
    await runDeferred()
    expect(spy.writes.pack_reveal_import ?? []).toHaveLength(0)
    expect(spy.rpcCalls.some((c) => c.name === "load_pack_reveal_import")).toBe(true)
    expect(terminalLog(spy.rpcCalls)).toMatchObject({ p_ok: true })
  })
})
