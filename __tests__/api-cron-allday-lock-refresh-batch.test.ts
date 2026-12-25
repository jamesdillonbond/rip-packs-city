import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { makeInstrumentedSupabaseFixture, type RecordedRpcCall } from "./helpers/route-harness"

// Drive of GET/POST /api/cron/allday-lock-refresh-batch — the scheduled All Day
// lock-refresh orchestrator. Pins: the auth guard; the stalest-wallet fetch;
// one refreshAllDayWalletLocks call per candidate wallet; per-wallet failures
// are non-fatal and counted; the terminal pipeline_runs log shape.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
  refresh: vi.fn(async (wallet: string) => ({
    wallet, total_cached: 10, unlocked_onchain: 8, marked_locked: 2, marked_unlocked: 0,
    rows_stamped: 10, write_errors: 0, first_write_error: null as string | null,
  })),
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))
vi.mock("@/lib/allday-lock", () => {
  class AllDayLockDeadlineError extends Error {}
  return { refreshAllDayWalletLocks: state.refresh, AllDayLockDeadlineError }
})

const { GET, POST } = await import("@/app/api/cron/allday-lock-refresh-batch/route")

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures) {
  const spy = makeInstrumentedSupabaseFixture({
    "rpc:get_allday_lock_refresh_wallets": {
      data: [{ wallet_address: "0xaaa" }, { wallet_address: "0xbbb" }],
      error: null,
    },
    "rpc:log_pipeline_run": { data: null, error: null },
    ...fixtures,
  })
  state.sb = spy.fixture
  return spy
}
function req(auth = "Bearer tok"): NextRequest {
  return new NextRequest("https://t/api/cron/allday-lock-refresh-batch", {
    method: "POST",
    headers: new Headers(auth ? { authorization: auth } : {}),
  })
}
async function runDeferred() {
  const cbs = [...state.afterCbs]; state.afterCbs.length = 0
  for (const cb of cbs) await cb()
}
function terminalLog(rpcCalls: RecordedRpcCall[]) {
  return rpcCalls.filter((c) => c.name === "log_pipeline_run").at(-1)?.args as any
}

beforeEach(() => {
  state.afterCbs.length = 0
  state.refresh.mockClear()
  process.env.INGEST_SECRET_TOKEN = "tok"
  process.env.CRON_SECRET = "cron"
})

