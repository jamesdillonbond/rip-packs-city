import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"

// ─────────────────────────────────────────────────────────────────────────────
// THE INVOCATION MARKER MUST BE WRITTEN BEFORE THE WORK — behaviourally, not by
// grep.
//
// `__tests__/after-route-heartbeat-ratchet.test.ts` counts which `after()` routes
// CALL `writeInvocationHeartbeat`. That is a static read, and it is satisfied by
// a call placed anywhere in the callback — including after the work, where the
// marker cannot survive the kill it exists to record. The whole contract is the
// ORDERING, and the ratchet is structurally blind to it.
//
// ⚠ THIS IS THE SHAPE THIS REPO KEEPS PAYING FOR: a guard that asserts the
// PRESENCE of a thing rather than the PROPERTY that makes it work. So these
// tests assert the marker lands before the FIRST `log_pipeline_run` of the tick,
// off one interleaved event log rather than two separate recorders — two arrays
// cannot see an ordering between them.
//
// ⚠ A marker cannot detect its own kill and no test can simulate one. What is
// testable is everything the correlation query depends on:
//   * the row is written FIRST;
//   * under `<pipeline>-heartbeat`, never the real name (a marker under the real
//     name refreshes `last_run` every tick and silences
//     `detect_stalled_pipelines()` on precisely the outage it exposes);
//   * `finished_at === started_at`, so `duration_ms` (GENERATED from the pair)
//     is a hard 0 rather than this INSERT's own latency;
//   * `rows_* === null`, never 0 — a marker measures nothing, and a 0 there is
//     the `?? 0` fabrication class in telemetry. A retirement sweep read exactly
//     that and concluded a live pipeline was inert.
//
// Covers the three routes converted 2026-09-02, chosen on measured margin
// against their own walls (see the ratchet's eighth entry).
// ─────────────────────────────────────────────────────────────────────────────

interface Ev {
  kind: "insert" | "rpc"
  name: string
}

/** One interleaved log. `from(t).insert()` and `rpc(name)` both land here. */
function recorder() {
  const events: Ev[] = []
  const rows: Record<string, unknown>[] = []
  const rpcArgs: Record<string, Record<string, unknown> | undefined> = {}
  const db = {
    from(table: string) {
      // ⚠ The chainable methods are a SUPERSET of what any one route calls, on
      // purpose. A builder missing one throws mid-`after()` — which reads as
      // "the route wrote no terminal row", i.e. exactly the failure these tests
      // exist to detect, from a defect in the harness rather than the route.
      // (`evm-transfers-ingest` uses `.order()`; that is how this was found.)
      // Every one returns the builder, so adding a method can only ever remove
      // a false failure, never mask a real one.
      const b: {
        insert: (r: unknown) => Promise<{ error: null }>
        select: () => typeof b
        eq: () => typeof b
        order: () => typeof b
        limit: () => typeof b
        in: () => typeof b
        is: () => typeof b
        gte: () => typeof b
        lte: () => typeof b
        then: (resolve: (v: unknown) => unknown) => unknown
      } = {
        insert: async (r: unknown) => {
          events.push({ kind: "insert", name: table })
          rows.push(r as Record<string, unknown>)
          return { error: null }
        },
        select: () => b,
        eq: () => b,
        order: () => b,
        limit: () => b,
        in: () => b,
        is: () => b,
        gte: () => b,
        lte: () => b,
        then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
      }
      return b
    },
    async rpc(name: string, args?: Record<string, unknown>) {
      events.push({ kind: "rpc", name })
      rpcArgs[name] = args
      if (name === "get_allday_lock_refresh_wallets") return { data: [], error: null }
      if (name === "populate_pinnacle_wmc_fmv") return { data: { examined: 3, updated: 1 }, error: null }
      return { data: null, error: null }
    },
  }
  return { db, events, rows, rpcArgs }
}

