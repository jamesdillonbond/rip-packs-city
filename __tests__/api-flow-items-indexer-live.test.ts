import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// /api/flow-items-indexer live + catalog modes (2026-11-28). The live tick runs in after();
// here after() is captured and awaited so the cursor contract can be read:
//   * every window read → cursor moves to the target and the run is ok;
//   * a window failed → cursor held just BELOW it and the run is ok:false;
//   * a cursor write that fails → ok:false, cursor_after left where it truly is;
//   * already at head → no scan, a logged no-op.
// Catalog: a write returning fewer rows than offered is ok:false (never a logged success).

const logged: Array<Record<string, unknown>> = []
const deferred: Array<() => Promise<unknown>> = []
const db = vi.hoisted(() => ({
  cursor: 1000 as number | null,
  cursorReadError: null as { message: string } | null,
  cursorWriteError: null as { message: string } | null,
  writes: [] as Array<{ table: string; rows: unknown[] }>,
  shortWrite: false,
  refreshCalls: 0,
  refreshError: null as { message: string } | null,
  sneakerKnown: [{ template_id: 10019 }] as Array<{ template_id: number }>,
  sneakerReadError: null as { message: string } | null,
  rarityCalls: [] as string[],
  rarityError: null as { message: string } | null,
}))
const newSneakerz = vi.fn()
const scan = vi.fn()
const resolve = vi.fn()
const write = vi.fn()
const openScan = vi.fn()
const openWrite = vi.fn()
const okOpenings = { mints: [], opens: [], deliveries: [], items: [], counts: { windows: 0, minted_events: 0, opened_events: 0, distributor_withdrawals: 0, tx_read_failed: 0, opener_not_found: 0, holder_read_failed: 0 }, firstFailed: null, firstError: null, firstTxFailedHeight: null }
let head = 1500

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => Promise<unknown>) => { deferred.push(fn) } }
})
vi.mock("@/lib/supabase", () => {
  const from = (table: string) => {
    const q: Record<string, unknown> = {}
    q.select = () => q
    q.eq = () => q
    // Keyset page of stored Sneakerz template ids (catalog mode, 2026-12-11).
    q.gt = () => q
    q.order = () => q
    q.limit = async () => (db.sneakerReadError ? { data: null, error: db.sneakerReadError } : { data: table === "sneakerz_templates" ? db.sneakerKnown : [], error: null })
    q.single = async () => (db.cursorReadError ? { data: null, error: db.cursorReadError } : { data: { last_processed_block: db.cursor }, error: null })
    q.update = (row: { last_processed_block: number }) => ({
      eq: async () => {
        if (db.cursorWriteError) return { error: db.cursorWriteError }
        db.cursor = row.last_processed_block
        return { error: null }
      },
    })
    q.upsert = (rows: unknown[]) => ({
      select: async () => {
        db.writes.push({ table, rows })
        return { data: db.shortWrite ? rows.slice(1) : rows, error: null }
      },
    })
    return q
  }
  return { supabaseAdmin: { from, rpc: async (f: string, a: Record<string, unknown>) => {
    if (f === "refresh_ballerz_rarity" || f === "refresh_sneakerz_rarity") {
      db.rarityCalls.push(f)
      return db.rarityError ? { data: null, error: db.rarityError } : { data: 3, error: null }
    }
    if (f === "refresh_mfl_pack_returns") {
      db.refreshCalls++
      return db.refreshError ? { data: null, error: db.refreshError } : { data: 6, error: null }
    }
    logged.push(a)
    return { data: null, error: null }
  } } }
})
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
vi.mock("@/lib/flow-items/chain", () => ({ getSealedHeight: async () => head, fetchEventRange: async () => [], readFromHolders: async () => [], runScript: async () => ({}) }))
// 2026-12-06: the live tick also reads Gaia deposits (where a Baller went between daily censuses).
const gaiaScan = vi.fn()
const gaiaApply = vi.fn()
const census = vi.fn()
vi.mock("@/lib/flow-items/census", () => ({
  scanGaiaDeposits: (...a: unknown[]) => gaiaScan(...a),
  applyGaiaDeposits: (...a: unknown[]) => gaiaApply(...a),
  runBallerzCensus: (...a: unknown[]) => census(...a),
}))
vi.mock("@/lib/flow-items/catalog", () => ({
  readPackTemplates: async () => [{ id: 1 }, { id: 2 }],
  readBallerzTemplates: async () => [{ template_id: 1, minted: 1 }, { template_id: 2, minted: null }],
  readNewSneakerzTemplates: (...a: unknown[]) => newSneakerz(...a),
}))

