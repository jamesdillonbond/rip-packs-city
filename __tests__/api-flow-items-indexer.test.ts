import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// Route test for /api/flow-items-indexer (MFL + BALLERZ item-grain lane, 2026-11-28).
// The chain + write core is mocked; what is pinned here is the route's honesty:
//   * fail-closed auth;
//   * backfill rejects a malformed or oversized range before any work;
//   * a window that failed to read makes the run ok:false (207), never a 200;
//   * a write failure is a logged ok:false 500, never a success;
//   * the live mode answers 202 and defers its work.

const logged: Array<Record<string, unknown>> = []
const scan = vi.fn()
const resolve = vi.fn()
const write = vi.fn()
const openScan = vi.fn()
const openWrite = vi.fn()
const okOpenings = { mints: [], opens: [], deliveries: [], items: [], counts: { windows: 0, minted_events: 0, opened_events: 0, distributor_withdrawals: 0, tx_read_failed: 0, opener_not_found: 0, holder_read_failed: 0 }, firstFailed: null, firstError: null, firstTxFailedHeight: null }

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: () => {} }
})
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: () => ({}),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "refresh_ballerz_trait_board") return board()
      logged.push(args)
      return { data: null, error: null }
    },
  },
}))
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: async () => true }))
vi.mock("@/lib/flow-items/ingest", () => ({
  scanSales: (...a: unknown[]) => scan(...a),
  resolveSales: (...a: unknown[]) => resolve(...a),
  writeIngest: (...a: unknown[]) => write(...a),
}))
vi.mock("@/lib/flow-items/openings", () => ({
  scanOpenings: (...a: unknown[]) => openScan(...a),
  writeOpenings: (...a: unknown[]) => openWrite(...a),
}))
vi.mock("@/lib/flow-items/catalog", () => ({ readPackTemplates: async () => [], readBallerzTemplates: async () => [] }))
vi.mock("@/lib/flow-items/chain", () => ({ getSealedHeight: async () => 100, runScript: async () => ({}), readFromHolders: async () => new Map() }))
const clubWalk = vi.fn()
vi.mock("@/lib/flow-items/mfl-clubs", () => ({ runMflClubWalk: (...a: unknown[]) => clubWalk(...a) }))
const trophies = vi.fn()
vi.mock("@/lib/trophy/mfl-trophy", () => ({ refreshMflTrophies: (...a: unknown[]) => trophies(...a) }))

const census = vi.fn()
const board = vi.fn()
vi.mock("@/lib/flow-items/census", () => ({ runBallerzCensus: (...a: unknown[]) => census(...a), scanGaiaDeposits: vi.fn(), applyGaiaDeposits: vi.fn() }))

const url = "https://t/api/flow-items-indexer"
const TOKEN = "flow-items-token"
const okScan = { candidates: [{}], counts: { windows: 3 }, firstFailed: null, firstError: null }
const okResolve = { sales: [{ kind: "player" }], items: [], counts: {}, priced: 1 }

