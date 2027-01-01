import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// Route integration test for /api/cron/panini-ingest (POST push ingest). Auth:
// Bearer INGEST_SECRET_TOKEN or CRON_SECRET, else 401. Deep legs: the empty-body
// 202 no-op, and the captured after() body — editions dedup + chunked upsert (+
// error branch), the fmv insert-then-supersede-delete, the pack-state upsert, the serials
// dedup + upsert (+ error), the success logRun, and the thrown-body catch. The
// normalize helpers are mocked so row shapes are deterministic.

const st = vi.hoisted(() => ({
  edUpsert: { data: [{ id: "e1" }] as { id: string }[] | null, error: null as any },
  serUpsert: { data: [{ id: "s1" }] as { id: string }[] | null, error: null as any },
  // R120: the fmv insert sits behind the same FK that was aborting the editions upsert, so its
  // error has to be injectable — it was previously unreadable by construction (`insert` resolved
  // to a bare { error: null } and nothing looked at it).
  fmvInsert: { data: [{ id: "f1" }] as { id: string }[] | null, error: null as any },
  packUpsert: { data: [{ id: "p1" }] as { id: string }[] | null, error: null as any },
  // pack-state reads (the id map) are served separately from the upsert's returned rows.
  packStateRead: null as { data: any[] | null; error: any } | null,
  packDeletes: [] as string[][],
  packDeleteResult: null as { data: any[] | null; error: any } | null,
  // Sale writes go through panini_apply_last_sales, one call per batch (2027-01-01).
  saleApply: null as { data: any; error: any } | null,
  saleApplyQueue: [] as { data: any; error: any }[],
  saleApplyCalls: [] as { p_sales: { sku: string; amount_usd: number; sold_at: string | null; guard: boolean }[] }[],
  updates: [] as { table: string; patch: any; sku: string | null; or: string | null }[],
  runs: [] as any[],
  isFilters: [] as { table: string; col: string; val: unknown }[],
  captured: null as null | (() => Promise<void>),
  throwInWalk: false,
  recent: { data: [] as unknown[] | null, error: null as null | { message: string } },
  recentCalls: [] as unknown[],
  // panini-1.4.0 (2026-10-24): the default engine reads panini_recent_sales_fmv_v2 (panini_sales); the
  // 1.3.1 kill switch reads panini_recent_sales_fmv (serials). Same fixture, separate call logs.
  recentV2Calls: [] as unknown[],
  // panini_last_sales_fmv (the 1.2.0 LOW-tier input, 2026-09-30).
  last: { data: [] as unknown[] | null, error: null as null | { message: string } },
  lastCalls: [] as unknown[],
  // panini_sales_spread (the 1.3.0 LABEL input, 2026-10-15).
  spread: { data: [] as unknown[] | null, error: null as null | { message: string } },
  spreadCalls: [] as unknown[],
  prior: { data: [], error: null } as { data: unknown; error: { message: string } | null },
  priorCalls: [] as unknown[],
  // 2026-09-25: order of the fmv writes, so a test can pin insert-BEFORE-delete.
  fmvOps: [] as string[],
  fmvInserted: [] as any[][],
  fmvDelete: { data: null, error: null as null | { message: string } },
  // Multi-product gate (2026-09-28): the panini_products registry read, and every registry write.
  products: { data: [{ set_id: 2332, name: "2026 Panini NFT Prizm World Cup Soccer", walk_cards: true }] as unknown[] | null, error: null as null | { message: string } },
  registryUpserts: [] as { table: string; rows: any; opts: any }[],
  packRowsArgs: [] as unknown[][],
  // 2026-09-28: panini_sales_ingest — every sale record into panini_sales.
  salesHist: { data: { valid: 0, stored_new: 0, refreshed: 0, recent_reads: 0, gaps_now: 0 } as unknown, error: null as null | { message: string } },
  salesHistCalls: [] as unknown[],
  // 2026-11-08: panini_pack_drops (Panini's own release dates).
  dropsUpsert: { data: [{ pack_id: "1060" }] as unknown[] | null, error: null as null | { message: string } },
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: any) => { st.captured = fn } }
})
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    // panini_recent_sales_fmv (the 1.1.0 FMV input, 2026-09-24) is a READ, not a pipeline log —
    // kept out of st.runs so every "st.runs[i] is a logRun" assertion below still holds.
    rpc: async (n: string, args: unknown) => {
      if (n === "panini_recent_sales_fmv") { st.recentCalls.push(args); return st.recent }
      if (n === "panini_recent_sales_fmv_v2") { st.recentV2Calls.push(args); return st.recent }
      if (n === "panini_last_sales_fmv") { st.lastCalls.push(args); return st.last }
      if (n === "panini_sales_spread") { st.spreadCalls.push(args); return st.spread }
      if (n === "panini_prior_sales_median") { st.priorCalls.push(args); return st.prior }
      if (n === "panini_apply_last_sales") {
        const a = args as (typeof st.saleApplyCalls)[number]
        st.saleApplyCalls.push(a)
        return st.saleApplyQueue.shift() ?? st.saleApply ?? { data: { written: a.p_sales.length, unchanged: 0, stale: 0, missed: 0, bad_stamp: 0 }, error: null }
      }
      if (n === "panini_sales_ingest") { st.salesHistCalls.push(args); return st.salesHist }
      st.runs.push(args); return { data: null, error: null }
    },
    from(table: string) {
      let isUpdate = false
      let isInsert = false
      let isDelete = false
      let isUpsert = false
      let isPackDelete = false
      let packDeleteIds: string[] = []
      let rec: (typeof st.updates)[number] | null = null
      const b: any = {
        upsert: (rows: any, opts: any) => { isUpsert = true; if (table === "panini_products" || table === "panini_pack_pages" || table === "panini_pack_state" || table === "panini_pack_drops") st.registryUpserts.push({ table, rows, opts }); return b },
        insert: (rows: any) => { isInsert = true; if (table === "panini_fmv_snapshots") { st.fmvOps.push("insert"); st.fmvInserted.push(rows) } return b },
        delete: () => { if (table === "panini_fmv_snapshots") { st.fmvOps.push("delete"); isDelete = true } if (table === "panini_pack_state") isPackDelete = true; return b },
        in: (_c: string, v: any) => { if (isPackDelete) packDeleteIds = v; return b }, gte: () => b,
        lt: (c: string) => { if (isDelete && table === "panini_fmv_snapshots") st.fmvOps.push(`lt:${c}`); return isDelete ? Promise.resolve(st.fmvDelete) : b },
        update: (patch: any) => { isUpdate = true; rec = { table, patch, sku: null, or: null }; st.updates.push(rec); return b },
        eq: (_c: string, v: any) => { if (rec) rec.sku = v; return b },
        or: (expr: string) => { if (rec) rec.or = expr; return b },
        is: (c: string, v: unknown) => { if (rec) st.isFilters.push({ table, col: c, val: v }); return b },
        select: async () => {
          if (table === "panini_pack_drops") return st.dropsUpsert
          if (table === "panini_products" && !isUpsert) return st.products
          if (table === "panini_products" || table === "panini_pack_pages") return { data: [{ id: "r" }], error: null }
          if (isUpdate) return { data: [{ id: "u1" }], error: null }
          if (isInsert && table === "panini_fmv_snapshots") return st.fmvInsert
          if (table === "panini_pack_state" && isPackDelete) { st.packDeletes.push(packDeleteIds); return st.packDeleteResult ?? { data: packDeleteIds.map((id) => ({ id })), error: null } }
          if (table === "panini_pack_state" && !isUpsert && st.packStateRead) return st.packStateRead
          if (table === "panini_pack_state") return st.packUpsert
          return table === "panini_editions" ? st.edUpsert : st.serUpsert
        },
        then: (r: any) => r({ data: [], error: null }),
      }
      return b
    },
  },
}))
vi.mock("@/lib/chains/panini/ingest-normalize", async (importOriginal) => ({
  // The real per-field merge (pure; unit-tested in panini-ingest-normalize.test.ts).
  mergePackRowsById: ((await importOriginal()) as typeof import("@/lib/chains/panini/ingest-normalize")).mergePackRowsById,
  toEditionRow: (c: any) => { if (st.throwInWalk) throw new Error("normalize boom"); return { external_id: c.sku, collection_id: "p1" } },
  toFmvRow: (c: any) => (c.fmv ? { edition_id: c.sku, fmv_usd: c.fmv, algo_version: "panini-1.0.0" } : null),
  toFmvRowV11: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null) => (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? c.fmv, algo_version: "panini-1.1.0" } : null),
  toFmvRowV12: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null, l?: { fmv_usd: number } | null) =>
    (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? l?.fmv_usd ?? c.fmv, algo_version: "panini-1.2.0" } : null),
  // The label rule itself is unit-tested for real in panini-ingest-normalize.test.ts; the stub
  // only records which spread row the route handed it.
  toFmvRowV13: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null, l?: { fmv_usd: number } | null, sp?: { n_sales: number } | null) =>
    (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? l?.fmv_usd ?? c.fmv, algo_version: "panini-1.3.0", spread_n: sp?.n_sales ?? null } : null),
  // The spike guard is unit-tested for real in panini-ingest-normalize.test.ts; the stub records the prior row.
  toFmvRowV131: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null, l?: { fmv_usd: number } | null, sp?: { n_sales: number } | null, pr?: { prior_median_usd: number } | null) =>
    (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? l?.fmv_usd ?? c.fmv, algo_version: "panini-1.3.1", spread_n: sp?.n_sales ?? null, prior_med: pr?.prior_median_usd ?? null } : null),
  // 1.4.0 is 1.3.1's rows re-stamped; the stub records the same inputs under the 1.4.0 label.
  toFmvRowV14: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null, l?: { fmv_usd: number } | null, sp?: { n_sales: number } | null, pr?: { prior_median_usd: number } | null) =>
    (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? l?.fmv_usd ?? c.fmv, algo_version: "panini-1.4.0", spread_n: sp?.n_sales ?? null, prior_med: pr?.prior_median_usd ?? null } : null),
  // 1.4.2 (2026-11-09) is 1.4.0's rows with the HIGH depth rule; the rule is unit-tested for real.
  toFmvRowV142: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null, l?: { fmv_usd: number } | null, sp?: { n_sales: number } | null, pr?: { prior_median_usd: number } | null) =>
    (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? l?.fmv_usd ?? c.fmv, algo_version: "panini-1.4.2", spread_n: sp?.n_sales ?? null, prior_med: pr?.prior_median_usd ?? null } : null),
  // 1.5.0 (2026-12-29) is 1.4.2's rows with the MEDIUM trim; the rule is unit-tested for real.
  toFmvRowV15: (c: { sku: string; fmv?: number }, _n: string, r?: { fmv_usd: number } | null, l?: { fmv_usd: number } | null, sp?: { n_sales: number } | null, pr?: { prior_median_usd: number } | null) =>
    (c.fmv ? { edition_id: c.sku, fmv_usd: r?.fmv_usd ?? l?.fmv_usd ?? c.fmv, algo_version: "panini-1.5.0", spread_n: sp?.n_sales ?? null, prior_med: pr?.prior_median_usd ?? null } : null),
  toPackRow: (p: any, _n: string, sid: number | null = null) => { st.packRowsArgs.push([p, sid]); return { id: p.rowId ?? p.pack_sku, product_set_id: sid, price_usd: p.price ?? null, floor_usd: p.floor ?? null } },
  // The real parser, except that the fixtures' short skus ("c1", "a") stand for WC cards — the
  // product the route has always written — so every pre-existing case keeps its meaning.
  pskuSetId: (k: unknown) => { const m = typeof k === "string" ? k.match(/^packcard-(\d+)_/) : null; return m ? Number(m[1]) : (typeof k === "string" && !k.startsWith("packcard-") ? 2332 : null) },
  toSerialRow: (s: any) => ({ sku: s.sku, edition_external_id: s.ed }),
  // Reducer + filter guard are unit-tested for real in panini-ingest-normalize.test.ts; here they
  // are stubbed so the route's write behaviour is what the assertions are about.
  latestSalesBySku: (recs: any[]) =>
    new Map((recs ?? []).map((r: any) => [r.sku, { sku: r.sku, amount_usd: r.amt, sold_at: r.at ?? null }])),
  isStrictIsoUtc: (v: any) => typeof v === "string" && /Z$/.test(v),
  // Real shape test: it is pure, and the route's unrecognised-key count is asserted below.
  unrecognisedSaleKeys: (recs: any[]) =>
    (recs ?? []).map((r: any) => String(r?.url_key ?? r?.sku ?? "").trim())
      .filter((k: string) => !/^[A-Za-z0-9_-]+__\d+_\d+$/.test(k) && !/^packcard-\d+_\d+_\d+_\d+_\d+$/.test(k)),
}))