/** The assertions every converted route owes, in one place. */
function assertMarkerContract(
  rec: ReturnType<typeof recorder>,
  pipeline: string,
) {
  // ORDERING — the property the static ratchet cannot see. The marker must
  // precede the first terminal write of the tick, not merely exist.
  const firstInsert = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
  const firstLog = rec.events.findIndex((e) => e.kind === "rpc" && e.name === "log_pipeline_run")
  expect(firstInsert, "no pipeline_runs marker was written at all").toBeGreaterThanOrEqual(0)
  expect(firstLog, "the route wrote no terminal row, so this tick proves nothing").toBeGreaterThanOrEqual(0)
  expect(
    firstInsert,
    `the marker landed at event ${firstInsert} and the terminal row at ${firstLog}; a marker ` +
      `written after the work cannot survive the kill it exists to record`,
  ).toBeLessThan(firstLog)

  const marker = rec.rows[0]
  // ⚠ The SUFFIX, asserted against the real name — not merely "ends with
  // -heartbeat". A marker written under `pipeline` itself would refresh
  // `last_run` on the watchlist and hide the outage.
  expect(marker.pipeline).toBe(`${pipeline}-heartbeat`)
  expect(marker.pipeline).not.toBe(pipeline)
  // A hard 0 duration, so nobody reads this INSERT's latency as a run time.
  expect(marker.finished_at).toBe(marker.started_at)
  // NULL, never 0 — the column DEFAULTS to 0, so omitting these publishes a
  // measurement nobody took.
  expect(marker.rows_found).toBeNull()
  expect(marker.rows_written).toBeNull()
  expect(marker.rows_skipped).toBeNull()
  // Never ok:false — the run has not failed, it has not finished, and an
  // ok:false marker would inflate v_pipeline_failure_rates.
  expect(marker.ok).toBe(true)
}

let deferred: Array<() => unknown> = []

beforeEach(() => {
  vi.resetModules()
  deferred = []
  process.env.INGEST_SECRET_TOKEN = "tok"
  process.env.CRON_SECRET = "tok"
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.test"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "k"
})

function mockAfter() {
  vi.doMock("next/server", async (importOriginal) => {
    const actual = await importOriginal<typeof import("next/server")>()
    return { ...actual, after: (cb: () => unknown) => void deferred.push(cb) }
  })
}

async function runDeferred() {
  const cbs = [...deferred]
  deferred.length = 0
  for (const cb of cbs) await cb()
}

const authed = (url: string) =>
  new Request(url, { method: "POST", headers: { authorization: "Bearer tok" } })

/** ⚠ Some of these handlers read `req.nextUrl`, which a plain `Request` does not
 *  have — it throws `Cannot read properties of undefined (reading 'searchParams')`
 *  before the marker is ever written, which reads like a missing call. */
const authedNext = (url: string, method = "POST") =>
  new NextRequest(url, { method, headers: new Headers({ authorization: "Bearer tok" }) })

describe("cron/allday-lock-refresh-batch writes its marker first", () => {
  it("marker precedes the terminal row, under the suffixed name", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    vi.doMock("@/lib/allday-lock", () => ({
      refreshAllDayWalletLocks: async () => ({
        total_cached: 0,
        marked_locked: 0,
        marked_unlocked: 0,
      }),
    }))
    const { POST } = await import("@/app/api/cron/allday-lock-refresh-batch/route")

    const res = await POST(authed("https://t/api/cron/allday-lock-refresh-batch") as never)
    // The 202 is returned BEFORE the marker exists — which is exactly why the
    // marker matters: the caller has already been told this succeeded.
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "allday-lock-refresh")
    // ⚠ NO-CHANGE CONTROL for the extra payload: the soft deadline is the whole
    // reason this route runs at 90%+ of its wall, so it must be readable off the
    // marker without opening the source at the version that was deployed.
    // Re-pinned 2026-09-28: 270,000 → 200,000 when the cutoff also began to
    // bound the walk and leave room for a whale's write phase.
    expect((rec.rows[0].extra as Record<string, unknown>).soft_deadline_ms).toBe(200_000)
  })
})