const url = "https://t/api/flow-items-indexer"
const TOKEN = "live-token"
const okScan = { candidates: [{}, {}], counts: { windows: 6 }, firstFailed: null, firstError: null }
const okResolve = { sales: [{ kind: "player" }], items: [], counts: {}, priced: 2 }

async function tick() {
  const res = await POST(makeReq({ url, auth: `Bearer ${TOKEN}` }))
  expect(res.status).toBe(202)
  while (deferred.length) await deferred.shift()!()
  return logged.at(-1) as Record<string, unknown>
}

let POST: (req: any) => Promise<Response>
beforeAll(async () => {
  vi.resetModules()
  process.env.INGEST_SECRET_TOKEN = TOKEN
  POST = (await import("@/app/api/flow-items-indexer/route")).POST as any
})
beforeEach(() => {
  logged.length = 0
  deferred.length = 0
  db.cursor = 1000
  db.cursorReadError = null
  db.cursorWriteError = null
  db.writes = []
  db.shortWrite = false
  head = 1500
  scan.mockReset().mockResolvedValue(okScan)
  resolve.mockReset().mockResolvedValue(okResolve)
  write.mockReset().mockResolvedValue({ written: 1, itemsWritten: 0 })
  openScan.mockReset().mockResolvedValue(okOpenings)
  openWrite.mockReset().mockResolvedValue({ opens: 0, deliveries: 0, items: 0 })
  gaiaScan.mockReset().mockResolvedValue({ deposits: [], windows: 2, firstFailed: null, firstError: null })
  gaiaApply.mockReset().mockResolvedValue({ deposits: 0 })
  census.mockReset()
})

describe("live tick", () => {
  it("scans cursor+1 → head, advances the cursor, logs ok", async () => {
    const run = await tick()
    expect(scan.mock.calls[0].slice(0, 2)).toEqual([1001, 1500])
    expect(db.cursor).toBe(1500)
    expect(run).toMatchObject({ p_pipeline: "flow-items-indexer", p_ok: true, p_rows_written: 1, p_cursor_before: "1000", p_cursor_after: "1500" })
  })

  it("holds the cursor just below a window that failed, and the run is ok:false", async () => {
    scan.mockResolvedValue({ ...okScan, firstFailed: 1251, firstError: "HTTP 503" })
    const run = await tick()
    expect(db.cursor).toBe(1250)
    expect(run).toMatchObject({ p_ok: false, p_cursor_after: "1250" })
    expect(String(run.p_error)).toContain("1251")
  })

  it("holds the cursor below a sale whose transaction could not be read (it was dropped), ok:false", async () => {
    resolve.mockResolvedValue({ ...okResolve, counts: { tx_read_failed: 1 }, firstTxFailedHeight: 1400 })
    const run = await tick()
    expect(db.cursor).toBe(1399)
    expect(run).toMatchObject({ p_ok: false, p_cursor_after: "1399" })
    expect(String(run.p_error)).toMatch(/dropped.*1400/)
  })

  it("with both a failed window and a dropped sale, the cursor holds below the LOWER one", async () => {
    scan.mockResolvedValue({ ...okScan, firstFailed: 1251, firstError: "HTTP 503" })
    resolve.mockResolvedValue({ ...okResolve, counts: { tx_read_failed: 1 }, firstTxFailedHeight: 1100 })
    await tick()
    expect(db.cursor).toBe(1099)
  })

  it("scans MFL Pack openings over the SAME range and records what it found", async () => {
    openScan.mockResolvedValue({ ...okOpenings, opens: [{ open_tx: "o1" }], deliveries: [{ delivery_tx: "d1" }] })
    openWrite.mockResolvedValue({ opens: 1, deliveries: 1, items: 3 })
    const run = await tick()
    expect(openScan.mock.calls[0].slice(0, 2)).toEqual([1001, 1500])
    expect(run).toMatchObject({ p_ok: true, p_cursor_after: "1500" })
    expect((run.p_extra as Record<string, any>).openings).toMatchObject({ opens_written: 1, deliveries_written: 1, players_read: 3 })
  })

  it("an openings window or tx that failed holds the cursor below it — a missed opening is never a finished run", async () => {
    openScan.mockResolvedValue({ ...okOpenings, firstFailed: 1301, firstError: "HTTP 429" })
    let run = await tick()
    expect(db.cursor).toBe(1300)
    expect(run).toMatchObject({ p_ok: false })
    expect(String(run.p_error)).toContain("openings window 1301")
    db.cursor = 1000
    openScan.mockResolvedValue({ ...okOpenings, firstTxFailedHeight: 1450, counts: { ...okOpenings.counts, tx_read_failed: 1 } })
    run = await tick()
    expect(db.cursor).toBe(1449)
    expect(String(run.p_error)).toMatch(/opening\/delivery tx.*1450/)
  })

  it("refreshes What MFL Packs returned on the first tick of an hour only; a failed refresh is recorded and does not fail the run", async () => {
    db.refreshCalls = 0
    db.refreshError = null
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(new Date("2026-11-29T17:03:00Z"))
      let run = await tick()
      expect(db.refreshCalls).toBe(1)
      expect((run.p_extra as Record<string, any>).pack_returns).toEqual({ rows: 6 })
      db.cursor = 1000
      vi.setSystemTime(new Date("2026-11-29T17:23:00Z"))
      run = await tick()
      expect(db.refreshCalls).toBe(1)
      expect((run.p_extra as Record<string, any>).pack_returns).toBeUndefined()
      db.cursor = 1000
      db.refreshError = { message: "timeout" }
      vi.setSystemTime(new Date("2026-11-29T18:03:00Z"))
      run = await tick()
      expect((run.p_extra as Record<string, any>).pack_returns).toEqual({ error: "timeout" })
      expect(run).toMatchObject({ p_ok: true })
    } finally {
      vi.useRealTimers()
      db.refreshError = null
    }
  })

  it("a failed cursor write is ok:false and reports the cursor where it IS", async () => {
    db.cursorWriteError = { message: "permission denied" }
    const run = await tick()
    expect(run).toMatchObject({ p_ok: false, p_cursor_after: "1000" })
    expect(String(run.p_error)).toContain("cursor advance")
  })

  it("a failed sale write fails the run and leaves the cursor unmoved", async () => {
    write.mockRejectedValue(new Error("flow_item_sales write: boom"))
    const run = await tick()
    expect(db.cursor).toBe(1000)
    expect(run).toMatchObject({ p_ok: false })
  })

  it("an unreadable cursor fails the run without scanning", async () => {
    db.cursorReadError = { message: "timeout" }
    const run = await tick()
    expect(scan).not.toHaveBeenCalled()
    expect(run).toMatchObject({ p_ok: false })
  })

  it("at the head it is a logged no-op", async () => {
    head = 1000
    const run = await tick()
    expect(scan).not.toHaveBeenCalled()
    expect(run).toMatchObject({ p_ok: true, p_rows_written: 0 })
  })

  it("caps one tick at 60,000 blocks", async () => {
    head = 1_000_000
    await tick()
    expect(scan.mock.calls[0].slice(0, 2)).toEqual([1001, 61000])
  })
})