import { POST } from "@/app/api/cron/panini-ingest/route"

const url = "https://t/api/cron/panini-ingest"
beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "ingest"
  delete process.env.CRON_SECRET
  st.edUpsert = { data: [{ id: "e1" }], error: null }
  st.serUpsert = { data: [{ id: "s1" }], error: null }
  st.fmvInsert = { data: [{ id: "f1" }], error: null }
  st.packUpsert = { data: [{ id: "p1" }], error: null }
  st.packStateRead = null; st.packDeletes = []; st.packDeleteResult = null
  st.saleApply = null; st.saleApplyQueue = []; st.saleApplyCalls = []
  st.updates = []; st.runs = []; st.captured = null; st.throwInWalk = false; st.isFilters = []
  st.recent = { data: [], error: null }; st.recentCalls = []; st.recentV2Calls = []
  st.last = { data: [], error: null }; st.lastCalls = []
  st.spread = { data: [], error: null }; st.spreadCalls = []
  st.prior = { data: [], error: null }; st.priorCalls = []
  st.fmvOps = []; st.fmvInserted = []; st.fmvDelete = { data: null, error: null }
  st.products = { data: [{ set_id: 2332, name: "2026 Panini NFT Prizm World Cup Soccer", walk_cards: true }], error: null }
  st.registryUpserts = []; st.packRowsArgs = []
  st.salesHist = { data: { valid: 0, stored_new: 0, refreshed: 0, recent_reads: 0, gaps_now: 0 }, error: null }; st.salesHistCalls = []
  st.dropsUpsert = { data: [{ pack_id: "1060" }], error: null }
  delete process.env.PANINI_FMV_ENGINE
})
afterEach(() => { delete process.env.CRON_SECRET })

describe("panini-ingest — auth + empty", () => {
  it("401s with no auth", async () => { expect((await POST(makeReq({ url }))).status).toBe(401) })
  it("401s with a wrong bearer", async () => { expect((await POST(makeReq({ url, auth: "Bearer wrong" }))).status).toBe(401) })
  it("accepts a Bearer CRON_SECRET", async () => {
    process.env.CRON_SECRET = "cron"
    const res = await POST(makeReq({ url, auth: "Bearer cron", body: {} }))
    expect(res.status).toBe(202)
    expect((await res.json()).skipped).toBe("empty")
  })
  it("202 empty no-op logs a skip run", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: {} }))
    expect((await res.json()).accepted).toBe(false)
    expect(st.runs[0].p_extra.skip).toBe("empty")
  })
})

/**
 * The per-walk enumeration marker (2026-08-15).
 *
 * The runner posts `{ enum: {...} }` once per walk, BEFORE the long per-card walk, because how
 * much of the grid was enumerated previously existed nowhere in the DB — only a console line and
 * a size-capped local JSONL — which is why a ~6x throughput collapse went unnoticed for days.
 *
 * ⚠ THE PROPERTY THAT MATTERS: this marker carries no rows, so it must NOT be logged under the
 * `panini-ingest` pipeline name. `detect_stalled_pipelines()` keys on
 * `max(started_at) WHERE pipeline = w.pipeline`, and `panini-ingest` is on
 * `pipeline_cadence_watchlist` (360 min, calibrated for the home box going dark). A marker under
 * the watched name would refresh `last_run` at the start of every walk and silence that arm on
 * precisely the failure it exists to expose — a walk that enumerates and then dies having
 * captured nothing would still read as alive.
 */