describe("cron/populate-pinnacle-wmc-fmv writes its marker first", () => {
  it("marker precedes the terminal row, under the suffixed name", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/populate-pinnacle-wmc-fmv/route")

    const res = await POST(authed("https://t/api/cron/populate-pinnacle-wmc-fmv") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "populate-pinnacle-wmc-fmv")
    // The terminal row still reports the RPC's real counters — the marker did
    // not displace or overwrite them.
    const log = rec.rpcArgs["log_pipeline_run"] as Record<string, unknown>
    expect(log.p_ok).toBe(true)
    expect(log.p_rows_written).toBe(1)
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    // Without this, a route that wrote the marker before its auth check would
    // pass every assertion above while letting an unauthenticated caller fill
    // `pipeline_runs` with markers for ticks that never ran.
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/populate-pinnacle-wmc-fmv/route")

    const res = await POST(
      new Request("https://t/api/cron/populate-pinnacle-wmc-fmv", { method: "POST" }) as never,
    )
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.events).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The 2026-09-02 second batch, selected on margin against each route's OWN wall
// rather than on watchlist membership — the watchlisted tier no longer holds the
// routes at risk.
//
// ⚠ Two of these build their OWN supabase client with `createClient` instead of
// importing `lib/supabase`, so the helper's `db` argument is passed explicitly.
// That is a real failure mode, not a style point: the helper's DEFAULT would
// write through a different connection, and a test that only mocked
// `@/lib/supabase` would see no marker and could not tell that from a missing
// call. Each case below mocks the module the route actually uses.
// ─────────────────────────────────────────────────────────────────────────────

describe("cron/resolve-topshot-stubs writes its marker first", () => {
  it("marker precedes the terminal row — the smallest wall in the fleet, 30s", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, status: 200, text: async () => "{}", json: async () => ({ ok: true }),
    })))
    const { POST } = await import("@/app/api/cron/resolve-topshot-stubs/route")

    // ⓘ 200, not 202 — this route answers OK and does its work in after()
    //   anyway, which is precisely why a kill here is invisible.
    const res = await POST(authedNext("https://t/api/cron/resolve-topshot-stubs") as never)
    expect(res.status).toBe(200)
    await runDeferred()

    assertMarkerContract(rec, "resolve-topshot-stubs")
    vi.unstubAllGlobals()
  })
})

describe("check-alerts writes its marker first", () => {
  it("🚨 the ALERTING route — a killed tick's output is silence, so the marker is the only evidence", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, status: 200, text: async () => "{}", json: async () => ({ ok: true }),
    })))
    // ⚠ This route exports GET, not POST — cron-job.org pings it with a GET.
    const { GET } = await import("@/app/api/check-alerts/route")

    const res = await GET(authedNext("https://t/api/check-alerts", "GET") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "check-alerts")
    vi.unstubAllGlobals()
  })
})

describe("cron/alerts-send writes its marker first — through its OWN client", () => {
  it("marker precedes the terminal row when the route builds its own createClient", async () => {
    const rec = recorder()
    mockAfter()
    // ⚠ THE POINT OF THIS CASE. The route never imports `@/lib/supabase`, so the
    // helper is called with an explicit `db`. Mock the module it DOES use; if the
    // explicit argument were dropped, the marker would go to a client this test
    // never sees and `rec.events` would be empty.
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => rec.db }))
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true, status: 200, text: async () => "{}", json: async () => ({ ok: true }),
    })))
    const { POST } = await import("@/app/api/cron/alerts-send/route")

    // ⚠ NextRequest, because the handler reads `req.nextUrl.searchParams`.
    const res = await POST(authedNext("https://t/api/cron/alerts-send") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "alerts-send")
    vi.unstubAllGlobals()
  })
})

describe("cron/refresh-conflated-editions writes its marker first — through its OWN client", () => {
  it("marker precedes the terminal row on a 120s wall the job already runs two thirds of", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => rec.db }))
    const { POST } = await import("@/app/api/cron/refresh-conflated-editions/route")

    const res = await POST(authedNext("https://t/api/cron/refresh-conflated-editions") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "refresh-conflated-editions")
  })
})