describe("allday-lock-refresh-batch", () => {
  it("401s without a valid bearer, registering no after work", async () => {
    install({})
    const res = await POST(req(""))
    expect(res.status).toBe(401)
    expect(state.afterCbs).toHaveLength(0)
  })

  it("refreshes each stalest wallet and logs ok=true", async () => {
    const spy = install({})
    const res = await POST(req())
    expect(res.status).toBe(202)
    await runDeferred()
    expect(state.refresh).toHaveBeenCalledTimes(2)
    const log = terminalLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_pipeline: "allday-lock-refresh", p_ok: true, p_rows_found: 2 })
    expect(log.p_extra).toMatchObject({ wallets_processed: 2, lock_flips: 4 })
  })

  it("a per-wallet failure is non-fatal and counted — the batch stays ok=true because the other wallet refreshed", async () => {
    // 2026-09-06: one over-budget whale failed EVERY hourly tick from 09-05
    // 05:23Z while each tick still stamped 20K–33K rows; `ok = errors.length
    // === 0` published that as a 52.5% failure rate for 34 hours. ok now means
    // "the batch refreshed something"; the failure is still fully recorded.
    const spy = install({})
    state.refresh.mockImplementationOnce(async () => { throw new Error("whale over budget") })
    await POST(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(true)
    expect(log.p_extra.wallets_processed).toBe(1)
    expect(log.p_extra.wallets_failed).toBe(1)
    expect(String(log.p_error)).toContain("whale over budget")
    expect(log.p_extra.errors[0]).toMatchObject({ wallet: expect.any(String), error: "whale over budget" })
  })

  it("EVERY wallet failing is still ok=false — a transport-class failure must not hide behind the per-wallet rule", async () => {
    const spy = install({})
    state.refresh
      .mockImplementationOnce(async () => { throw new Error("Flow 400 execution node") })
      .mockImplementationOnce(async () => { throw new Error("Flow 400 execution node") })
    await POST(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.wallets_processed).toBe(0)
    expect(log.p_extra.wallets_failed).toBe(2)
    expect(String(log.p_error)).toContain("Flow 400")
  })

  // 2026-09-28: rows_written was the rows READ (total_cached), so a tick whose
  // writes all failed still reported them as written.
  it("rows_written counts writes that landed, and a wallet with failed writes is a failure", async () => {
    const spy = install({})
    state.refresh
      .mockImplementationOnce(async (wallet: string) => ({
        wallet, total_cached: 10, unlocked_onchain: 8, marked_locked: 0, marked_unlocked: 0,
        rows_stamped: 4, write_errors: 3, first_write_error: "statement timeout",
      }))
    await POST(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_rows_written).toBe(4 + 10)
    expect(log.p_extra.rows_examined).toBe(20)
    expect(log.p_extra.write_errors).toBe(3)
    expect(log.p_extra.wallets_processed).toBe(1)
    expect(log.p_extra.wallets_failed).toBe(1)
    expect(String(log.p_error)).toContain("3 write chunk(s) failed: statement timeout")
  })

  it("passes the soft deadline to the walk, and a deadline stop is deferred, not failed", async () => {
    const spy = install({})
    const mod = await import("@/lib/allday-lock")
    state.refresh
      .mockImplementationOnce(async (wallet: string) => ({
        wallet, total_cached: 10, unlocked_onchain: 8, marked_locked: 0, marked_unlocked: 0,
        rows_stamped: 10, write_errors: 0, first_write_error: null,
      }))
      .mockImplementationOnce(async () => { throw new (mod as any).AllDayLockDeadlineError("deadline") })
    await POST(req())
    await runDeferred()
    expect((state.refresh.mock.calls[0] as any[])[2]).toMatchObject({ deadlineMs: expect.any(Number) })
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(true)
    expect(log.p_extra.wallets_deferred).toBe(1)
    expect(log.p_extra.wallets_failed).toBe(0)
    expect(log.p_error).toBeNull()
  })

  it("a wallet-fetch error logs a wallet_fetch ok=false row", async () => {
    const spy = install({
      "rpc:get_allday_lock_refresh_wallets": { data: null, error: { message: "timeout" } },
    })
    await POST(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.stage).toBe("wallet_fetch")
    expect(state.refresh).not.toHaveBeenCalled()
  })
})

// --- auth arms, the GET alias, the fatal catch, and the soft-deadline break ---