describe("panini-ingest — the enumeration marker must not silence the stall arm", () => {
  const WATCHED_PIPELINE = "panini-ingest" // the name on pipeline_cadence_watchlist
  const enumBody = { enum: { enum_stop: "stable", grid_pages: 41, grid_items: 1230, wc_pskus: 392 } }

  it("logs the marker under a DIFFERENT pipeline than the watched one", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: enumBody }))
    expect(res.status).toBe(202)
    expect(st.runs).toHaveLength(1)
    expect(st.runs[0].p_pipeline).not.toBe(WATCHED_PIPELINE)
    // …and it is still attributed to Panini, so the row is findable.
    expect(st.runs[0].p_pipeline).toContain("panini")
    expect(st.runs[0].p_extra.enum.grid_pages).toBe(41)
  })

  it("does not count the marker as ingested rows", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: enumBody }))
    // A marker describes the walk; counting it would inflate rows_found on a payload that
    // wrote nothing, making a dead walk look productive in exactly the rollup used to spot this.
    expect(st.runs[0].p_rows_found).toBe(0)
    expect(st.runs[0].p_rows_written).toBe(0)
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("a genuinely empty body still logs under the watched pipeline (marker did not move it)", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: {} }))
    expect(st.runs[0].p_pipeline).toBe(WATCHED_PIPELINE)
    expect(st.runs[0].p_extra.skip).toBe("empty")
  })

  it("keeps ONE home for the marker even when rows ride along in the same payload", async () => {
    // The runner posts the marker standalone today, so this is the forward-compatible case: if a
    // payload ever carries both, the marker must still land under the marker pipeline rather than
    // being attached to the ingest row — otherwise the same telemetry lives in two pipelines and
    // any later reader has to know to union them.
    const res = await POST(makeReq({
      url, auth: "Bearer ingest", body: { ...enumBody, cards: [{ sku: "c1", fmv: 5 }] },
    }))
    expect(res.status).toBe(202)
    await st.captured!()

    const markerRuns = st.runs.filter((r: any) => r.p_extra?.enum)
    expect(markerRuns).toHaveLength(1)
    expect(markerRuns[0].p_pipeline).not.toBe(WATCHED_PIPELINE)

    // The rows are still ingested normally, under the watched pipeline.
    const ingestRuns = st.runs.filter((r: any) => r.p_pipeline === WATCHED_PIPELINE)
    expect(ingestRuns).toHaveLength(1)
    expect(ingestRuns[0].p_rows_found).toBe(1)
    expect(ingestRuns[0].p_extra.enum).toBeUndefined()
  })

  it.each([
    ["an array", [1, 2, 3]],
    ["a string", "41 pages"],
    ["null", null],
  ])("treats %s as no marker and falls back to the empty no-op", async (_label, value) => {
    // The marker is spread into `extra` as an object; a non-object would produce a row whose
    // `extra.enum` cannot be read by the queries this telemetry exists to serve.
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { enum: value } }))
    expect((await res.json()).accepted).toBe(false)
    expect(st.runs[0].p_pipeline).toBe(WATCHED_PIPELINE)
    expect(st.runs[0].p_extra.skip).toBe("empty")
  })
})

/**
 * The runner's watchdog report (2026-10-03, scripts/panini-stall-watchdog.mjs). The 10:00 AM PT
 * walk read its walk order and then went silent for 80+ min, and from the server a hung runner and
 * a sleeping PC were the same silence. The runner now posts which one it was, and where.
 */
describe("panini-ingest — the runner's stall/slept report", () => {
  const WATCHED_PIPELINE = "panini-ingest"

  it("a STALL is a failed walk under the enum pipeline, naming the phase it hung in", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { stall: { kind: "stall", phase: "enum", detail: "Basketball", idle_min: 16 } } }))
    expect(res.status).toBe(202)
    expect(st.runs).toHaveLength(1)
    expect(st.runs[0].p_pipeline).toBe("panini-ingest-enum")
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_error).toContain("phase=enum (Basketball)")
    expect(st.runs[0].p_error).toContain("16 min")
    expect(st.runs[0].p_rows_found).toBe(0)
  })

  it("a SLEEP is recorded, not failed — the walk carries on after the PC wakes", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { stall: { kind: "slept", phase: "walk", detail: "120/900", gap_min: 47 } } }))
    expect(st.runs[0].p_pipeline).toBe("panini-ingest-enum")
    expect(st.runs[0].p_ok).toBe(true)
    expect(st.runs[0].p_extra.stall).toEqual({ kind: "slept", phase: "walk", detail: "120/900", minutes: 47 })
  })

  it("never refreshes the watched pipeline (a hung walk must still read as silent there)", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { stall: { kind: "stall", phase: "walk", detail: null, idle_min: 15 } } }))
    expect(st.runs.map((r: any) => r.p_pipeline)).not.toContain(WATCHED_PIPELINE)
  })

  it.each([
    ["an unknown kind", { kind: "crashed", phase: "enum", idle_min: 3 }],
    ["no minutes", { kind: "stall", phase: "enum" }],
    ["no phase", { kind: "stall", idle_min: 3 }],
    ["an array", [1]],
  ])("treats %s as no report (empty no-op), never a half-read row", async (_l, value) => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { stall: value } }))
    expect((await res.json()).accepted).toBe(false)
    expect(st.runs).toHaveLength(1)
    expect(st.runs[0].p_pipeline).toBe(WATCHED_PIPELINE)
    expect(st.runs[0].p_extra.skip).toBe("empty")
  })
})

/**
 * Product names from collectors' collections (2026-10-04, lib/chains/panini/product-names.ts): the
 * collector walk posts (set id, collection name, cards) and the route names only unambiguous set ids,
 * and only where the name is still NULL.
 */
describe("panini-ingest — product names from collections", () => {
  it("names an unambiguous set id, only into a NULL name, and logs it under the enum pipeline", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { product_names: [
      { set_id: 1959, name: "2021-22 Panini NFT Prizm Basketball", n: 12 },
      { set_id: 1959, name: "Something Else", n: 1 },
      { set_id: 1574, name: "A", n: 2 }, { set_id: 1574, name: "B", n: 2 }, // ambiguous
    ] } }))
    expect(res.status).toBe(202)
    const ups = st.updates.filter((u: any) => u.table === "panini_products")
    expect(ups).toEqual([{ table: "panini_products", patch: { name: "2021-22 Panini NFT Prizm Basketball" }, sku: 1959, or: null }])
    // Never over an existing name: the update is filtered to name IS NULL.
    expect(st.isFilters).toEqual([{ table: "panini_products", col: "name", val: null }])
    const run = st.runs.find((r: any) => r.p_extra?.product_names)
    expect(run.p_pipeline).toBe("panini-ingest-enum")
    expect(run.p_extra.product_names).toMatchObject({ offered: 4, decided: 1, ambiguous: 1 })
    expect(st.runs.map((r: any) => r.p_pipeline)).not.toContain("panini-ingest")
  })

  it("a malformed tally names nothing and is the empty no-op", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { product_names: [{ set_id: "x", name: "", n: -1 }] } }))
    expect((await res.json()).accepted).toBe(false)
    expect(st.updates.filter((u: any) => u.table === "panini_products")).toEqual([])
  })
})

/**
 * PACK DROPS (2026-11-08): the runner forwards Panini's store `packs` / `packsTimeline` lists; the
 * route normalizes them (lib/panini/pack-drops.ts, unit-tested there) into panini_pack_drops.
 */
describe("panini-ingest — pack drops", () => {
  const rolling = { pack_id: 1060, pack_name: "2026 Panini NFT Prizm The Rolling Stones Packs", sport: "ENTERTAINMENT", subpack_price: 25, cards_per_subpack: 5, start_date: "2026-11-06 16:00:00", in_stock: true, is_available: true, status: 1, subpack_qty: 18586 }

  it("upserts the drops by pack id and logs them under the enum pipeline, not the watched one", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { pack_drops: { store: [rolling], timeline: [] } } }))
    expect(res.status).toBe(202)
    const up = st.registryUpserts.find((u) => u.table === "panini_pack_drops")
    expect(up?.opts).toEqual({ onConflict: "pack_id" })
    expect(up?.rows[0]).toMatchObject({ pack_id: "1060", start_at: "2026-11-06T16:00:00.000Z", price_usd: 25, seen_in: ["store"] })
    const run = st.runs.find((r: any) => r.p_extra?.pack_drops)
    expect(run.p_pipeline).toBe("panini-ingest-enum")
    expect(run.p_ok).toBe(true)
    expect(st.runs.map((r: any) => r.p_pipeline)).not.toContain("panini-ingest")
  })

  it("a rejected upsert is a FAILED run that writes zero, never a quiet success", async () => {
    st.dropsUpsert = { data: null, error: { message: "permission denied" } }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { pack_drops: { store: [rolling] } } }))
    const run = st.runs.find((r: any) => r.p_extra?.pack_drops)
    expect(run.p_ok).toBe(false)
    expect(run.p_extra.pack_drops).toMatchObject({ offered: 1, written: 0 })
  })
})