describe("cron/panini-ingest writes its marker first — the worst wall margin left in the fleet", () => {
  it("marker precedes the terminal row on a 60s wall the route already runs 67% of", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/panini-ingest/route")

    const req = new NextRequest("https://t/api/cron/panini-ingest", {
      method: "POST",
      headers: new Headers({ authorization: "Bearer tok", "content-type": "application/json" }),
      body: JSON.stringify({ cards: [{ external_id: "x1", name: "A" }] }),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "panini-ingest")
    // ⚠ The marker must NOT land under the sibling enum pipeline. Both names
    // live in this file and the two are one suffix apart, which is the exact
    // shape this repo records as yielding opposite conclusions.
    expect(rec.rows[0].pipeline).not.toBe("panini-ingest-enum-heartbeat")
    // The payload size is readable off the marker, so a killed tick still says
    // how much it was carrying.
    expect((rec.rows[0].extra as Record<string, unknown>).found).toBe(1)
  })

  it("NO-CHANGE CONTROL — an EMPTY payload returns early and writes NO marker", async () => {
    // The empty path never enters after(), so it cannot be killed at the wall.
    // A marker there would be an invocation that did no work, and it would
    // outnumber the real ones on a runner that posts empty walks.
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/panini-ingest/route")

    const req = new NextRequest("https://t/api/cron/panini-ingest", {
      method: "POST",
      headers: new Headers({ authorization: "Bearer tok", "content-type": "application/json" }),
      body: JSON.stringify({ cards: [] }),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(202)
    await runDeferred()

    expect(rec.events.some((e) => e.kind === "insert" && e.name === "pipeline_runs")).toBe(false)
  })
})

describe("cron/evm-transfers-ingest writes its marker first", () => {
  it("marker precedes the terminal row on a 60s wall whose p90 already sits at 25.5s", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/evm-transfers-ingest/route")

    const res = await POST(authedNext("https://t/api/cron/evm-transfers-ingest") as never)
    expect(res.status).toBe(200)
    await runDeferred()

    assertMarkerContract(rec, "evm-transfers-ingest")
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/evm-transfers-ingest/route")

    const res = await POST(
      new NextRequest("https://t/api/cron/evm-transfers-ingest", { method: "POST" }) as never,
    )
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.events.some((e) => e.kind === "insert" && e.name === "pipeline_runs")).toBe(false)
  })
})

describe("wallet-backfill-golazos writes its marker first — the fleet's top wall-kill route", () => {
  it("marker precedes the delegated terminal write, under the suffixed name", async () => {
    // ⚠ THE TERMINAL ROW IS NOT WRITTEN BY THIS ROUTE. It comes from
    // `runAllDayDetailsBackfill` in lib/chains/flow/wallet-backfill-helpers.ts,
    // which is exactly why the route was invisible to the static ratchet until
    // 2026-09-03. The helper is mocked here so the ordering assertion is about
    // the MARKER landing before the work starts — which is the whole contract —
    // rather than about the helper's internals.
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    vi.doMock("@/lib/chains/flow/wallet-backfill-helpers", async (importOriginal) => {
      const actual = await importOriginal<Record<string, unknown>>()
      return {
        ...actual,
        resolveWalletInput: async (input: string) => ({ ok: true, wallet: input }),
        runAllDayDetailsBackfill: async () => {
          // Stand in for the helper's own terminal write, so the ordering
          // assertion has both events in ONE interleaved log.
          await rec.db.rpc("log_pipeline_run", { p_pipeline: "wallet-backfill-golazos" })
          return { rowsFound: 3 }
        },
      }
    })
    const { POST } = await import("@/app/api/wallet-backfill-golazos/route")

    const req = new NextRequest("https://t/api/wallet-backfill-golazos", {
      method: "POST",
      headers: new Headers({ authorization: "Bearer tok", "content-type": "application/json" }),
      body: JSON.stringify({ wallet: "0x1234567890abcdef" }),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "wallet-backfill-golazos")
    // The wallet is readable off the marker, so a killed tick still says which
    // wallet was being enriched when it died.
    expect((rec.rows[0].extra as Record<string, unknown>).wallet).toBe("0x1234567890abcdef")
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/wallet-backfill-golazos/route")
    const res = await POST(
      new NextRequest("https://t/api/wallet-backfill-golazos", { method: "POST" }) as never,
    )
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.events.some((e) => e.kind === "insert" && e.name === "pipeline_runs")).toBe(false)
  })
})