describe("POST /api/flow-items-indexer", () => {
  let POST: (req: any) => Promise<Response>
  beforeAll(async () => {
    vi.resetModules()
    process.env.INGEST_SECRET_TOKEN = TOKEN
    POST = (await import("@/app/api/flow-items-indexer/route")).POST as any
  })
  beforeEach(() => {
    logged.length = 0
    scan.mockReset().mockResolvedValue(okScan)
    resolve.mockReset().mockResolvedValue(okResolve)
    write.mockReset().mockResolvedValue({ written: 1, itemsWritten: 0 })
  openScan.mockReset().mockResolvedValue(okOpenings)
  openWrite.mockReset().mockResolvedValue({ opens: 0, deliveries: 0, items: 0 })
  })

  it("mode=census rebuilds the stored trait board; a failed rebuild fails the run and says so, and keeps a census error", async () => {
    const run = () => POST(makeReq({ url: `${url}?mode=census`, auth: `Bearer ${TOKEN}` }))
    census.mockImplementation(async () => ({ ok: true, error: null, counts: { ballerz_read: 9793, ballerz_written: 9793 } }))
    board.mockResolvedValue({ data: { total: 9902, traits: 142 }, error: null })
    expect((await run()).status).toBe(200)
    expect(logged.at(-1)).toMatchObject({ p_ok: true, p_extra: { trait_board_values: 142 } })
    board.mockResolvedValue({ data: null, error: { message: "canceling statement" } })
    expect((await run()).status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_ok: false, p_extra: { trait_board_values: null, ballerz_read: 9793 } })
    expect(String(logged.at(-1)!.p_error)).toContain("refresh_ballerz_trait_board: canceling statement")
    census.mockImplementation(async () => ({ ok: false, error: "2 batches failed", counts: {} }))
    expect(((await (await run()).json()) as { error: string }).error).toContain("2 batches failed; refresh_ballerz_trait_board")
  })

  it("mode=mfl-clubs refreshes the pinned trophies after the walk; a failure there fails the run and says so", async () => {
    clubWalk.mockResolvedValue({ ok: true, error: null, counts: { rows_offered: 11537, rows_written: 11537 } })
    trophies.mockResolvedValueOnce({ pinned: 3, updated: 1, missing: 0 })
    expect((await POST(makeReq({ url: `${url}?mode=mfl-clubs`, auth: `Bearer ${TOKEN}` }))).status).toBe(200)
    expect(logged.at(-1)).toMatchObject({ p_ok: true, p_extra: { trophies_pinned: 3, trophies_updated: 1 } })
    trophies.mockRejectedValueOnce(new Error("flow 429"))
    expect((await POST(makeReq({ url: `${url}?mode=mfl-clubs`, auth: `Bearer ${TOKEN}` }))).status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_ok: false, p_rows_written: 11537, p_error: "pinned trophies not refreshed (flow 429)" })
  })

  it("mode=mfl-clubs logs what landed under its own pipeline, and a failed walk is a 500, never a 200", async () => {
    trophies.mockResolvedValue({ pinned: 0, updated: 0, missing: 0 })
    clubWalk.mockResolvedValueOnce({ ok: true, error: null, counts: { rows_offered: 11537, rows_written: 11537, division_changes: 4 } })
    expect((await POST(makeReq({ url: `${url}?mode=mfl-clubs`, auth: `Bearer ${TOKEN}` }))).status).toBe(200)
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "mfl-club-catalog", p_rows_found: 11537, p_rows_written: 11537, p_ok: true })
    clubWalk.mockResolvedValueOnce({ ok: false, error: "1 batch(es) failed (flow 429)", counts: { rows_offered: 500, rows_written: 0 } })
    expect((await POST(makeReq({ url: `${url}?mode=mfl-clubs`, auth: `Bearer ${TOKEN}` }))).status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_ok: false, p_rows_written: 0, p_error: "1 batch(es) failed (flow 429)" })
  })

  it("401s without the bearer token", async () => {
    expect((await POST(makeReq({ url }))).status).toBe(401)
    expect((await POST(makeReq({ url, auth: "Bearer wrong" }))).status).toBe(401)
  })

  it("live mode accepts with 202 and defers the work", async () => {
    const res = await POST(makeReq({ url, auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(202)
    expect(scan).not.toHaveBeenCalled()
  })

  it.each([
    ["missing range", "?mode=backfill"],
    ["inverted range", "?mode=backfill&from=200&to=100"],
    ["oversized range", "?mode=backfill&from=1&to=70000"],
  ])("backfill rejects a %s with 400 before any work", async (_n, q) => {
    const res = await POST(makeReq({ url: url + q, auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(400)
    expect(scan).not.toHaveBeenCalled()
  })

  it("backfill reports what it wrote", async () => {
    const res = await POST(makeReq({ url: url + "?mode=backfill&from=1&to=1000", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "flow-items-backfill", p_ok: true, p_rows_written: 1 })
  })

  it("a window that failed to read is ok:false (207), never a clean 200", async () => {
    scan.mockResolvedValue({ ...okScan, firstFailed: 251, firstError: "HTTP 503" })
    const res = await POST(makeReq({ url: url + "?mode=backfill&from=1&to=1000", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(207)
    expect((await res.json()).ok).toBe(false)
    expect(logged.at(-1)).toMatchObject({ p_ok: false })
    expect(String(logged.at(-1)?.p_error)).toContain("251")
  })

  it("a sale dropped because its transaction could not be read fails the range (207) so the workflow re-runs it", async () => {
    resolve.mockResolvedValue({ ...okResolve, counts: { tx_read_failed: 3 }, firstTxFailedHeight: 640 })
    const res = await POST(makeReq({ url: url + "?mode=backfill&from=1&to=1000", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(207)
    expect((await res.json()).ok).toBe(false)
    expect(logged.at(-1)).toMatchObject({ p_ok: false })
    expect(String(logged.at(-1)?.p_error)).toMatch(/3 sale\(s\) dropped.*640/)
  })

  it("openings mode writes what it read, and a failed window or tx is a 207 the workflow re-runs", async () => {
    openWrite.mockResolvedValue({ opens: 4, deliveries: 3, items: 9 })
    let res = await POST(makeReq({ url: url + "?mode=openings&from=1&to=1000", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, opens_written: 4, deliveries_written: 3, players_read: 9 })
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "flow-items-openings-backfill", p_ok: true })
    openScan.mockResolvedValue({ ...okOpenings, firstTxFailedHeight: 55, counts: { ...okOpenings.counts, tx_read_failed: 2 } })
    res = await POST(makeReq({ url: url + "?mode=openings&from=1&to=1000", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(207)
    expect(logged.at(-1)).toMatchObject({ p_ok: false })
    expect((await POST(makeReq({ url: url + "?mode=openings&from=5&to=1", auth: `Bearer ${TOKEN}` }))).status).toBe(400)
  })

  it("a write failure is a logged ok:false 500, not a success", async () => {
    write.mockRejectedValue(new Error("flow_item_sales write: boom"))
    const res = await POST(makeReq({ url: url + "?mode=backfill&from=1&to=1000", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_ok: false, p_rows_written: 0 })
  })
})

describe("flow-items-indexer schedule", () => {
  it("vercel.json schedules the live lane, and the route accepts the CRON_SECRET Vercel injects", async () => {
    const { readFileSync } = await import("fs")
    const v = JSON.parse(readFileSync("vercel.json", "utf8"))
    expect(v.crons.some((c: { path: string }) => c.path === "/api/flow-items-indexer")).toBe(true)
    vi.resetModules()
    process.env.INGEST_SECRET_TOKEN = "ingest-x"
    process.env.CRON_SECRET = "cron-x"
    const { GET } = await import("@/app/api/flow-items-indexer/route")
    expect((await (GET as any)(makeReq({ url, method: "GET", auth: "Bearer cron-x" }))).status).toBe(202)
    expect((await (GET as any)(makeReq({ url, method: "GET", auth: "Bearer nope" }))).status).toBe(401)
  })
})