describe("Gaia deposits on the live tick (2026-12-06)", () => {
  it("reads the SAME range and records what it stored", async () => {
    gaiaScan.mockResolvedValue({ deposits: [{ id: "5402", to: "0xab08c6d1bd71756a", height: 1200 }], windows: 2, firstFailed: null, firstError: null })
    gaiaApply.mockResolvedValue({ deposits: 1, wallets: 1, wallets_added: 1, ballerz_read: 1, ballerz_written: 1 })
    const run = await tick()
    expect(gaiaScan.mock.calls[0].slice(0, 2)).toEqual([1001, 1500])
    expect(run).toMatchObject({ p_ok: true, p_cursor_after: "1500" })
    expect((run.p_extra as { gaia_deposits: unknown }).gaia_deposits).toMatchObject({ ballerz_written: 1, wallets_added: 1 })
  })

  it("a Gaia window that failed holds the cursor below it and the run is ok:false", async () => {
    gaiaScan.mockResolvedValue({ deposits: [], windows: 2, firstFailed: 1251, firstError: "HTTP 429" })
    const run = await tick()
    expect(db.cursor).toBe(1250)
    expect(run).toMatchObject({ p_ok: false, p_cursor_after: "1250" })
    expect(String(run.p_error)).toContain("Gaia deposit window 1251")
  })

  it("a failed Gaia write holds the whole range — the deposits are re-read, never a logged success", async () => {
    gaiaScan.mockResolvedValue({ deposits: [{ id: "1", to: "0xab08c6d1bd71756a", height: 1200 }], windows: 2, firstFailed: null, firstError: null })
    gaiaApply.mockRejectedValue(new Error("flow_items write: refused"))
    const run = await tick()
    expect(db.cursor).toBe(1000)
    expect(run).toMatchObject({ p_ok: false, p_cursor_after: "1000" })
    expect(String(run.p_error)).toContain("Gaia deposits not stored")
    expect((run.p_extra as { gaia_deposits: { error: string } }).gaia_deposits.error).toContain("refused")
  })

  it("an earlier failure keeps its own error text; the Gaia hold still applies", async () => {
    scan.mockResolvedValue({ ...okScan, firstFailed: 1401, firstError: "boom" })
    gaiaScan.mockResolvedValue({ deposits: [], windows: 2, firstFailed: 1251, firstError: "HTTP 429" })
    const run = await tick()
    expect(db.cursor).toBe(1250)
    expect(String(run.p_error)).toContain("window 1401")
  })
})