// ── 2026-10-13 batch (ratchet 33 -> 31), selected on measured margin ─────────
// backfill-pack-rip-metadata: 44,021 ms of a 60,000 ms wall over 72 h (73%).
// alerts-dispatch: its output is user alerts, so a killed tick enqueues nothing.
// ⚠ Both build their OWN createClient, but these cases do NOT pin the explicit
// `db` argument: `lib/supabase` builds its default client through the same mocked
// `createClient`, so dropping the argument still lands the marker in `rec`
// (mutation-checked 2026-10-13 — that mutant SURVIVES here). What they pin is
// ORDER: moving the marker after the work reddens them (mutation-verified).

describe("cron/backfill-pack-rip-metadata writes its marker first — through its OWN client", () => {
  it("marker precedes the terminal row on the tightest wall margin left (73% of 60s)", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => rec.db }))
    const { POST } = await import("@/app/api/cron/backfill-pack-rip-metadata/route")

    const res = await POST(authedNext("https://t/api/cron/backfill-pack-rip-metadata") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "backfill-pack-rip-metadata")
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => rec.db }))
    const { POST } = await import("@/app/api/cron/backfill-pack-rip-metadata/route")
    const res = await POST(
      new NextRequest("https://t/api/cron/backfill-pack-rip-metadata", { method: "POST" }) as never,
    )
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.events).toEqual([])
  })
})

describe("cron/alerts-dispatch writes its marker first — through its OWN client", () => {
  it("🚨 the alert DISPATCHER — marker precedes the terminal row, and precedes the dispatch itself", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => rec.db }))
    // The dispatch helpers record into the SAME interleaved log, so the test can
    // see that the marker lands before any alert work starts, not merely before
    // the terminal row.
    vi.doMock("@/lib/alerts", () => ({
      dispatchDueDealAlerts: async () => {
        rec.events.push({ kind: "rpc", name: "dispatch_deal" })
        return { enqueued: 0 }
      },
      dispatchTriggeredFmvAlerts: async () => {
        rec.events.push({ kind: "rpc", name: "dispatch_fmv" })
        return { enqueued: 0 }
      },
    }))
    const { POST } = await import("@/app/api/cron/alerts-dispatch/route")

    const res = await POST(authedNext("https://t/api/cron/alerts-dispatch") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "alerts-dispatch")
    const marker = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
    const dispatch = rec.events.findIndex((e) => e.name === "dispatch_deal")
    expect(dispatch, "the dispatch never ran, so ordering proves nothing").toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(dispatch)
  })
})

// ── 2026-10-14 batch (ratchet 31 -> 27): the four *-listing-cache routes ─────
// Removed 2026-10-30: the Flowty listing-cache routes were deleted when the Flowty API went dark
// (docs/operations/flowty-retirement-runbook.md). ufc-listing-cache went 2026-10-18.

// ── 2026-11-23 (ratchet 26 -> 25): cron/weekly-digest ────────────────────────
// Chosen on measured margin: max 141,685 ms of a 300,000 ms wall (47 %) over the
// 73 h retained, the tightest on the E5 queue; and its OUTPUT is mail, so a killed
// tick fails by sending nothing. No route on the queue took a Vercel wall kill in
// the 7 d to 11-23 (all five kills hit already-converted routes).
describe("cron/weekly-digest writes its marker first", () => {
  it("📧 the member EMAIL — marker precedes the movers read and the terminal row", async () => {
    const rec = recorder()
    mockAfter()
    process.env.WEEKLY_DIGEST_ENABLED = "1"
    process.env.RPC_SENDER_POSTAL_ADDRESS = "1 Test St, Portland, OR"
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/weekly-digest/route")

    const res = await POST(authedNext("https://t/api/cron/weekly-digest") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "weekly-digest")
    const marker = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
    const movers = rec.events.findIndex((e) => e.name === "get_weekly_portfolio_movers")
    expect(movers, "the movers read never ran, so ordering proves nothing").toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(movers)
    expect((rec.rows[0].extra as Record<string, unknown>).bucket).toBeTruthy()
  })

  it("NO-CHANGE CONTROL — with the send flag off it logs a skip and writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    delete process.env.WEEKLY_DIGEST_ENABLED
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/cron/weekly-digest/route")

    const res = await POST(authedNext("https://t/api/cron/weekly-digest") as never)
    expect(res.status).toBe(202)
    await runDeferred()
    expect(rec.rows.length).toBe(0)
    expect(rec.events.some((e) => e.name === "log_pipeline_run")).toBe(true)
    delete process.env.RPC_SENDER_POSTAL_ADDRESS
  })
})