describe("allday-lock-refresh-batch — remaining branches", () => {
  it("401s with no bearer and with a wrong one", async () => {
    install({})
    expect((await POST(req(""))).status).toBe(401)
    expect((await POST(req("Bearer nope"))).status).toBe(401)
  })

  it("accepts the CRON_SECRET bearer as well as INGEST", async () => {
    install({})
    expect((await POST(req("Bearer cron"))).status).toBe(202)
    expect((await POST(req("Bearer tok"))).status).toBe(202)
  })

  it("401s when neither secret is configured (fail-closed)", async () => {
    delete process.env.INGEST_SECRET_TOKEN
    delete process.env.CRON_SECRET
    install({})
    expect((await POST(req("Bearer tok"))).status).toBe(401)
  })

  it("GET is an alias for POST and reaches the same 202 accept", async () => {
    install({})
    const res = await GET(req())
    expect(res.status).toBe(202)
    expect((await res.json())).toMatchObject({ accepted: true, pipeline: "allday-lock-refresh" })
  })

  it("logs a fatal row when the batch itself crashes", async () => {
    // the wallet-fetch RPC THROWS (not returns an error) -> runBatch throws ->
    // the outer catch must still leave a pipeline_runs paper trail
    const spy = install({})
    const fixture = spy.fixture as { rpc: (n: string, a?: unknown) => Promise<unknown> }
    const baseRpc = fixture.rpc.bind(fixture)
    fixture.rpc = async (name: string, args?: unknown) => {
      if (name === "get_allday_lock_refresh_wallets") throw new Error("pool exhausted")
      return baseRpc(name, args)
    }
    await POST(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(false)
    expect(String(log.p_error)).toContain("batch crashed: pool exhausted")
    expect(log.p_extra).toMatchObject({ fatal: true })
  })

  it("stops at the soft deadline and reports the unprocessed wallets as skipped", async () => {
    const spy = install({
      "rpc:get_allday_lock_refresh_wallets": {
        data: [{ wallet_address: "0x1" }, { wallet_address: "0x2" }, { wallet_address: "0x3" }],
        error: null,
      },
    })
    // jump the clock past the soft deadline after the first wallet
    const realNow = Date.now
    let calls = 0
    // call 0 = first iteration's check (real, so wallet 1 processes);
    // every later call jumps past the soft deadline so iteration 2 breaks.
    Date.now = () => (calls++ >= 1 ? realNow() + 10 * 60_000 : realNow())
    try {
      await POST(req())
      await runDeferred()
    } finally {
      Date.now = realNow
    }
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_rows_found).toBe(3)
    expect(log.p_extra.wallets_processed).toBeLessThan(3)
    expect(log.p_rows_skipped).toBeGreaterThan(0)
  })

  // 2026-10-04: re-walking every wallet every ~4 h re-stamped all 428,896 All Day
  // rows ~6×/day (non-HOT, 20 indexes) and the weekly wmc REINDEX could not keep up.
  it("walks only wallets whose oldest check is a day old or never made — a fresh wallet is not re-stamped", async () => {
    const now = Date.now()
    const spy = install({
      "rpc:get_allday_lock_refresh_wallets": {
        data: [
          { wallet_address: "0xnever", oldest_check: null },
          { wallet_address: "0xstale", oldest_check: new Date(now - 25 * 3600_000).toISOString() },
          { wallet_address: "0xfresh", oldest_check: new Date(now - 3 * 3600_000).toISOString() },
        ],
        error: null,
      },
    })
    await POST(req())
    await runDeferred()
    const walked = state.refresh.mock.calls.map((c) => (c as unknown[])[0])
    expect(walked).toEqual(["0xnever", "0xstale"])
    expect(walked).not.toContain("0xfresh")
    const log = terminalLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 2 })
    expect(log.p_extra.wallets_fresh).toBe(1)
  })

  it("asks the picker for a small per-tick slice, not the whole population", async () => {
    const spy = install({})
    await POST(req())
    await runDeferred()
    const pick = spy.rpcCalls.find((c) => c.name === "get_allday_lock_refresh_wallets")
    expect((pick?.args as { p_limit: number }).p_limit).toBeLessThanOrEqual(12)
  })

  it("an all-fresh slice is a clean ok run that writes nothing", async () => {
    const spy = install({
      "rpc:get_allday_lock_refresh_wallets": {
        data: [{ wallet_address: "0xfresh", oldest_check: new Date().toISOString() }],
        error: null,
      },
    })
    await POST(req())
    await runDeferred()
    expect(state.refresh).not.toHaveBeenCalled()
    expect(terminalLog(spy.rpcCalls)).toMatchObject({ p_ok: true, p_rows_found: 0, p_rows_written: 0 })
  })

  it("logs a clean empty run when no wallets are stale", async () => {
    const spy = install({ "rpc:get_allday_lock_refresh_wallets": { data: [], error: null } })
    await POST(req())
    await runDeferred()
    const log = terminalLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0, p_rows_written: 0 })
    expect(state.refresh).not.toHaveBeenCalled()
  })
})