describe("panini-ingest — the after() walk", () => {
  async function accept(body: any) {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body }))
    return res
  }

  it("upserts editions + fmv + packs + serials and logs a success run", async () => {
    const res = await accept({
      cards: [{ sku: "c1", fmv: 5 }, { sku: "c1", fmv: 6 }, { sku: "c2" }], // c1 deduped; c2 no fmv
      packs: [{ pack_sku: "p1" }],
      serials: [{ sku: "sk1", ed: "c1" }, { sku: "sk1", ed: "c1" }], // deduped by sku
    })
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.accepted).toBe(true)
    expect(body.cards).toBe(3)
    expect(st.captured).toBeTypeOf("function")
    await st.captured!()
    const run = st.runs[0]
    expect(run.p_ok).toBe(true)
    expect(run.p_extra.editions).toBe(1) // e1 written
    expect(run.p_extra.serials).toBe(1)
    expect(run.p_extra.packs).toBe(1)
  })

  // R120 (2026-09-20) INVERTED this arm; it is not a new test. It asserted `p_ok === true`
  // on a rejected write, which is the claim that let the defect live: a PK rewrite blocked by
  // `panini_fmv_snapshots_edition_id_fkey` aborted the WHOLE multi-row editions statement twice
  // per walk for 66 days, the error was only console.log-ged, and the run reported success — so
  // ~4.8% of the day's edition-walk records were discarded with nothing in pipeline_runs to read
  // it off. The property pinned is the ABSENCE of the false claim, not the text of any message.
  it("records rejected editions + serials upserts as a FAILED run, each zero paired to its own error", async () => {
    st.edUpsert = { data: null, error: { message: "ed err" } }
    st.serUpsert = { data: null, error: { message: "ser err" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }], serials: [{ sku: "s1", ed: "c1" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_extra.editions).toBe(0)
    expect(st.runs[0].p_extra.serials).toBe(0)
    expect(st.runs[0].p_extra.editions_error).toBe("ed err")
    expect(st.runs[0].p_extra.serials_error).toBe("ser err")
  })

  // The control that keeps the arm above from being satisfied by "always fail". A run that wrote
  // nothing because there WAS nothing to write is healthy, and the _error field is the only thing
  // that tells the two zeros apart — which is the whole reason each count carries one.
  it("a zero with NO error is still a healthy run — the paired error field is what makes a zero readable", async () => {
    st.edUpsert = { data: [], error: null }
    st.serUpsert = { data: [], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }], serials: [{ sku: "s1", ed: "c1" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(true)
    expect(st.runs[0].p_extra.editions).toBe(0)
    expect(st.runs[0].p_extra.editions_error).toBeNull()
    expect(st.runs[0].p_extra.serials_error).toBeNull()
  })

  // R120. `fmv` reported `fmvRows.length` — rows OFFERED — under a name every reader takes for
  // rows written, and neither the delete nor the insert had its error read at all. A count that
  // cannot go DOWN when the write fails is not a measurement of the write.
  it("reports fmv rows WRITTEN, not rows offered, and fails the run when the insert is rejected", async () => {
    st.fmvInsert = { data: null, error: { message: "fmv err" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }, { sku: "c2", fmv: 7 }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_extra.fmv).toBe(0)
    expect(st.runs[0].p_extra.fmv_offered).toBe(2)
    expect(st.runs[0].p_extra.fmv_error).toBe("fmv err")
  })

  it("on a healthy fmv write the written count and the offered count agree", async () => {
    st.fmvInsert = { data: [{ id: "f1" }, { id: "f2" }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }, { sku: "c2", fmv: 7 }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(true)
    expect(st.runs[0].p_extra.fmv).toBe(2)
    expect(st.runs[0].p_extra.fmv_offered).toBe(2)
    expect(st.runs[0].p_extra.fmv_error).toBeNull()
  })

  // 2026-09-25: delete-then-insert lost two editions' same-day rows when the insert failed.
  it("inserts fmv rows BEFORE deleting the same-day rows they supersede", async () => {
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.fmvOps).toEqual(["insert", "delete", "lt:computed_at"])
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("a failed fmv insert deletes NOTHING, so the existing price survives", async () => {
    st.fmvInsert = { data: null, error: { message: "TypeError: fetch failed" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.fmvOps).toEqual(["insert"])
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_extra.fmv_error).toBe("TypeError: fetch failed")
  })

  it("a failed supersede-delete fails the run but keeps the written count", async () => {
    st.fmvDelete = { data: null, error: { message: "del boom" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.runs[0].p_extra.fmv).toBe(1)
    expect(st.runs[0].p_extra.fmv_error).toBe("delete: del boom")
    expect(st.runs[0].p_ok).toBe(false)
  })

  // 2026-09-30: the same psku twice in one batch wrote two identical rows with the same computed_at,
  // which the supersede-delete (computed_at < nowIso) can never remove.
  it("writes ONE fmv row per edition when a card arrives twice in a batch (last copy wins)", async () => {
    await accept({ cards: [{ sku: "c1", fmv: 5 }, { sku: "c2", fmv: 7 }, { sku: "c1", fmv: 6 }] }); await st.captured!()
    const rows = st.fmvInserted.flat()
    expect(rows.map((r) => r.edition_id).sort()).toEqual(["c1", "c2"])
    expect(rows.find((r) => r.edition_id === "c1").fmv_usd).toBe(6)
    expect(st.runs[0].p_extra.fmv_offered).toBe(2)
  })

  // FMV engine panini-1.1.0 (2026-09-24); the default engine is panini-1.2.0 since 2026-09-30, which
  // keeps the 30-day recent-sales read unchanged (re-pinned: the engine label is the only difference).
  it("prices from the recent-sales read and reports the engine", async () => {
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    // Re-pinned 2026-10-24: the default engine is panini-1.4.0 — 1.3.1's rules fed by the SALES-FEED read
    // (panini_recent_sales_fmv_v2); the serials read is not called at all.
    expect(st.recentV2Calls[0]).toEqual({ p_edition_ids: ["c1"] })
    expect(st.recentCalls).toHaveLength(0)
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.5.0")
    expect(st.runs[0].p_extra.fmv_recent_source).toBe("panini_recent_sales_fmv_v2")
    expect(st.runs[0].p_extra.fmv_recent_hits).toBe(1)
    expect(st.runs[0].p_ok).toBe(true)
  })

  // 2026-12-29: default engine 1.5.0 (same reads, one price rule added). PANINI_FMV_ENGINE=1.4.2 is its kill switch.
  it("PANINI_FMV_ENGINE=1.4.2 is the 1.5.0 kill switch — same reads, 1.4.2 rows", async () => {
    const prev = process.env.PANINI_FMV_ENGINE
    process.env.PANINI_FMV_ENGINE = "1.4.2"
    try {
      st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
      await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
      expect(st.recentV2Calls[0]).toEqual({ p_edition_ids: ["c1"] })
      expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.4.2")
      expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.4.2")
      expect(st.runs[0].p_ok).toBe(true)
    } finally {
      if (prev === undefined) delete process.env.PANINI_FMV_ENGINE
      else process.env.PANINI_FMV_ENGINE = prev
    }
  })

  // 2026-11-09: default engine 1.4.2 (re-pinned above from 1.4.0 — same reads, one label rule added).
  // PANINI_FMV_ENGINE=1.4.0 is its kill switch: same v2 read, 1.4.0 rows.
  it("PANINI_FMV_ENGINE=1.4.0 is the 1.4.2 kill switch — same sales-feed read, 1.4.0 rows", async () => {
    const prev = process.env.PANINI_FMV_ENGINE
    process.env.PANINI_FMV_ENGINE = "1.4.0"
    try {
      st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
      await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
      expect(st.recentV2Calls[0]).toEqual({ p_edition_ids: ["c1"] })
      expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.4.0")
      expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.4.0")
      expect(st.runs[0].p_ok).toBe(true)
    } finally {
      if (prev === undefined) delete process.env.PANINI_FMV_ENGINE
      else process.env.PANINI_FMV_ENGINE = prev
    }
  })

  it("a failed recent-sales read falls back to 1.0.0 AND fails the run (no silent downgrade)", async () => {
    st.recent = { data: null, error: { message: "recent boom" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.0.0")
    expect(st.runs[0].p_extra.fmv_recent_error).toBe("recent boom")
    expect(st.runs[0].p_ok).toBe(false)
  })

  // FMV engine panini-1.2.0 (2026-09-30): the LOW tier prices from the last <=3 sales at ANY age.
  it("reads last sales ONLY for editions the 30-day read did not price, and prices LOW from them", async () => {
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
    st.last = { data: [{ edition_id: "c2", fmv_usd: 1.5, n_sales: 2 }], error: null }
    st.fmvInsert = { data: [{ id: "f1" }, { id: "f2" }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }, { sku: "c2", fmv: 9 }] }); await st.captured!()
    expect(st.lastCalls).toEqual([{ p_edition_ids: ["c2"] }])
    const rows = st.fmvInserted.flat()
    expect(rows.find((r) => r.edition_id === "c2")).toMatchObject({ fmv_usd: 1.5, algo_version: "panini-1.5.0" })
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.5.0")
    expect(st.runs[0].p_extra.fmv_last_hits).toBe(1)
    expect(st.runs[0].p_extra.fmv_last_error).toBeNull()
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("a failed last-sales read falls back to 1.1.0 rows AND fails the run (no silent downgrade)", async () => {
    st.last = { data: null, error: { message: "last boom" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.1.0")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.1.0")
    expect(st.runs[0].p_extra.fmv_last_error).toBe("last boom")
    expect(st.runs[0].p_ok).toBe(false)
  })

  // FMV engine panini-1.3.0 (2026-10-15): the LABEL is re-graded from the spread of the last <=3 sales.
  it("reads the sales spread for EVERY edition and hands each its own row", async () => {
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
    st.spread = { data: [{ edition_id: "c1", n_sales: 3, min_usd: 2, max_usd: 3 }, { edition_id: "c2", n_sales: 2, min_usd: 1, max_usd: 9 }], error: null }
    st.fmvInsert = { data: [{ id: "f1" }, { id: "f2" }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }, { sku: "c2", fmv: 9 }] }); await st.captured!()
    expect(st.spreadCalls).toEqual([{ p_edition_ids: ["c1", "c2"] }])
    const rows = st.fmvInserted.flat()
    // Re-pinned 2026-10-19 (default engine 1.3.1, which carries 1.3.0's spread row through unchanged).
    expect(rows.find((r) => r.edition_id === "c1")).toMatchObject({ algo_version: "panini-1.5.0", spread_n: 3 })
    expect(rows.find((r) => r.edition_id === "c2")).toMatchObject({ algo_version: "panini-1.5.0", spread_n: 2 })
    expect(st.runs[0].p_extra.fmv_spread_hits).toBe(2)
    expect(st.runs[0].p_extra.fmv_spread_error).toBeNull()
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("a failed spread read falls back to 1.2.0 rows AND fails the run (no silent downgrade)", async () => {
    st.spread = { data: null, error: { message: "spread boom" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.2.0")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.2.0")
    expect(st.runs[0].p_extra.fmv_spread_error).toBe("spread boom")
    expect(st.runs[0].p_ok).toBe(false)
  })

  // FMV engine panini-1.3.1 (2026-10-19): a thin 30-day window priced >= 5x the prior median prices at it.
  it("reads the prior-sales median ONLY for editions whose 30-day window holds 1–2 sales, and hands each its row", async () => {
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 770, n_recent: 1 }, { edition_id: "c2", fmv_usd: 5, n_recent: 3 }, { edition_id: "c3", fmv_usd: 9, n_recent: 2 }], error: null }
    st.prior = { data: [{ edition_id: "c1", prior_median_usd: 1, n_prior: 3 }], error: null }
    st.fmvInsert = { data: [{ id: "f1" }, { id: "f2" }, { id: "f3" }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }, { sku: "c2", fmv: 5 }, { sku: "c3", fmv: 5 }] }); await st.captured!()
    expect(st.priorCalls).toEqual([{ p_edition_ids: ["c1", "c3"] }])
    const rows = st.fmvInserted.flat()
    expect(rows.find((r) => r.edition_id === "c1")).toMatchObject({ algo_version: "panini-1.5.0", prior_med: 1 })
    expect(rows.find((r) => r.edition_id === "c2")).toMatchObject({ algo_version: "panini-1.5.0", prior_med: null })
    expect(st.runs[0].p_extra).toMatchObject({ fmv_engine: "panini-1.5.0", fmv_prior_hits: 1, fmv_prior_error: null })
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("no thin-window edition means no prior read at all", async () => {
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.priorCalls).toHaveLength(0)
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.5.0")
  })

  it("a failed prior read falls back to 1.3.0 rows AND fails the run (no silent downgrade)", async () => {
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 770, n_recent: 1 }], error: null }
    st.prior = { data: null, error: { message: "prior boom" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.3.0")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.3.0")
    expect(st.runs[0].p_extra.fmv_prior_error).toBe("prior boom")
    expect(st.runs[0].p_ok).toBe(false)
  })

  // FMV engine panini-1.4.0 (2026-10-24): the 30-day read comes from panini_sales (…_v2). The rows are
  // 1.3.1's; only the input and the stamp change, so the kill switch is the old read + the old stamp.
  it("PANINI_FMV_ENGINE=1.3.1 is the 1.4.0 kill switch: the SERIALS read runs, the sales-feed read does not, 1.3.1 rows, healthy run", async () => {
    process.env.PANINI_FMV_ENGINE = "1.3.1"
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 3, n_recent: 3 }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.recentCalls).toEqual([{ p_edition_ids: ["c1"] }])
    expect(st.recentV2Calls).toHaveLength(0)
    expect(st.spreadCalls).toHaveLength(1)
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.3.1")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.3.1")
    expect(st.runs[0].p_extra.fmv_recent_source).toBe("panini_recent_sales_fmv")
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("a failed sales-feed (v2) read falls back to 1.0.0 rows AND fails the run — never silently to the serials read", async () => {
    st.recent = { data: null, error: { message: "v2 boom" } }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.recentV2Calls).toHaveLength(1)
    expect(st.recentCalls).toHaveLength(0)
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.0.0")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.0.0")
    expect(st.runs[0].p_extra.fmv_recent_error).toBe("v2 boom")
    expect(st.runs[0].p_ok).toBe(false)
  })

  it("PANINI_FMV_ENGINE=1.3 is the 1.3.1 kill switch: no prior read, 1.3.0 rows, healthy run", async () => {
    process.env.PANINI_FMV_ENGINE = "1.3"
    st.recent = { data: [{ edition_id: "c1", fmv_usd: 770, n_recent: 1 }], error: null }
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.priorCalls).toHaveLength(0)
    expect(st.spreadCalls).toHaveLength(1)
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.3.0")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.3.0")
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("PANINI_FMV_ENGINE=1.2 is the 1.3 kill switch: no spread read, 1.2.0 rows, healthy run", async () => {
    process.env.PANINI_FMV_ENGINE = "1.2"
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.spreadCalls).toHaveLength(0)
    expect(st.lastCalls).toHaveLength(1)
    expect(st.fmvInserted.flat()[0].algo_version).toBe("panini-1.2.0")
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.2.0")
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("PANINI_FMV_ENGINE=1.1 is the 1.2 kill switch: recent read only, no last-sales read, 1.1.0 rows", async () => {
    process.env.PANINI_FMV_ENGINE = "1.1"
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.recentCalls).toHaveLength(1)
    expect(st.lastCalls).toHaveLength(0)
    expect(st.spreadCalls).toHaveLength(0)
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.1.0")
    expect(st.runs[0].p_ok).toBe(true)
  })

  it("PANINI_FMV_ENGINE=1.0 is the kill switch: no recent read, 1.0.0 rows", async () => {
    process.env.PANINI_FMV_ENGINE = "1.0"
    await accept({ cards: [{ sku: "c1", fmv: 5 }] }); await st.captured!()
    expect(st.recentCalls).toHaveLength(0)
    expect(st.runs[0].p_extra.fmv_engine).toBe("panini-1.0.0")
  })

  // R120 second pass. The pack-state upsert was the LAST write in this function with no error
  // binding at all — `await …upsert(...)` with nothing destructured — so no test could reach it
  // and `packs` published rows OFFERED beside three counts that had just been made honest. A
  // fleet sweep found the same shape in 20+ other writers; this arm closes it here.
  it("records a rejected pack-state upsert as a FAILED run and reports packs WRITTEN, not offered", async () => {
    st.packUpsert = { data: null, error: { message: "pack err" } }
    await accept({ packs: [{ pack_sku: "p1" }, { pack_sku: "p2" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_extra.packs).toBe(0)
    expect(st.runs[0].p_extra.packs_offered).toBe(2)
    expect(st.runs[0].p_extra.packs_error).toBe("pack err")
  })

  it("on a healthy pack-state write the written and offered counts agree", async () => {
    st.packUpsert = { data: [{ id: "p1" }, { id: "p2" }], error: null }
    await accept({ packs: [{ pack_sku: "p1" }, { pack_sku: "p2" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(true)
    expect(st.runs[0].p_extra.packs).toBe(2)
    expect(st.runs[0].p_extra.packs_offered).toBe(2)
    expect(st.runs[0].p_extra.packs_error).toBeNull()
  })

  // nftSalesData realized-sale writes (2026-08-08). These are UPDATEs onto serial rows we have
  // already walked — never upserts, because a sale record carries no edition_external_id /
  // collection_id and an insert would violate those NOT NULLs.
  // 2027-01-01: one panini_apply_last_sales call per batch, was one UPDATE request per card. What the
  // function does to each row is pinned in supabase/tests/panini_apply_last_sales.sql; here: what the
  // route hands it and how it reports the answer.
  it("hands the whole batch to ONE call and reports written / unchanged / stale / missed apart", async () => {
    st.saleApply = { data: { offered: 4, written: 1, unchanged: 1, stale: 1, missed: 1, bad_stamp: 0 }, error: null }
    await accept({ sales: [
      { sku: "known", amt: 22500, at: "2026-08-02T10:08:02Z" }, { sku: "same", amt: 7, at: "2026-08-02T10:08:02Z" },
      { sku: "older", amt: 6, at: "2026-08-02T10:08:02Z" }, { sku: "unwalked", amt: 5, at: "2026-08-02T10:08:02Z" },
    ] })
    await st.captured!()
    const run = st.runs[0]
    expect(run.p_ok).toBe(true)
    expect(st.saleApplyCalls).toHaveLength(1)
    expect(st.saleApplyCalls[0].p_sales.map((s) => s.sku)).toEqual(["known", "same", "older", "unwalked"])
    expect(st.saleApplyCalls[0].p_sales[0]).toEqual({ sku: "known", amount_usd: 22500, sold_at: "2026-08-02T10:08:02Z", guard: true })
    // a miss = a serial we have not walked yet: never an older sale, never one already held
    expect(run.p_extra).toMatchObject({ sales_seen: 4, sales_applied: 1, sales_unchanged: 1, sales_stale: 1, sales_missed: 1, sales_errors: 0 })
    expect(st.updates).toEqual([]) // no per-card UPDATE request
  })

  it("asks for the never-backwards guard only when the stamp is strict ISO-UTC", async () => {
    await accept({ sales: [{ sku: "a", amt: 10, at: "2026-08-02T10:08:02Z" }, { sku: "b", amt: 10, at: null }] })
    await st.captured!()
    expect(st.saleApplyCalls[0].p_sales).toEqual([
      { sku: "a", amount_usd: 10, sold_at: "2026-08-02T10:08:02Z", guard: true },
      { sku: "b", amount_usd: 10, sold_at: null, guard: false },
    ])
  })

  it("splits a large batch, and one failed call costs only its own cards", async () => {
    st.saleApplyQueue = [{ data: null, error: { message: "sale err" } }, { data: { written: 50, unchanged: 0, stale: 0, missed: 0, bad_stamp: 0 }, error: null }]
    await accept({ sales: Array.from({ length: 250 }, (_, i) => ({ sku: `s${i}`, amt: 1, at: "2026-08-02T10:08:02Z" })) })
    await st.captured!()
    expect(st.saleApplyCalls.map((c) => c.p_sales.length)).toEqual([200, 50])
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_extra).toMatchObject({ sales_applied: 50, sales_errors: 200, sales_error: "sale err" })
  })

  // R120 (2026-09-20) INVERTED this arm too. It asserted `sales_missed === 1` on an ERRORED
  // update — contradicting the sibling test's own comment three tests up ("a miss = a serial we
  // have not walked yet, not an error"). A failed write was being counted as a clean absence.
  it("a sale update ERROR is recorded as an error, never as a not-yet-walked miss", async () => {
    for (const bad of [{ data: null, error: { message: "sale err" } }, { data: {}, error: null }, { data: { written: 0, unchanged: 0, stale: 0, missed: 0, bad_stamp: 1 }, error: null }]) {
      st.runs = []
      st.saleApply = bad
      await accept({ sales: [{ sku: "a", amt: 10, at: "2026-08-02T10:08:02Z" }] })
      await st.captured!()
      expect(st.runs[0].p_ok).toBe(false)
      expect(st.runs[0].p_extra).toMatchObject({ sales_applied: 0, sales_missed: 0, sales_errors: 1 })
      expect(st.runs[0].p_extra.sales_error).toBeTruthy()
    }
  })

  it("stores EVERY sale record in panini_sales (raw records, as received) and reports what the RPC wrote", async () => {
    st.salesHist = { data: { valid: 2, stored_new: 1, refreshed: 1, recent_reads: 1, gaps_now: 0 }, error: null }
    const recs = [{ sku: "a", amt: 10, at: "2026-08-02T10:08:02Z", __list: "recent" }, { sku: "a", amt: 12, at: "2026-08-01T10:08:02Z", __list: "top" }]
    await accept({ sales: recs })
    await st.captured!()
    // The raw records go to the RPC — not the newest-per-card reduction.
    expect(st.salesHistCalls).toEqual([{ p_records: recs }])
    expect(st.runs[0].p_ok).toBe(true)
    expect(st.runs[0].p_extra).toMatchObject({ sales_history_new: 1, sales_history_refreshed: 1, sales_history_recent_reads: 1, sales_history_error: null })
  })

  it("reports the keys panini_sales_ingest says it DROPPED, not the TypeScript shape guess (11-27 catalog fallback)", async () => {
    // "odd" fails the mocked shape list, but the RPC (catalog fallback) stored it and dropped only "zzz".
    st.salesHist = { data: { valid: 1, stored_new: 1, refreshed: 0, recent_reads: 0, gaps_now: 0, unrecognised: 1, unrecognised_sample: ["zzz"] }, error: null }
    await accept({ sales: [{ sku: "odd", amt: 10, at: "2026-08-02T10:08:02Z" }, { sku: "zzz", amt: 3, at: "2026-08-02T10:08:02Z" }] })
    await st.captured!()
    expect(st.runs[0].p_extra).toMatchObject({
      sales_history_unrecognised_keys: 1,
      sales_history_unrecognised_sample: ["zzz"],
      sales_history_unrecognised_source: "rpc",
    })
  })

  it("falls back to the shape estimate when the RPC does not report what it dropped", async () => {
    st.salesHist = { data: { valid: 0, stored_new: 0, refreshed: 0, recent_reads: 0, gaps_now: 0 }, error: null }
    await accept({ sales: [{ sku: "odd", amt: 10, at: "2026-08-02T10:08:02Z" }] })
    await st.captured!()
    expect(st.runs[0].p_extra).toMatchObject({ sales_history_unrecognised_keys: 1, sales_history_unrecognised_source: "shapes" })
  })

  it("a failed sales-history write fails the run and says so", async () => {
    st.salesHist = { data: null, error: { message: "hist boom" } }
    await accept({ sales: [{ sku: "a", amt: 10, at: "2026-08-02T10:08:02Z" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_error).toContain("sales_history: hist boom")
    expect(st.runs[0].p_extra.sales_history_new).toBe(0)
  })

  it("an RPC answer without a write count is a failure, not zero sales", async () => {
    st.salesHist = { data: {}, error: null }
    await accept({ sales: [{ sku: "a", amt: 10, at: "2026-08-02T10:08:02Z" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_extra.sales_history_error).toMatch(/no write count/)
  })

  it("counts a sales-only body as work (not an empty no-op) and echoes it in the 202", async () => {
    const res = await accept({ sales: [{ sku: "a", amt: 10, at: "2026-08-02T10:08:02Z" }] })
    const body = await res.json()
    expect(body.accepted).toBe(true)
    expect(body.sales).toBe(1)
    await st.captured!()
    expect(st.runs[0].p_rows_found).toBe(1)
  })

  it("logs an ok:false run when the walk throws", async () => {
    st.throwInWalk = true
    await accept({ cards: [{ sku: "c1" }] })
    await st.captured!()
    expect(st.runs[0].p_ok).toBe(false)
    expect(st.runs[0].p_error).toContain("normalize boom")
  })
})

// Multi-product gate (2026-09-28). Only products with walk_cards=true may reach panini_editions /
// _card_serials / _fmv_snapshots, because every Panini board and the WC pack-EV model still read
// those tables as "the WC catalogue". A card from any other product written there would be averaged
// into World Cup EV — so the gate is what keeps a widened runner from publishing a substitution.
describe("panini-ingest — product gate", () => {
  const run = async (body: unknown) => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body }))
    expect(res.status).toBe(202)
    if (st.captured) await st.captured()
    return st.runs[st.runs.length - 1]
  }

  it("holds back cards/serials/sales of a product that is not admitted, and counts them by setId", async () => {
    const r = await run({
      cards: [{ sku: "packcard-2332_1_1_1", psku: "packcard-2332_1_1_1" }, { sku: "packcard-4100_1_1_1", psku: "packcard-4100_1_1_1" }],
      serials: [{ sku: "packcard-4100_1_1_1__1_10", ed: "packcard-4100_1_1_1" }],
    })
    expect(r.p_extra.skipped_by_set).toEqual({ "4100": 2 })
    expect(r.p_extra.admitted_set_ids).toEqual([2332])
    expect(r.p_ok).toBe(true)
  })

  it("admits a product once the registry says walk_cards=true", async () => {
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 4100, name: "WNBA", walk_cards: true }], error: null }
    const r = await run({ cards: [{ sku: "packcard-4100_1_1_1", psku: "packcard-4100_1_1_1" }] })
    expect(r.p_extra.skipped_by_set).toEqual({})
  })

  it("a registry read failure admits ONLY the historical WC product and fails the run loudly", async () => {
    st.products = { data: null, error: { message: "registry down" } }
    const r = await run({ cards: [{ sku: "packcard-2332_1_1_1", psku: "packcard-2332_1_1_1" }, { sku: "packcard-4100_1_1_1", psku: "packcard-4100_1_1_1" }] })
    expect(r.p_extra.admitted_set_ids).toEqual([2332])
    expect(r.p_extra.skipped_by_set).toEqual({ "4100": 1 })
    expect(r.p_ok).toBe(false)
    expect(r.p_error).toMatch(/registry down/)
  })

  it("resolves a pack's product by its published name; unknown products stay null (NOT MODELED)", async () => {
    await run({ packs: [
      { pack_sku: "1039", collection_name: "2026 Panini NFT Prizm World Cup Soccer" },
      { pack_sku: "WNBA-FOTL", collection_name: "2026 Panini NFT Prizm WNBA" },
    ] })
    expect(st.packRowsArgs.map((a) => a[1])).toEqual([2332, null])
  })

  it("⚠ a registry read failure does NOT write product_set_id at all — a null would un-model WC packs", async () => {
    st.products = { data: null, error: { message: "registry down" } }
    await run({ packs: [{ pack_sku: "1039", collection_name: "2026 Panini NFT Prizm World Cup Soccer" }] })
    const up = st.registryUpserts.find((u) => u.table === "panini_pack_state")
    expect(up).toBeTruthy()
    expect("product_set_id" in up!.rows[0]).toBe(false)
  })
})

describe("panini-ingest — discovery registry", () => {
  it("records sightings without ever admitting a product, and logs under the enum pipeline", async () => {
    const res = await POST(makeReq({ url, auth: "Bearer ingest", body: { products: [{ set_id: 4100, sport: "Basketball", grid_items: 30 }, { set_id: 4100, sport: "Soccer", grid_items: 2 }, { set_id: "x" }] } }))
    expect(res.status).toBe(202)
    const up = st.registryUpserts.find((u) => u.table === "panini_products")!
    expect(up.rows).toHaveLength(1)
    expect(up.rows[0]).toMatchObject({ set_id: 4100, last_grid_items: 30, last_grid_sport: "Basketball" })
    expect("walk_cards" in up.rows[0]).toBe(false)
    expect(st.runs.at(-1).p_pipeline).toBe("panini-ingest-enum")
    expect(st.runs.every((r) => r.p_pipeline !== "panini-ingest")).toBe(true)
  })

  it("keeps only Panini-hosted pack links, inserts discoveries without overwriting, stamps captures", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { pack_pages: [
      { url: "https://nft.paniniamerica.net/pack-2026_X.html", discovered: true },
      { url: "https://evil.example/pack-1.html", discovered: true },
      { url: "https://nft.paniniamerica.net/marketplace-details/subpack-1-1038.html", walked: true, captured: true, pack_id: "1038" },
    ] } }))
    const up = st.registryUpserts.find((u) => u.table === "panini_pack_pages")!
    expect(up.rows).toEqual([{ url: "https://nft.paniniamerica.net/pack-2026_X.html", source: "discovered" }])
    expect(up.opts.ignoreDuplicates).toBe(true)
    const upd = st.updates.find((u) => u.table === "panini_pack_pages")!
    expect(upd.patch).toMatchObject({ last_pack_id: "1038" })
    expect(upd.patch.last_captured_at).toBeTruthy()
  })
})