// ── 2026-11-23 (ratchet 25 -> 23): admin/analytics-smoke + cron/pinnacle-wmc-render-id ──
// Next on the queue by margin, both after()-only (no sync path produced the number):
// analytics-smoke 57,829 / 300,000 ms (19 %), pinnacle-wmc-render-id 37,595 / 300,000 (13 %).
describe("admin/analytics-smoke writes its marker first", () => {
  it("marker precedes the smoke RPC and the terminal row; a failed smoke logs rows_* NULL, never 0", async () => {
    const rec = recorder()
    mockAfter()
    process.env.RPC_ADMIN_TOKEN = "tok"
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { GET } = await import("@/app/api/admin/analytics-smoke/route")

    const res = await GET(authedNext("https://t/api/admin/analytics-smoke", "GET") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "analytics-smoke")
    const marker = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
    const smoke = rec.events.findIndex((e) => e.name === "analytics_smoke_run")
    expect(smoke, "the smoke RPC never ran, so ordering proves nothing").toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(smoke)
    // The recorder's analytics_smoke_run returns data:null — no envelope, nothing measured.
    const log = rec.rpcArgs.log_pipeline_run!
    expect(log.p_ok).toBe(false)
    expect(log.p_rows_found).toBeNull()
    expect(log.p_rows_written).toBeNull()
    expect(log.p_rows_skipped).toBeNull()
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    process.env.RPC_ADMIN_TOKEN = "tok"
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { GET } = await import("@/app/api/admin/analytics-smoke/route")
    const res = await GET(new NextRequest("https://t/api/admin/analytics-smoke") as never)
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.rows.length).toBe(0)
  })
})

describe("cron/pinnacle-wmc-render-id writes its marker first — through its OWN client", () => {
  it("marker precedes the candidate read and the terminal row, under the suffixed name", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@supabase/supabase-js", () => ({ createClient: () => rec.db }))
    vi.doMock("@/lib/pinnacle/render-lookup", async (importOriginal) => {
      const actual = await importOriginal<Record<string, unknown>>()
      return {
        ...actual,
        resolvePinnacleRenderIds: async () => ({
          hits: new Map(), fromMintRecords: 0, fromAtlas: 0, unresolvable: [] as string[],
          atlasErrors: 0, atlasFirstError: null, mintReadError: null,
        }),
      }
    })
    const { GET } = await import("@/app/api/cron/pinnacle-wmc-render-id/route")

    const res = await GET(authedNext("https://t/api/cron/pinnacle-wmc-render-id", "GET") as never)
    expect(res.status).toBe(202)
    await runDeferred()

    assertMarkerContract(rec, "pinnacle-wmc-render-id")
    const marker = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
    // ⚠ The recorder logs inserts and rpcs, not selects, so the candidate read is invisible here;
    // anchor on the first RPC the route makes instead (non-vacuous: asserted to exist).
    const firstRpc = rec.events.findIndex((e) => e.kind === "rpc")
    expect(firstRpc, "the route made no rpc call, so ordering proves nothing").toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(firstRpc)
    expect(rec.rows[0].collection_slug).toBe("disney_pinnacle")
  })
})

// ── 2026-11-23 (ratchet 23 -> 21): the two 60 s walls with the most margin used ──
// admin/cron/detect-league-drift 10,949 / 60,000 ms (18 %), admin/cron/refresh-error-triage
// 10,082 / 60,000 (17 %) — both after()-only.
describe("admin/cron/refresh-error-triage writes its marker first", () => {
  it("marker precedes the rollup rebuild and the terminal row; rows_* NULL (the lane counts none)", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/admin/cron/refresh-error-triage/route")
    const res = await POST(authedNext("https://t/api/admin/cron/refresh-error-triage") as never)
    expect(res.status).toBe(202)
    await runDeferred()
    assertMarkerContract(rec, "refresh-error-triage")
    const marker = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
    const rebuild = rec.events.findIndex((e) => e.name === "refresh_error_triage")
    expect(rebuild).toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(rebuild)
    expect(rec.rpcArgs.log_pipeline_run!.p_rows_found).toBeNull()
    expect(rec.rpcArgs.log_pipeline_run!.p_rows_written).toBeNull()
  })
})