describe("census mode (2026-12-06)", () => {
  it("runs synchronously, logs ballerz-holder-census with its counts, and answers 200 only when ok", async () => {
    census.mockResolvedValue({ ok: true, error: null, counts: { ballerz_read: 7591, ballerz_written: 7591, nfts_unread: 0 } })
    const res = await POST(makeReq({ url: url + "?mode=census", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(200)
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "ballerz-holder-census", p_ok: true, p_rows_found: 7591, p_rows_written: 7591, p_collection_slug: "ballerz" })
    census.mockResolvedValue({ ok: false, error: "2 wallet batch(es) failed to scan", counts: {} })
    const bad = await POST(makeReq({ url: url + "?mode=census", auth: `Bearer ${TOKEN}` }))
    expect(bad.status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "ballerz-holder-census", p_ok: false, p_error: "2 wallet batch(es) failed to scan" })
  })

  it("is gated like every other mode", async () => {
    const res = await POST(makeReq({ url: url + "?mode=census" }))
    expect(res.status).toBe(401)
    expect(census).not.toHaveBeenCalled()
  })
})

describe("catalog mode", () => {
  beforeEach(() => {
    db.sneakerReadError = null
    db.rarityCalls = []
    db.rarityError = null
    newSneakerz.mockReset().mockResolvedValue({ rows: [], templatesInSet: 1, skippedOverCap: 0 })
  })

  it("writes pack templates and Ballerz, and reports unread minted counts", async () => {
    const res = await POST(makeReq({ url: url + "?mode=catalog", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, pack_templates_written: 2, ballerz_templates_written: 2, ballerz_minted_templates: 1, ballerz_minted_unread: 1 })
    expect(db.writes.map((w) => w.table)).toEqual(["mfl_pack_templates", "ballerz_templates"])
  })

  // 2026-12-11: Sneakerz (Gaia set 7) — only templates RPC has not stored are read and written.
  it("reads only Sneakerz templates RPC has not stored, and writes them", async () => {
    newSneakerz.mockResolvedValue({ rows: [{ template_id: 30800, minted: 1 }, { template_id: 30801, minted: null }], templatesInSet: 20737, skippedOverCap: 0 })
    const res = await POST(makeReq({ url: url + "?mode=catalog", auth: `Bearer ${TOKEN}` }))
    const body = await res.json()
    expect(newSneakerz.mock.calls[0][0]).toEqual(new Set([10019]))
    expect(body).toMatchObject({ ok: true, sneakerz_templates_known: 1, sneakerz_templates_new: 2, sneakerz_templates_written: 2, sneakerz_minted_unread: 1 })
    expect(db.writes.map((w) => w.table)).toContain("sneakerz_templates")
    // Both rarity rankings are refreshed after the catalog wrote to them.
    expect(db.rarityCalls).toEqual(["refresh_ballerz_rarity", "refresh_sneakerz_rarity"])
    expect(body).toMatchObject({ ballerz_rarity_rows_changed: 3, sneakerz_rarity_rows_changed: 3 })
  })

  it("no new Sneakerz: only the Ballerz ranking is refreshed; a failed refresh fails the run", async () => {
    await POST(makeReq({ url: url + "?mode=catalog", auth: `Bearer ${TOKEN}` }))
    expect(db.rarityCalls).toEqual(["refresh_ballerz_rarity"])
    db.rarityError = { message: "timeout" }
    const res = await POST(makeReq({ url: url + "?mode=catalog", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "flow-items-catalog", p_ok: false })
  })

  it("a failed read of the stored Sneakerz ids fails the run rather than re-reading the whole set", async () => {
    db.sneakerReadError = { message: "timeout" }
    const res = await POST(makeReq({ url: url + "?mode=catalog", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(500)
    expect(newSneakerz).not.toHaveBeenCalled()
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "flow-items-catalog", p_ok: false })
  })

  it("a write returning fewer rows than offered is ok:false, never a logged success", async () => {
    db.shortWrite = true
    const res = await POST(makeReq({ url: url + "?mode=catalog", auth: `Bearer ${TOKEN}` }))
    expect(res.status).toBe(500)
    expect(logged.at(-1)).toMatchObject({ p_pipeline: "flow-items-catalog", p_ok: false })
  })
})