describe("panini-ingest — one pack product, one row", () => {
  it("dedupes two captures of the same pack id within a batch (an upsert may not touch a row twice)", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ pack_sku: "A", collection_name: "x" }, { pack_sku: "A", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    const up = st.registryUpserts.find((u) => u.table === "panini_pack_state")!
    expect(up.rows).toHaveLength(1)
  })
  it("MERGES the two captures per field — a drop page's price and the marketplace floor both survive (NWSL #1065)", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ pack_sku: "A", collection_name: "x", price: 10 }, { pack_sku: "A", collection_name: "x", floor: 20 }] } }))
    if (st.captured) await st.captured()
    const up = st.registryUpserts.find((u) => u.table === "panini_pack_state")!
    expect(up.rows).toHaveLength(1)
    expect(up.rows[0]).toMatchObject({ id: "A", price_usd: 10, floor_usd: 20 })
  })
  it("a sku-keyed capture folds onto the existing row holding that pack_sku", async () => {
    st.packUpsert = { data: [{ id: "OLD", pack_sku: "S" }] as any, error: null }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ pack_sku: "S", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    expect(st.registryUpserts.find((u) => u.table === "panini_pack_state")!.rows.map((r: any) => r.id)).toEqual(["OLD"])
  })
  it("a capture keyed by Panini's NUMERIC pack id is never re-keyed onto a stale sku-keyed row (NWSL #1065)", async () => {
    st.packUpsert = { data: [{ id: "850176BC-NWSL-PZM-BLK-1", pack_sku: "850176BC-NWSL-PZM-BLK-1" }] as any, error: null }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "850176BC-NWSL-PZM-BLK-1", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    expect(st.registryUpserts.find((u) => u.table === "panini_pack_state")!.rows.map((r: any) => r.id)).toEqual(["1065"])
  })
  const nwslSku = { id: "850176BC-NWSL-PZM-BLK-1", pack_sku: "850176BC-NWSL-PZM-BLK-1", pack_id: "1065" }
  it("retires the stale sku-keyed row once the numeric-id row is WRITTEN, and counts rows deleted", async () => {
    st.packStateRead = { data: [nwslSku, { id: "1038", pack_sku: "X", pack_id: "1038" }], error: null }
    st.packUpsert = { data: [{ id: "1065" }], error: null }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "850176BC-NWSL-PZM-BLK-1", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    expect(st.packDeletes).toEqual([["850176BC-NWSL-PZM-BLK-1"]])
    expect(st.runs.at(-1).p_extra).toMatchObject({ packs_retired: 1, packs_retire_error: null })
  })
  it("never retires anything when the pack upsert FAILED — the old row is then the only copy", async () => {
    st.packStateRead = { data: [nwslSku], error: null }
    st.packUpsert = { data: null, error: { message: "pack err" } }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "850176BC-NWSL-PZM-BLK-1", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    expect(st.packDeletes).toEqual([])
    expect(st.runs.at(-1).p_extra.packs_retired).toBe(0)
  })
  it("does not retire a sku row whose numeric pack was NOT written this batch", async () => {
    st.packStateRead = { data: [nwslSku], error: null }
    st.packUpsert = { data: [{ id: "1038" }], error: null }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1038", pack_sku: "Y", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    expect(st.packDeletes).toEqual([])
  })
  it("carries a stored PRIMARY price forward when this capture has none (1055/1056/1065 lost theirs)", async () => {
    st.packStateRead = { data: [{ id: "1065", pack_sku: null, pack_id: "1065", price_usd: "10" }], error: null }
    st.packUpsert = { data: [{ id: "1065" }], error: null }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "S", collection_name: "x", floor: 28 }] } }))
    if (st.captured) await st.captured()
    expect(st.registryUpserts.find((u) => u.table === "panini_pack_state")!.rows[0]).toMatchObject({ id: "1065", price_usd: 10, floor_usd: 28 })
  })
  it("a fresh drop-page price wins over the stored one", async () => {
    st.packStateRead = { data: [{ id: "1065", pack_sku: null, pack_id: "1065", price_usd: "10" }], error: null }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "S", collection_name: "x", price: 12 }] } }))
    if (st.captured) await st.captured()
    expect(st.registryUpserts.find((u) => u.table === "panini_pack_state")!.rows[0].price_usd).toBe(12)
  })
  it("when the id-map read FAILS no row carries price_usd, so the stored column is left untouched", async () => {
    st.packStateRead = { data: null, error: { message: "map err" } }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "S", collection_name: "x", price: 12 }, { rowId: "1038", pack_sku: "T", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    const rows = st.registryUpserts.find((u) => u.table === "panini_pack_state")!.rows
    expect(rows).toHaveLength(2)
    expect(rows.every((r: any) => !("price_usd" in r))).toBe(true)
  })
  it("a failed retire FAILS the run and reports its error; the count stays 0", async () => {
    st.packStateRead = { data: [nwslSku], error: null }
    st.packUpsert = { data: [{ id: "1065" }], error: null }
    st.packDeleteResult = { data: null, error: { message: "del err" } }
    await POST(makeReq({ url, auth: "Bearer ingest", body: { packs: [{ rowId: "1065", pack_sku: "850176BC-NWSL-PZM-BLK-1", collection_name: "x" }] } }))
    if (st.captured) await st.captured()
    expect(st.runs.at(-1).p_extra).toMatchObject({ packs_retired: 0, packs_retire_error: "del err" })
    expect(st.runs.at(-1).p_ok).toBe(false)
  })
})