describe("admin/cron/detect-league-drift writes its marker first", () => {
  it("marker precedes the drift RPC and the terminal row", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { GET } = await import("@/app/api/admin/cron/detect-league-drift/route")
    const res = await GET(authedNext("https://t/api/admin/cron/detect-league-drift", "GET") as never)
    expect(res.status).toBeLessThan(300)
    await runDeferred()
    assertMarkerContract(rec, "league-drift-detection")
    const marker = rec.events.findIndex((e) => e.kind === "insert" && e.name === "pipeline_runs")
    const firstRpc = rec.events.findIndex((e) => e.kind === "rpc")
    expect(firstRpc).toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(firstRpc)
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { GET } = await import("@/app/api/admin/cron/detect-league-drift/route")
    const res = await GET(new NextRequest("https://t/api/admin/cron/detect-league-drift") as never)
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.rows.length).toBe(0)
  })
})

// ── 2026-12-03 (ratchet 10 -> 8): the buyer backfills, both after()-only with live callers ──
// admin/backfill-topshot-buyers (topshot-buyer-backfill, watchlist-32; 156 runs / 73 h, max
// 34,017 / 800,000 ms) and admin/backfill-allday-buyers (vercel.json cron, allday every 3 h +
// golazos daily; max 6,258 / 800,000). Coverage, not a measured emergency. Their terminal row is
// a DIRECT `pipeline_runs` insert (not log_pipeline_run), so the ordering is read off the two
// inserts: the marker must be the FIRST, the terminal row a LATER one under the real name.
function assertInsertOrder(rec: ReturnType<typeof recorder>, pipeline: string) {
  const runRows = rec.rows.filter((r) => typeof r.pipeline === "string")
  const markerAt = runRows.findIndex((r) => r.pipeline === `${pipeline}-heartbeat`)
  const terminalAt = runRows.findIndex((r) => r.pipeline === pipeline)
  expect(markerAt, "no marker row was written").toBeGreaterThanOrEqual(0)
  expect(terminalAt, "no terminal row was written, so this tick proves nothing").toBeGreaterThanOrEqual(0)
  expect(markerAt, "a marker written after the work cannot survive the kill it records").toBeLessThan(terminalAt)
  expect(markerAt).toBe(0)
  const marker = runRows[markerAt]
  expect(marker.finished_at).toBe(marker.started_at)
  expect(marker.rows_found).toBeNull()
  expect(marker.rows_written).toBeNull()
  expect(marker.rows_skipped).toBeNull()
  expect(marker.ok).toBe(true)
}

describe("admin/backfill-topshot-buyers writes its marker first", () => {
  it("marker is the first pipeline_runs row, terminal row later, under the real name", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/admin/backfill-topshot-buyers/route")
    const res = await POST(authedNext("https://t/api/admin/backfill-topshot-buyers") as never)
    expect(res.status).toBeLessThan(300)
    await runDeferred()
    assertInsertOrder(rec, "topshot-buyer-backfill")
  })

  it("POSITIVE CONTROL — an unauthorized call writes NO marker", async () => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/admin/backfill-topshot-buyers/route")
    const res = await POST(new NextRequest("https://t/api/admin/backfill-topshot-buyers", { method: "POST" }) as never)
    expect(res.status).toBe(401)
    await runDeferred()
    expect(rec.rows.length).toBe(0)
  })
})

describe("admin/backfill-allday-buyers writes its marker first, per collection", () => {
  it.each([
    ["https://t/api/admin/backfill-allday-buyers", "allday-buyer-backfill"],
    ["https://t/api/admin/backfill-allday-buyers?collection=golazos", "golazos-buyer-backfill"],
  ])("%s → %s", async (url, pipeline) => {
    const rec = recorder()
    mockAfter()
    vi.doMock("@/lib/supabase", () => ({ supabaseAdmin: rec.db }))
    const { POST } = await import("@/app/api/admin/backfill-allday-buyers/route")
    const res = await POST(authedNext(url) as never)
    expect(res.status).toBeLessThan(300)
    await runDeferred()
    assertInsertOrder(rec, pipeline)
  })
})