// 2026-12-25: 3 of 72 ticks in 72 hours ended at the wallet list after a 30 s statement
// timeout and walked nothing. The list is read once more after that one error, and no other.
describe("allday-lock-refresh-batch — the wallet list after a statement timeout", () => {
  const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" }

  /** Answers the wallet-list read from `answers`, in order; the last one repeats. */
  function listAnswers(spy: ReturnType<typeof install>, answers: Array<{ data: unknown; error: unknown }>) {
    const fixture = spy.fixture as { rpc: (n: string, a?: unknown) => Promise<unknown> }
    const baseRpc = fixture.rpc.bind(fixture)
    let reads = 0
    fixture.rpc = async (name: string, args?: unknown) => {
      if (name !== "get_allday_lock_refresh_wallets") return baseRpc(name, args)
      const answer = answers[Math.min(reads, answers.length - 1)]
      reads += 1
      return answer
    }
    return () => reads
  }

  it("a timed-out list is read once more, and the tick walks the wallets the second read returned", async () => {
    const spy = install({})
    const reads = listAnswers(spy, [
      { data: null, error: TIMEOUT },
      { data: [{ wallet_address: "0xaaa" }, { wallet_address: "0xbbb" }], error: null },
    ])
    await POST(req())
    await runDeferred()
    expect(reads()).toBe(2)
    expect(state.refresh.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["0xaaa", "0xbbb"])
    const log = terminalLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 2, p_error: null })
    // the second read is on the record: a tick that needed it is not told apart by ok alone
    expect(log.p_extra.wallet_fetch_attempts).toBe(2)
    expect(spy.rpcCalls.filter((c) => c.name === "log_pipeline_run")).toHaveLength(1)
  })

  it("two timeouts end the tick as a failed wallet fetch: no third read, nothing walked", async () => {
    const spy = install({})
    const reads = listAnswers(spy, [{ data: null, error: TIMEOUT }])
    await POST(req())
    await runDeferred()
    expect(reads()).toBe(2)
    expect(state.refresh).not.toHaveBeenCalled()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(false)
    expect(String(log.p_error)).toContain("statement timeout")
    expect(log.p_extra).toMatchObject({ stage: "wallet_fetch", wallet_fetch_attempts: 2 })
  })

  it("the timeout is recognised by its message when the error carries no code", async () => {
    const spy = install({})
    const reads = listAnswers(spy, [
      { data: null, error: { message: "canceling statement due to statement timeout" } },
      { data: [{ wallet_address: "0xaaa" }], error: null },
    ])
    await POST(req())
    await runDeferred()
    expect(reads()).toBe(2)
    expect(terminalLog(spy.rpcCalls)).toMatchObject({ p_ok: true, p_rows_found: 1 })
  })

  it("any other error is not read again: a permission or syntax failure fails the same way twice", async () => {
    const spy = install({})
    const reads = listAnswers(spy, [
      { data: null, error: { code: "42501", message: "permission denied for function get_allday_lock_refresh_wallets" } },
      { data: [{ wallet_address: "0xaaa" }], error: null },
    ])
    await POST(req())
    await runDeferred()
    expect(reads()).toBe(1)
    expect(state.refresh).not.toHaveBeenCalled()
    const log = terminalLog(spy.rpcCalls)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra).toMatchObject({ stage: "wallet_fetch", wallet_fetch_attempts: 1 })
  })

  it("a list that answers the first time is read once", async () => {
    const spy = install({})
    const reads = listAnswers(spy, [{ data: [{ wallet_address: "0xaaa" }], error: null }])
    await POST(req())
    await runDeferred()
    expect(reads()).toBe(1)
    expect(terminalLog(spy.rpcCalls).p_extra.wallet_fetch_attempts).toBe(1)
  })
})

describe("allday-lock-refresh-batch — when it is scheduled", () => {
  // vercel.json cannot hold a comment, so the reason lives here and in the route: minute 23 is one of
  // the busiest pg_cron minutes of the hour (four heavy jobs start on its first second), every tick
  // started at :23:06, and 3 of 72 ticks timed out on their first read (12-25). The property is "hourly,
  // and not in that minute"; the minute itself (55 on 12-25) may move if the per-minute job time does.
  const crons: { path: string; schedule: string }[] = JSON.parse(
    readFileSync(join(process.cwd(), "vercel.json"), "utf8"),
  ).crons
  const mine = crons.filter((c) => c.path === "/api/cron/allday-lock-refresh-batch")

  it("has exactly one schedule, and it is hourly", () => {
    expect(mine).toHaveLength(1)
    expect(mine[0].schedule).toMatch(/^\d{1,2} \* \* \* \*$/)
  })

  it("does not start in minute 23, beside the four heavy pg_cron jobs", () => {
    expect(mine).toHaveLength(1)
    expect(Number(mine[0].schedule.split(" ")[0])).not.toBe(23)
  })
})