describe("panini-ingest — sales history respects the product gate", () => {
  it("never sends a non-admitted product's sale records to panini_sales_ingest", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { sales: [
      { sku: "packcard-2332_1_1_1__1_10", url_key: "packcard-2332_1_1_1__1_10", amt: 5 },
      { sku: "packcard-4100_1_1_1__1_10", url_key: "packcard-4100_1_1_1__1_10", amt: 7 },
    ] } }))
    if (st.captured) await st.captured()
    const sent = st.salesHistCalls.flatMap((a: any) => a.p_records)
    expect(sent.map((r: any) => r.url_key)).toEqual(["packcard-2332_1_1_1__1_10"])
  })
})

describe("panini-ingest — discovery evidence (2026-09-28)", () => {
  it("stores a product's identifying sample, and never writes one it was not sent", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { products: [
      { set_id: 4100, sport: "Basketball", grid_items: 3, sample: { psku: "packcard-4100_1_1_1", athlete: "A'ja Wilson", team: "Las Vegas Aces", cardset: "Base Prizms Silver" } },
      { set_id: 4200, sport: "Football", grid_items: 1 },
    ] } }))
    const ups = st.registryUpserts.filter((u) => u.table === "panini_products")
    const byId = Object.fromEntries(ups.flatMap((u) => u.rows).map((r: any) => [r.set_id, r]))
    expect(byId[4100].sample).toMatchObject({ team: "Las Vegas Aces" })
    expect("sample" in byId[4200]).toBe(false)
  })

  // 2026-10-29: a bulk upsert writes NULL for a key one row lacks and another row has
  // (supabase-js defaultToNull), so "never writes one it was not sent" held per row object but
  // not in the database. Every upsert batch is now one row shape.
  it("upserts each row shape on its own, so an absent key is never sent as NULL", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { products: [
      { set_id: 4100, sport: "Basketball", grid_items: 3, sample: { psku: "packcard-4100_1_1_1", athlete: "A'ja Wilson" } },
      { set_id: 4200, sport: "Football", grid_items: 1 },
      { set_id: 4300, sport: "?", grid_items: 2 },
    ] } }))
    const ups = st.registryUpserts.filter((u) => u.table === "panini_products")
    expect(ups.flatMap((u) => u.rows)).toHaveLength(3)
    for (const u of ups) {
      const shapes = new Set(u.rows.map((r: any) => Object.keys(r).sort().join(",")))
      expect(shapes.size).toBe(1)
    }
  })

  // 2026-10-29: the runner tags a set sighted outside any sport grid as "?". Stored as a sport, it
  // filed ten NFL products under "?" on Panini Premiums and dropped them from team keys.
  it("⛔ never stores \"?\" (or a blank) as a product's sport; the stored sport stays as it was", async () => {
    await POST(makeReq({ url, auth: "Bearer ingest", body: { products: [
      { set_id: 4300, sport: "?", grid_items: 2 },
      { set_id: 4400, sport: "  ", grid_items: 2 },
      { set_id: 4500, sport: "Football", grid_items: 2 },
    ] } }))
    const rows = st.registryUpserts.filter((u) => u.table === "panini_products").flatMap((u) => u.rows)
    const byId = Object.fromEntries(rows.map((r: any) => [r.set_id, r]))
    expect("last_grid_sport" in byId[4300]).toBe(false)
    expect("last_grid_sport" in byId[4400]).toBe(false)
    expect(byId[4500].last_grid_sport).toBe("Football")
  })

  it("stamps a pack page's fired ops and pack-like evidence; an oversize blob is marked dropped, not truncated", async () => {
    const big = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`op${i}`, i]))
    await POST(makeReq({ url, auth: "Bearer ingest", body: { pack_pages: [
      { url: "https://nft.paniniamerica.net/pack-a.html", walked: true, captured: false, ops: { getDropDetails: 2 }, pack_like: { op: "getDropDetails", keys: ["pack_sku"] } },
      { url: "https://nft.paniniamerica.net/pack-b.html", walked: true, captured: false, ops: big },
      { url: "https://nft.paniniamerica.net/pack-c.html", walked: true, captured: false },
    ] } }))
    const ups = st.updates.filter((u) => u.table === "panini_pack_pages")
    expect(ups[0].patch).toMatchObject({ last_ops: { getDropDetails: 2 }, last_pack_like: { op: "getDropDetails" } })
    expect(ups[1].patch.last_ops).toMatchObject({ dropped: "over size bound" })
    expect("last_ops" in ups[2].patch).toBe(false)
    expect("last_pack_like" in ups[2].patch).toBe(false)
  })
})
