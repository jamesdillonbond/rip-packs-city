import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { makeInstrumentedSupabaseFixture, type RecordedRpcCall } from "./helpers/route-harness"
import { FMV_ALGO_VERSION } from "@/lib/fmv-recalc-math"

// Deep-loop test for /api/fmv-recalc — drives the DEFERRED sweep body (the part
// that silently stalled on 2026-05-25) by capturing the after() callback and
// invoking it against sequence-aware Supabase fixtures. The existing tests stop
// at the immediate ack; these assert what the sweep actually computes and — the
// incident class — that EVERY exit path writes a pipeline_runs row, so a failure
// can never again be invisible to cron-silence alerting.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
  chained: [] as Array<{ path: string; chain: boolean }>,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})

// Delegating proxy so each test installs its own fixture into state.sb.
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy(
    {},
    { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] },
  ),
}))

vi.mock("@/lib/pipeline-chain", () => ({
  fireNextPipelineStep: async (path: string, chain: boolean) =>
    void state.chained.push({ path, chain }),
}))

const { POST } = await import("@/app/api/fmv-recalc/route")

const TOPSHOT = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const ALLDAY = "dee28451-5d62-409e-a1ad-a83f763ac070"

function req(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest("https://t/api/fmv-recalc", {
    method: "POST",
    headers: new Headers({
      "content-type": "application/json",
      authorization: "Bearer ingest-secret",
    }),
    body: JSON.stringify(body),
  })
}

/** Run the captured after() callbacks (the deferred sweep). */
async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  for (const cb of cbs) await cb()
}

type RpcCall = RecordedRpcCall

/** Install an instrumented fixture as the active supabaseAdmin and return a
 *  flat per-table view of inserted rows (this route only ever inserts). */
function instrument(
  fixtures: Parameters<typeof makeInstrumentedSupabaseFixture>[0],
  opts: { failInsertTables?: string[] } = {},
) {
  const { fixture, rpcCalls, writes } = makeInstrumentedSupabaseFixture(fixtures, {
    failWrites: opts.failInsertTables,
  })
  state.sb = fixture
  const inserted = new Proxy({} as Record<string, Record<string, unknown>[]>, {
    get: (_t, table) =>
      (writes[String(table)] ?? []).filter((w) => w.method === "insert").flatMap((w) => w.rows),
  })
  return { rpcCalls, inserted }
}

// Sales spread across distinct days so the 10-minute wash-trade clusterer never
// fires; serials in the typical band (threshold for circ 1000 is 100).
function daysAgo(n: number): string {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()
}
function sale(price: number, serial: number, ageDays: number) {
  return {
    edition_id: "ed-1",
    collection_id: TOPSHOT,
    price_usd: price,
    sold_at: daysAgo(ageDays),
    serial_number: serial,
  }
}

const adSale = (price: number, serial: number, ageDays: number) => ({ ...sale(price, serial, ageDays), collection_id: ALLDAY })

const EDITION_META = {
  data: [
    { id: "ed-1", tier: "COMMON", circulation_count: 1000, external_id: "1:100", jersey_number: null },
  ],
  error: null,
}

// The empty tail every run walks: Step 5b/5c/5e/5d query_sql probes + the
// haircut / thin-sales-guard / clamp RPCs.
//
// 2026-09-04: Step 5 no longer sends query_sql at all. Its census and its
// candidate list used to be two separate ad-hoc scans over the SAME
// editions × fmv_snapshots anti-join (208,005 buffers a tick); they are now one
// `fmv_recalc_uncovered_editions` call returning a jsonb object, NOT a row set —
// so the quiet default is a payload with an empty `candidates`, and
// `missing_total: 0` is a MEASURED zero (null would mean the read failed).
const QUIET_TAIL = {
  "rpc:query_sql": { data: [], error: null },
  "rpc:fmv_recalc_uncovered_editions": { data: { missing_total: 0, candidates: [] }, error: null },
  "rpc:fmv_recalc_historical_candidates": { data: [], error: null },
  "rpc:fmv_apply_thin_sale_haircut": { data: [{ rows_examined: 0, rows_haircut: 0, total_dollars_removed: 0 }], error: null },
  "rpc:fmv_apply_thin_sale_haircut_for_editions": { data: [{ rows_examined: 0, rows_haircut: 0, dollars_removed: 0 }], error: null },
  "rpc:apply_fmv_thin_sales_guard": { data: [{ thin_sales_count: 0, stale_count: 0, common_outlier_count: 0, total_caps_applied: 0 }], error: null },
  "rpc:fmv_clamp_disconnected_ask": { data: [{ rows_clamped: 0, dollars_removed: 0 }], error: null },
  "rpc:fmv_clamp_disconnected_ask_for_editions": { data: [{ rows_clamped: 0, dollars_removed: 0 }], error: null },
  "rpc:purge_fmv_snapshots_today": { data: null, error: null },
  "rpc:log_pipeline_run": { data: null, error: null },
}

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "ingest-secret"
  delete process.env.CRON_SECRET
  state.afterCbs.length = 0
  state.chained.length = 0
})

function terminalLog(rpcCalls: RpcCall[]): Record<string, unknown> | undefined {
  return rpcCalls.filter((c) => c.name === "log_pipeline_run").at(-1)?.args
}

/** Make fmv_snapshots `.insert(rows).select(...)` resolve to the inserted rows'
 *  ids (as PostgREST does) while the instrumented insert still records them.
 *  Step 4 keys its replace-delete on these ids (2026-10-23). */
function echoSnapshotInsertIds() {
  const sb = state.sb as { from: (t: string) => Record<string, unknown> }
  const baseFrom = sb.from.bind(sb)
  sb.from = (t: string) => {
    const b = baseFrom(t)
    if (t === "fmv_snapshots") {
      const recordInsert = b.insert as (rows: unknown) => unknown
      b.insert = (rows: unknown) => {
        recordInsert(rows)
        const arr = (Array.isArray(rows) ? rows : [rows]) as Array<{ edition_id: string }>
        return {
          select: () => Promise.resolve({ data: arr.map((r, i) => ({ id: `snap-new-${i}`, edition_id: r.edition_id })), error: null }),
        }
      }
    }
    return b
  }
}

describe("fmv-recalc deferred sweep — happy path", () => {
  it("prices an edition from its sales, inserts a snapshot, and logs ok=true with a null wrap cursor", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null }, // cursor read -> offset 0
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })
    echoSnapshotInsertIds()

    const res = await POST(req())
    expect(res.status).toBe(200)
    await runDeferred()

    // The heartbeat marker lands under its own pipeline name at sweep entry.
    expect(
      (inserted.pipeline_runs ?? []).some((r) => r.pipeline === "fmv-recalc-heartbeat"),
    ).toBe(true)

    // One snapshot row, priced off the 6x $10 sales: MEDIUM (>=5 sales, <7 for
    // HIGH), fmv = the outlier-filtered WAP = $10, algo 1.7.0.
    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    expect(snaps[0]).toMatchObject({
      edition_id: "ed-1",
      collection_id: TOPSHOT,
      fmv_usd: 10,
      floor_price_usd: 10,
      confidence: "MEDIUM",
      sales_count_30d: 6,
      algo_version: FMV_ALGO_VERSION,
    })

    // Terminal pipeline_runs row: ok=true, 1 written, cursor wraps (page < limit).
    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({
      p_pipeline: "fmv-recalc",
      p_ok: true,
      p_rows_written: 1,
      p_cursor_after: null,
    })

    // Insert FIRST, then the replace-delete for the WRITTEN edition, keeping the
    // row just inserted (2026-10-23; the old order deleted before building).
    expect(rpcCalls.some((c) => c.name === "purge_fmv_snapshots_today")).toBe(false)
    const purge = rpcCalls.find((c) => c.name === "purge_fmv_snapshots_today_except_before")
    expect(purge?.args?.p_edition_ids).toEqual(["ed-1"])
    expect(purge?.args?.p_keep_ids).toEqual(["snap-new-0"])
    // 2026-11-27: the purge is bounded by the run's start, so a concurrent run on the same page keeps its rows
    // (two runs at offset 3000 deleted each other's and ~490 editions had no row for today).
    const writtenBefore = Date.parse(String(purge?.args?.p_written_before))
    expect(Number.isFinite(writtenBefore)).toBe(true)
    expect(writtenBefore).toBeLessThanOrEqual(Date.now())

    expect(state.chained).toEqual([]) // the Flowty /api/listing-cache step was retired 2026-10-30: fmv-recalc chains nowhere
  })

  it("grail dampener: a $9,000 serial-#1 sale cannot own a common edition's FMV", async () => {
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [sale(9000, 1, 2), sale(6, 300, 1), sale(6, 400, 5), sale(6, 500, 9), sale(6, 600, 14)],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    // The grail spike is stripped before pricing: FMV reflects the $6 cluster.
    expect(Number(snaps[0].fmv_usd)).toBeLessThan(10)
    expect(Number(snaps[0].fmv_usd)).toBeCloseTo(6, 1)
  })

  it("mis-key guard: serial > circulation sales are excluded from pricing", async () => {
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        // 3 impossible serials (> circ 1000) at $500 + 5 real $8 sales.
        data: [
          sale(500, 5000, 1), sale(500, 6000, 2), sale(500, 7000, 3),
          sale(8, 300, 1), sale(8, 400, 5), sale(8, 500, 9), sale(8, 600, 14), sale(8, 700, 18),
        ],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    expect(Number(snaps[0].fmv_usd)).toBeCloseTo(8, 1)
    // Only the 5 surviving sales count toward volume.
    expect(snaps[0].sales_count_30d).toBe(5)
  })

  // 2026-10-21 live sweep: /nfl-all-day/edition/1047 read "10 sales in the last 30 days" over 32
  // listed — the published count was taken AFTER the wash-trade filter. The filter still shapes the
  // PRICE; the published count is every in-window market sale.
  // 2026-12-28: Top Shot no longer drops a burst (one sale per buyer instead), so the two tests below run on All Day,
  // where the filter still removes it.
  it("publishes every in-window market sale as sales_count_30d, wash-clustered ones included", async () => {
    const t0 = Date.now() - 2 * 24 * 60 * 60 * 1000
    const at = (ms: number) => new Date(t0 + ms).toISOString()
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [
          // a 3-in-10-minutes sweep (the wash filter drops all three from pricing) …
          { edition_id: "ed-1", collection_id: ALLDAY, price_usd: 8, sold_at: at(0), serial_number: 310 },
          { edition_id: "ed-1", collection_id: ALLDAY, price_usd: 8, sold_at: at(60_000), serial_number: 320 },
          { edition_id: "ed-1", collection_id: ALLDAY, price_usd: 8, sold_at: at(120_000), serial_number: 330 },
          // … and five spread-out sales
          adSale(8, 300, 1), adSale(8, 400, 5), adSale(8, 500, 9), adSale(8, 600, 14), adSale(8, 700, 18),
        ],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    expect(Number(snaps[0].fmv_usd)).toBeCloseTo(8, 1)
    expect(snaps[0].sales_count_30d).toBe(8)
    expect(snaps[0].sales_count_7d).toBe(8)
  })

  // 2026-10-29: the last sale's AGE is a fact for the same reason. HIGH 44:1501 published "6 days" over a sale 3.7 days
  // old that the wash filter had dropped — days_since_sale took the post-filter set. The price still ignores the sweep.
  it("days_since_sale is the newest market sale even when the wash filter dropped it from pricing", async () => {
    const t0 = Date.now() - 1 * 24 * 60 * 60 * 1000
    const at = (ms: number) => new Date(t0 + ms).toISOString()
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [
          // the NEWEST trading is a 3-in-10-minutes sweep, 1 day ago …
          { edition_id: "ed-1", collection_id: ALLDAY, price_usd: 8, sold_at: at(0), serial_number: 310 },
          { edition_id: "ed-1", collection_id: ALLDAY, price_usd: 8, sold_at: at(60_000), serial_number: 320 },
          { edition_id: "ed-1", collection_id: ALLDAY, price_usd: 8, sold_at: at(120_000), serial_number: 330 },
          // … over five spread-out sales 6–22 days old
          adSale(8, 300, 6), adSale(8, 400, 9), adSale(8, 500, 13), adSale(8, 600, 17), adSale(8, 700, 22),
        ],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    expect(snaps[0].days_since_sale).toBe(1)
    // the price's evidence is the post-filter set, whose newest sale is 6 days old
    expect(snaps[0].basis_days_since_sale).toBe(6)
  })

  // 2026-12-28, a collector's report: a busy Top Shot edition published the median of its few quiet sales while the
  // burst it was really trading in was thrown away.
  const burst = (minutesAgo: number, price: number, serial: number, buyer: string | null) => ({
    edition_id: "ed-1", collection_id: TOPSHOT, price_usd: price,
    sold_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(), serial_number: serial, buyer_address: buyer,
  })
  const priceOf = async (rows: unknown[]) => {
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: { data: rows, error: null },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })
    await POST(req())
    await runDeferred()
    return inserted.fmv_snapshots ?? []
  }
  const quiet = [sale(1, 300, 6), sale(1, 400, 9), sale(1, 500, 13)]

  it("Top Shot: a burst of different buyers sets the price", async () => {
    const snaps = await priceOf([
      ...quiet, burst(20, 3, 310, "0xa"), burst(19, 3, 320, "0xb"), burst(18, 3, 330, "0xc"), burst(17, 3, 340, "0xd"),
    ])
    expect(snaps).toHaveLength(1)
    expect(Number(snaps[0].fmv_usd)).toBe(3)
    expect(snaps[0].basis_days_since_sale).toBe(0)
  })

  it("Top Shot: one buyer sweeping four copies counts once and cannot set the price alone", async () => {
    const snaps = await priceOf([
      ...quiet, burst(20, 3, 310, "0xa"), burst(19, 3, 320, "0xa"), burst(18, 3, 330, "0xa"), burst(17, 3, 340, "0xa"),
    ])
    expect(snaps).toHaveLength(1)
    expect(Number(snaps[0].fmv_usd)).toBe(1)
    expect(snaps[0].sales_count_30d).toBe(7) // the published count is still every sale
  })

  it("Top Shot: an edition whose only sales are one burst is priced, not skipped", async () => {
    const snaps = await priceOf([burst(20, 3, 310, "0xa"), burst(19, 3, 320, "0xb"), burst(18, 3, 330, "0xc")])
    expect(snaps).toHaveLength(1)
    expect(Number(snaps[0].fmv_usd)).toBe(3)
  })

  // 2026-09-25: Candy's confirmed live ask joins the ask-CEILING (Trevor's
  // 2026-08-07 rule: base FMV <= cheapest current ask). Before, only Top Shot and
  // All Day fed it, so Munetaka Murakami Green published $584.48 MEDIUM against a
  // $66.50 ask seen in the last 12 h.
  const candyFixtures = (floor: { data: unknown; error: unknown }) => ({
    pipeline_runs: { data: null, error: null },
    "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
    sales_market: {
      data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)],
      error: null,
    },
    editions: EDITION_META,
    edition_offers: { data: [], error: null },
    fmv_snapshots: { data: [], error: null },
    candy_listing_floor: floor,
    ...QUIET_TAIL,
  })

  it("caps a sales-derived FMV at the Candy confirmed ask and counts the cap", async () => {
    const { rpcCalls, inserted } = instrument(
      candyFixtures({ data: [{ edition_id: "ed-1", confirmed_floor_usd: "4.25" }], error: null }),
    )
    await POST(req())
    await runDeferred()

    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    // The published price is the live ask; the sales evidence is kept as-is.
    expect(Number(snaps[0].fmv_usd)).toBe(4.25)
    expect(Number(snaps[0].asp_usd)).toBe(10)
    const extra = terminalLog(rpcCalls)?.p_extra as Record<string, unknown>
    expect(extra.candy_ask_ceiling_caps).toBe(1)
    expect(extra.candy_ask_ceiling_error).toBeNull()
  })

  it("never RAISES an FMV to a Candy ask above it (a ceiling, not a price)", async () => {
    const { rpcCalls, inserted } = instrument(
      candyFixtures({ data: [{ edition_id: "ed-1", confirmed_floor_usd: 50 }], error: null }),
    )
    await POST(req())
    await runDeferred()

    expect(Number((inserted.fmv_snapshots ?? [])[0].fmv_usd)).toBe(10)
    expect((terminalLog(rpcCalls)?.p_extra as Record<string, unknown>).candy_ask_ceiling_caps).toBe(0)
  })

  it("a failed Candy ask read leaves the FMV uncapped and RECORDS the error beside the count", async () => {
    const { rpcCalls, inserted } = instrument(
      candyFixtures({ data: null, error: { message: "candy floor view timed out" } }),
    )
    await POST(req())
    await runDeferred()

    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    expect(Number(snaps[0].fmv_usd)).toBe(10)
    const log = terminalLog(rpcCalls)
    expect(log?.p_ok).toBe(true)
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.candy_ask_ceiling_caps).toBe(0)
    expect(String(extra.candy_ask_ceiling_error)).toContain("candy floor view timed out")
  })
})

// 2026-12-06: on Candy the premium-low band is serials 1..15 only. On a run of 11,000 the 10 % band put
// serials up to 1,100 out of the base, so three recent sales at $15 (#506–#700) were ignored and the price
// stayed on older $5 sales of high serials ("Batman: The Legacy Cowl #1" read $6.18 over $15 sales).
describe("fmv-recalc — Candy's low-serial band is absolute (2026-12-06)", () => {
  const CANDY = "209ade70-32c5-4470-bc7c-4793d660f713"
  const sales = [sale(15, 589, 1), sale(15, 506, 3), sale(15, 700, 5), sale(5, 7252, 10), sale(5, 9898, 15), sale(5, 10860, 20)]
  async function priceWith(collectionId: string) {
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: { data: sales, error: null },
      editions: { data: [{ id: "ed-1", tier: "COMMON", circulation_count: 11000, external_id: "c:x:y", jersey_number: null, collection_id: collectionId }], error: null },
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      candy_listing_floor: { data: [], error: null },
      ...QUIET_TAIL,
    })
    echoSnapshotInsertIds()
    await POST(req())
    await runDeferred()
    const snaps = inserted.fmv_snapshots ?? []
    expect(snaps).toHaveLength(1)
    return Number(snaps[0].fmv_usd)
  }
  it("a Candy edition prices from serials inside the 10% band too", async () => {
    expect(await priceWith(CANDY)).toBe(10) // median of all six
  })
  it("control: the same sales on a Top Shot edition still leave the 10% band out", async () => {
    expect(await priceWith(TOPSHOT)).toBe(5) // median of the three high serials
  })
})

describe("fmv-recalc Step 4 — a failed snapshot insert holds the cursor (2026-10-09)", () => {
  // Step 3 has already purged today's rows for the page, so a failed insert used
  // to leave those editions on yesterday's snapshot while the run logged ok:true
  // and moved the sweep cursor on (~1.5 d until the sweep came back round).
  it("logs ok=false with step4_insert_failed and p_cursor_after = the SAME offset", async () => {
    const { rpcCalls } = instrument({
      pipeline_runs: { data: { cursor_after: "3000" }, error: null }, // resume at offset 3000
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })
    // Fail ONLY the fmv_snapshots INSERT (reads of the table still succeed).
    const sb = state.sb as { from: (t: string) => Record<string, unknown> }
    const baseFrom = sb.from.bind(sb)
    sb.from = (t: string) => {
      const b = baseFrom(t)
      if (t === "fmv_snapshots") {
        b.insert = () => ({ select: () => Promise.resolve({ data: null, error: { code: "57014", message: "statement timeout" } }) })
      }
      return b
    }

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({
      p_pipeline: "fmv-recalc",
      p_ok: false,
      p_rows_written: 0,
      p_cursor_before: "3000",
      p_cursor_after: "3000",
    })
    expect(String(log?.p_error)).toContain("step4_insert_failed")
    expect((log?.p_extra as Record<string, unknown>).step4_insert_rows_failed).toBe(1)
    // Nothing was written, so nothing is deleted: the edition keeps its prior rows.
    expect(rpcCalls.some((c) => c.name === "purge_fmv_snapshots_today_except_before")).toBe(false)
  })
})

// 2026-11-07 review: a failed edition-meta chunk `continue`d, so its editions were
// priced with NO tier / circulation and every guard reading them failed OPEN
// (ULTIMATE not skipped, `isCommonish = !tier`, serial > circulation passed).
describe("fmv-recalc — a failed edition-meta read FAILS CLOSED", () => {
  it("prices nothing from the unread chunk, holds the cursor, and says so", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: { cursor_after: "3000" }, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)],
        error: null,
      },
      editions: { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } },
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })
    echoSnapshotInsertIds()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await POST(req())
      await runDeferred()
    } finally {
      warn.mockRestore()
    }
    // no Step-4 snapshot priced from sales for the edition whose tier was unread
    expect((inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-1" && r.algo_version === FMV_ALGO_VERSION)).toHaveLength(0)
    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_ok: false, p_cursor_before: "3000", p_cursor_after: "3000" })
    expect(String(log?.p_error)).toContain("edition_meta_read_failed")
    expect((log?.p_extra as Record<string, unknown>).edition_meta_skipped).toBe(1)
  })
})

describe("fmv-recalc deferred sweep — every exit path logs (the 2026-05-25 incident class)", () => {
  it("Step 1a edition-page failure logs ok=false with the stage marker and writes no snapshots", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: null, error: { message: "canceling statement due to statement timeout" } },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: false })
    expect(String(log?.p_error)).toContain("edition_page_fetch")
    expect((log?.p_extra as Record<string, unknown>)?.stage).toBe("step1a_edition_page")
    expect(inserted.fmv_snapshots ?? []).toHaveLength(0)
  })

  it("an empty page past the end logs a null cursor so the sweep wraps to 0", async () => {
    const { rpcCalls } = instrument({
      // Resume cursor puts the sweep past the end of the table.
      pipeline_runs: { data: { cursor_after: "5000" }, error: null },
      "rpc:fmv_recalc_edition_page": { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({
      p_pipeline: "fmv-recalc",
      p_ok: true,
      p_cursor_before: "5000",
      p_cursor_after: null,
    })
    expect((log?.p_extra as Record<string, unknown>)?.sweep_wrapped).toBe(true)
    expect(state.chained).toEqual([]) // the Flowty /api/listing-cache step was retired 2026-10-30: fmv-recalc chains nowhere
  })

  it("Step 1b all-chunks-failed logs ok=false as saturation-class instead of going dark", async () => {
    const { rpcCalls } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: { data: null, error: { message: "canceling statement due to statement timeout" } },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: false, p_rows_found: 1 })
    expect(String(log?.p_error)).toContain("sales_refetch_failed")
    expect((log?.p_extra as Record<string, unknown>)?.stage).toBe("step1b_refetch_empty")
  })

  // 2026-10-10: a page that fails AFTER another page succeeded used to `break`
  // and price the page from the partial sales set (newest sales dropped, order
  // is by id), persisting it under ok:true. Any failed chunk now skips the page.
  it("Step 1b PARTIAL refetch (page 1 ok, page 2 failed) writes NO snapshots and holds the cursor", async () => {
    const fullPage = Array.from({ length: 1000 }, (_, k) => sale(10 + (k % 7), k + 1, 1 + (k % 20)))
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: [
        { data: fullPage, error: null },
        { data: null, error: { message: "canceling statement due to statement timeout" } },
      ],
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: false })
    expect(String(log?.p_error)).toContain("sales_refetch_failed")
    expect((log?.p_extra as Record<string, unknown>)?.stage).toBe("step1b_refetch_partial")
    expect(log?.p_cursor_after).toBe(log?.p_cursor_before)
    expect(inserted.fmv_snapshots ?? []).toHaveLength(0)
  })

  // 2026-10-18 wedge fix: a GENUINELY empty page (sales_market returns [] with NO
  // error) used to HOLD the cursor like the fetch-error case, so the sweep re-read
  // the same empty page forever (fmv_sweep_wedge_hours breached 2026-10-17). A
  // short genuine-empty page now WRAPS (cursor_after null); a full one ADVANCES.
  it("Step 1b genuine-empty SHORT page (no sales, no error) wraps the cursor, does not hold", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({
      p_pipeline: "fmv-recalc",
      p_ok: true,
      p_cursor_before: "0",
      p_cursor_after: null,
    })
    expect((log?.p_extra as Record<string, unknown>)?.stage).toBe("step1b_refetch_empty")
    expect((log?.p_extra as Record<string, unknown>)?.cursor_held).toBe(false)
    expect((log?.p_extra as Record<string, unknown>)?.cursor_wrapped).toBe(true)
    expect(inserted.fmv_snapshots ?? []).toHaveLength(0)
  })

  it("Step 1b genuine-empty FULL page (no sales, no error) ADVANCES the cursor by one page", async () => {
    const fullPageIds = Array.from({ length: 500 }, (_, k) => ({ edition_id: "ed-" + k }))
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: fullPageIds, error: null },
      sales_market: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({
      p_pipeline: "fmv-recalc",
      p_ok: true,
      p_cursor_before: "0",
      p_cursor_after: "500",
    })
    expect((log?.p_extra as Record<string, unknown>)?.stage).toBe("step1b_refetch_empty")
    expect((log?.p_extra as Record<string, unknown>)?.cursor_held).toBe(false)
    expect((log?.p_extra as Record<string, unknown>)?.cursor_wrapped).toBe(false)
    expect(inserted.fmv_snapshots ?? []).toHaveLength(0)
  })

  // 2026-10-23: the replace-delete runs AFTER the insert (it used to run before
  // and abort the run). A failure now leaves the new rows in place beside today's
  // older ones (readers take the newest), is retried once, then is REPORTED and
  // holds the cursor so the next tick re-cleans the page.
  it("Step 3 replace-delete failure after a landed insert logs step3_replace_delete_failed and holds the cursor", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: { cursor_after: "3000" }, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      sales_market: {
        data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15)],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      ...QUIET_TAIL,
      "rpc:purge_fmv_snapshots_today_except_before": { data: null, error: { message: "canceling statement due to lock timeout" } },
    })
    echoSnapshotInsertIds()

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: false, p_cursor_before: "3000", p_cursor_after: "3000" })
    expect(String(log?.p_error)).toContain("step3_replace_delete_failed")
    expect((log?.p_extra as Record<string, unknown>).step3_replace_delete_error).toContain("lock timeout")
    // The insert landed FIRST — the page is priced even though the cleanup failed.
    expect(inserted.fmv_snapshots ?? []).toHaveLength(1)
    // The replace-delete was retried once (transient-saturation retry) before giving up.
    expect(rpcCalls.filter((c) => c.name === "purge_fmv_snapshots_today_except_before")).toHaveLength(2)
  }, 15000)

  // The 2026-10-23 bug: Step 3 deleted today's rows for EVERY page edition before
  // Step 4 decided to skip some, so a skipped edition lost today's row from another
  // writer (a drain_fmv_cold_tail ask re-stamp) and fell back to an older snapshot.
  it("an edition Step 4 skips is never deleted (single-sale common guard)", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      // One $900 sale on a COMMON edition → LOW, fmv > 500, 1 sale → skipped.
      sales_market: { data: [sale(900, 300, 2)], error: null },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })
    echoSnapshotInsertIds()

    await POST(req())
    await runDeferred()

    expect(inserted.fmv_snapshots ?? []).toHaveLength(0)
    expect(rpcCalls.some((c) => c.name === "purge_fmv_snapshots_today")).toBe(false)
    expect(rpcCalls.some((c) => c.name === "purge_fmv_snapshots_today_except_before")).toBe(false)
  })

  it("a throw inside the sweep logs fatal_after_throw instead of dying silently", async () => {
    const { rpcCalls } = instrument(
      {
        pipeline_runs: { data: null, error: null },
        "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
        sales_market: {
          data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15)],
          error: null,
        },
        editions: EDITION_META,
        edition_offers: { data: [], error: null },
        ...QUIET_TAIL,
      },
      { failInsertTables: ["fmv_snapshots"] },
    )

    await POST(req())
    await runDeferred()

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: false })
    expect(String(log?.p_error)).toContain("forced fmv_snapshots insert failure")
    expect((log?.p_extra as Record<string, unknown>)?.stage).toBe("fatal_after_throw")
  })
})

// ---------------------------------------------------------------------------
// The ASK-fallback / backfill steps. Each is gated on `rows.length > 0` and the
// QUIET_TAIL above returns [] for every query_sql probe, so their bodies never
// executed. `rpc:query_sql` is sequence-aware (an ARRAY of payloads is consumed
// in call order), and the route issues its query_sql calls in a fixed order:
//   0 edition_offers ASK  1 parallel :: ASK  2 All Day ASK  3 tail probe
// Feeding rows at a given index lights exactly that step.
//
// ⚠ THESE INDICES HAVE NOW SHIFTED TWICE ON 2026-09-04, and the first shift was
// NOT loud. Step 5's two query_sql scans became one
// `fmv_recalc_uncovered_editions` call and Step 5b's became
// `fmv_recalc_historical_candidates`, moving every later step down three slots
// in total. The first shift reddened four tests — but NOT the ASK_ONLY backfill
// test: its old index 1 landed on the edition_offers ASK step, which writes the
// same ASK_ONLY-at-0.90 shape, so it stayed green while testing a different code
// path entirely.
//
// ⛔ A POSITIONAL FIXTURE FAILS SILENTLY WHEN THE POSITIONS MOVE. Both steps that
// have left query_sql are now keyed by RPC NAME below, which cannot drift; only
// the ones still going through the wrapper are positional, and every one of
// those that leaves it should be renamed the same way rather than re-indexed.
// ---------------------------------------------------------------------------

const QS = (byIndex: Record<number, unknown[]>, len = 4) =>
  Array.from({ length: len }, (_, i) => ({ data: byIndex[i] ?? [], error: null }))

// The sweep RETURNS EARLY on "no editions found in window", so the fallback
// steps are only reachable when the main compute has something to chew on —
// hence a normal in-window sales set here. Assertions below filter to the
// fallback-specific edition ids so the main compute's own ed-1 row is ignored.
function fallbackFixtures(qs: ReturnType<typeof QS>) {
  return {
    sales_market: {
      data: [sale(10, 300, 1), sale(11, 400, 3), sale(10, 500, 6), sale(12, 600, 10), sale(10, 700, 15)],
      error: null,
    },
    editions: EDITION_META,
    edition_offers: { data: [], error: null },
    // Step 1a pages editions via this SECDEF fn (not the sales table); an empty
    // page early-returns before any fallback step can run.
    "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
    ...QUIET_TAIL,
    "rpc:query_sql": qs,
  }
}

describe("fmv-recalc page edition with no in-window MARKET sale (#169, 2026-10-10)", () => {
  // The page selector reads `sales`, so an edition whose only 30d sales are
  // buy-backs is IN the page, but Step 1b reads `sales_market` and returns
  // nothing for it. Before the fix it never entered the work map and kept its
  // pre-exclusion FMV for up to 7 days; now it is seeded empty and the 90d
  // widening prices it off its market sales (gated to MEDIUM: 30d count is 0).
  it("prices a buy-back-only page edition off its 90d market sales instead of skipping it", async () => {
    const mkt = (edition: string, price: number, serial: number, ageDays: number) =>
      ({ edition_id: edition, price_usd: price, sold_at: daysAgo(ageDays), serial_number: serial })
    const { inserted, rpcCalls } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-main" }, { edition_id: "ed-bb" }], error: null },
      "rpc:fmv_recalc_90d_catchup_editions": { data: [], error: null },
      sales_market: [
        // call 0 — Step 1b (30d): rows for ed-main only; ed-bb's 30d sales were all buy-backs.
        { data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)].map((s) => ({ ...s, edition_id: "ed-main" })), error: null },
        // call 1 — the 90d widening: ed-bb's real (non-buy-back) sales, all older than 30d.
        { data: [mkt("ed-bb", 18, 300, 35), mkt("ed-bb", 18, 400, 44), mkt("ed-bb", 18, 500, 52), mkt("ed-bb", 18, 600, 61), mkt("ed-bb", 18, 700, 75)], error: null },
      ],
      editions: {
        data: [
          { id: "ed-main", collection_id: TOPSHOT, tier: "COMMON", circulation_count: 1000, external_id: "1:100", jersey_number: null },
          { id: "ed-bb", collection_id: TOPSHOT, tier: "COMMON", circulation_count: 1000, external_id: "1:300", jersey_number: null },
        ],
        error: null,
      },
      edition_offers: { data: [], error: null },
      allday_edition_floor_ask: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const bb = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-bb")
    expect(bb).toHaveLength(1)
    expect(Number(bb[0].fmv_usd)).toBeCloseTo(18, 1)
    // 1.8.2 (2026-10-17): priced off its 90d sales, but no sale in 30 days -> LOW
    // (gateMediumToRecentSale; 90-day-only MEDIUM backtested 20.0 % vs 14.0 % error).
    expect(bb[0].confidence).toBe("LOW")
    expect(bb[0].collection_id).toBe(TOPSHOT)
    expect(terminalLog(rpcCalls)).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: true })
  })
})

describe("fmv-recalc 90d catch-up seed (offset 0)", () => {
  // A Top Shot edition that traded within 90d but NOT in the recent 30d is never
  // enumerated by fmv_recalc_edition_page (a 30d GROUP BY). The catch-up RPC
  // returns it, the route seeds it with EMPTY sales, and the existing 90d
  // widening fetches its 90d sales so the main loop prices it — capped at MEDIUM
  // because its true 30d count is 0. The `sales` fixture is sequence-aware:
  // call 0 = Step 1b (30d, for the enumerated ed-main), call 1 = the 90d widening
  // (for the seeded catch-up edition).
  function ninetyDayOnlySale(edition: string, price: number, serial: number, ageDays: number) {
    return { edition_id: edition, price_usd: price, sold_at: daysAgo(ageDays), serial_number: serial }
  }

  it("prices a seeded zero-30d edition off its 90d sales, gated to LOW (1.8.2: no recent sale, no MEDIUM)", async () => {
    const { inserted, rpcCalls } = instrument({
      pipeline_runs: { data: null, error: null }, // cursor -> offset 0
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-main" }], error: null },
      // The catch-up enumeration returns one zero-30d edition to seed.
      "rpc:fmv_recalc_90d_catchup_editions": { data: [{ edition_id: "ed-catchup-1" }], error: null },
      sales_market: [
        // call 0 — Step 1b (30d) for the enumerated ed-main: a normal MEDIUM set.
        { data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)].map((s) => ({ ...s, edition_id: "ed-main" })), error: null },
        // call 1 — the 90d widening for the seeded (thin) catch-up edition: six
        // sales ALL older than 30d, so 30d count is 0 but 90d count is 6.
        { data: [
          ninetyDayOnlySale("ed-catchup-1", 24, 300, 40),
          ninetyDayOnlySale("ed-catchup-1", 24, 400, 47),
          ninetyDayOnlySale("ed-catchup-1", 24, 500, 55),
          ninetyDayOnlySale("ed-catchup-1", 24, 600, 62),
          ninetyDayOnlySale("ed-catchup-1", 24, 700, 70),
          ninetyDayOnlySale("ed-catchup-1", 24, 800, 80),
        ], error: null },
      ],
      editions: {
        data: [
          { id: "ed-main", tier: "COMMON", circulation_count: 1000, external_id: "1:100", jersey_number: null },
          { id: "ed-catchup-1", tier: "COMMON", circulation_count: 1000, external_id: "1:200", jersey_number: null },
        ],
        error: null,
      },
      edition_offers: { data: [], error: null },
      allday_edition_floor_ask: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    // The catch-up RPC was called (offset 0), scoped to Top Shot.
    const catchup = rpcCalls.find((c) => c.name === "fmv_recalc_90d_catchup_editions")
    expect(catchup?.args?.p_collection_id).toBe(TOPSHOT)

    // The seeded edition is priced off its 90d sales ($24). Its true 30d count is 0,
    // so the recency gates hold it below HIGH and (1.8.2) below MEDIUM: LOW.
    const seeded = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-catchup-1")
    expect(seeded).toHaveLength(1)
    expect(Number(seeded[0].fmv_usd)).toBeCloseTo(24, 1)
    expect(seeded[0].confidence).toBe("LOW")
    expect(seeded[0].collection_id).toBe(TOPSHOT)

    // The run still logs ok.
    expect(terminalLog(rpcCalls)).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: true })
  })

  it("⛔ 1.8.3: a recent sale the price CANNOT use (a stripped grail spike) does not earn MEDIUM", async () => {
    // 2026-10-18: 6 live rows were MEDIUM with sales_count_30d = 0 because the only
    // 30d sale was a #1 spike the dampener strips, so the price rested on 30–90 d sales.
    const { inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-main" }, { edition_id: "ed-spike" }], error: null },
      "rpc:fmv_recalc_90d_catchup_editions": { data: [], error: null },
      sales_market: [
        // call 0 — Step 1b (30d): ed-main's normal set + ed-spike's ONE recent sale, a #1 at 4x the cluster.
        { data: [
          ...[sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15), sale(10, 800, 20)].map((s) => ({ ...s, edition_id: "ed-main" })),
          ninetyDayOnlySale("ed-spike", 111, 1, 2),
        ], error: null },
        // call 1 — the 90d widening for the thin ed-spike: the spike + five typical sales 35–75 d old.
        { data: [
          ninetyDayOnlySale("ed-spike", 111, 1, 2),
          ninetyDayOnlySale("ed-spike", 30, 300, 35),
          ninetyDayOnlySale("ed-spike", 28, 400, 44),
          ninetyDayOnlySale("ed-spike", 32, 500, 52),
          ninetyDayOnlySale("ed-spike", 30, 600, 61),
          ninetyDayOnlySale("ed-spike", 29, 700, 75),
        ], error: null },
      ],
      editions: {
        data: [
          { id: "ed-main", tier: "COMMON", circulation_count: 1000, external_id: "1:100", jersey_number: null },
          { id: "ed-spike", tier: "COMMON", circulation_count: 1000, external_id: "1:400", jersey_number: null },
        ],
        error: null,
      },
      edition_offers: { data: [], error: null },
      allday_edition_floor_ask: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    const spike = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-spike")
    expect(spike, "ed-spike was not priced — the fixture no longer reaches the gate").toHaveLength(1)
    // Not vacuous: the price really is the old cluster, i.e. the spike was stripped.
    expect(Number(spike[0].fmv_usd)).toBeLessThan(40)
    expect(spike[0].confidence).toBe("LOW")
    // 2026-10-28: TWO ages. The edition's last market sale (the stripped spike, 2 d) is days_since_sale — the
    // edition page prints it and fmv_snapshots_zero_stale_sales_count zeroes the 30d count past 30 — while the
    // age of the newest sale the PRICE rests on (35 d) is basis_days_since_sale (the sniper's staleness input).
    // It used to publish 35 here, and the trigger then zeroed the real 1-sale count.
    expect(spike[0].days_since_sale).toBe(2)
    expect(spike[0].basis_days_since_sale).toBe(35)
    expect(spike[0].sales_count_30d).toBe(1)
    // CONTROL: an edition with usable recent sales keeps MEDIUM in the same run, and its two ages agree.
    const main = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-main")
    expect(main[0]?.confidence).toBe("MEDIUM")
    expect(main[0]?.days_since_sale).toBe(main[0]?.basis_days_since_sale)
  })

  it("enumerates BOTH Top Shot and All Day, seeding an All Day zero-30d edition off its 90d floor", async () => {
    const { inserted, rpcCalls } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-main" }], error: null },
      // Sequence-aware: call 0 = Top Shot (none this run), call 1 = All Day.
      "rpc:fmv_recalc_90d_catchup_editions": [
        { data: [], error: null },
        { data: [{ edition_id: "ed-ad-catchup" }], error: null },
      ],
      sales_market: [
        // call 0 — Step 1b (30d) for ed-main.
        { data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15)].map((s) => ({ ...s, edition_id: "ed-main" })), error: null },
        // call 1 — the 90d widening for the seeded All Day edition.
        { data: [
          ninetyDayOnlySale("ed-ad-catchup", 12, 300, 42),
          ninetyDayOnlySale("ed-ad-catchup", 12, 400, 50),
          ninetyDayOnlySale("ed-ad-catchup", 12, 500, 58),
          ninetyDayOnlySale("ed-ad-catchup", 12, 600, 66),
          ninetyDayOnlySale("ed-ad-catchup", 12, 700, 74),
        ], error: null },
      ],
      editions: {
        data: [
          { id: "ed-main", tier: "COMMON", circulation_count: 1000, external_id: "1:100", jersey_number: null },
          { id: "ed-ad-catchup", tier: null, circulation_count: 1000, external_id: "9001", jersey_number: null },
        ],
        error: null,
      },
      edition_offers: { data: [], error: null },
      allday_edition_floor_ask: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    // Both collections were enumerated (Top Shot first, then All Day).
    const calls = rpcCalls.filter((c) => c.name === "fmv_recalc_90d_catchup_editions")
    expect(calls).toHaveLength(2)
    expect(calls[0].args?.p_collection_id).toBe(TOPSHOT)
    expect(calls[1].args?.p_collection_id).toBe(ALLDAY)

    // The seeded All Day edition is priced off its 90d sales, tagged All Day.
    const seeded = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-ad-catchup")
    expect(seeded).toHaveLength(1)
    expect(Number(seeded[0].fmv_usd)).toBeCloseTo(12, 1)
    expect(seeded[0].confidence).toBe("LOW") // 1.8.2: zero 30d sales
    expect(seeded[0].collection_id).toBe(ALLDAY)
  })

  it("does not run the catch-up enumeration when the sweep is mid-table (offset > 0)", async () => {
    const { rpcCalls } = instrument({
      // Resume cursor puts us mid-sweep, so the once-per-sweep catch-up is skipped.
      pipeline_runs: { data: { cursor_after: "900" }, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      "rpc:fmv_recalc_90d_catchup_editions": { data: [{ edition_id: "ed-catchup-1" }], error: null },
      sales_market: {
        data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15)],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    expect(rpcCalls.some((c) => c.name === "fmv_recalc_90d_catchup_editions")).toBe(false)
  })

  it("tolerates a catch-up enumeration error without failing the run", async () => {
    const { rpcCalls, inserted } = instrument({
      pipeline_runs: { data: null, error: null },
      "rpc:fmv_recalc_edition_page": { data: [{ edition_id: "ed-1" }], error: null },
      "rpc:fmv_recalc_90d_catchup_editions": { data: null, error: { message: "catch-up scan timed out" } },
      sales_market: {
        data: [sale(10, 300, 1), sale(10, 400, 3), sale(10, 500, 6), sale(10, 600, 10), sale(10, 700, 15)],
        error: null,
      },
      editions: EDITION_META,
      edition_offers: { data: [], error: null },
      fmv_snapshots: { data: [], error: null },
      ...QUIET_TAIL,
    })

    await POST(req())
    await runDeferred()

    // The main compute still prices ed-1 and the run logs ok.
    expect((inserted.fmv_snapshots ?? []).some((r) => r.edition_id === "ed-1")).toBe(true)
    expect(terminalLog(rpcCalls)).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: true })
  })
})

describe("fmv-recalc ASK-fallback + backfill steps", () => {
  it("writes ASK_ONLY snapshots for uncovered editions with a live badge low_ask", async () => {
    // Named by RPC, not by position — see the shift note above QS.
    const { inserted, rpcCalls } = instrument({
      ...fallbackFixtures(QS({})),
      "rpc:fmv_recalc_uncovered_editions": {
        data: {
          missing_total: 3,
          candidates: [
            { edition_id: "ed-nofmv-1", collection_id: TOPSHOT, low_ask: 20 },
            { edition_id: "ed-nofmv-2", collection_id: TOPSHOT, low_ask: "13.50" },
          ],
        },
        error: null,
      },
    })
    await POST(req())
    await runDeferred()

    const rows = inserted.fmv_snapshots ?? []
    const backfilled = rows.filter((r) => String(r.edition_id).startsWith("ed-nofmv"))
    expect(backfilled).toHaveLength(2)
    // ask-derived FMV is the live ask x 0.90, labelled ASK_ONLY (not "LOW")
    expect(backfilled[0]).toMatchObject({ edition_id: "ed-nofmv-1", confidence: "ASK_ONLY" })
    expect(Number(backfilled[0].fmv_usd)).toBeCloseTo(18, 2)
    expect(Number(backfilled[1].fmv_usd)).toBeCloseTo(12.15, 2)

    const log = terminalLog(rpcCalls)
    expect(log).toMatchObject({ p_ok: true })
    // The census rides in extra now instead of a console.log nobody reads.
    expect((log?.p_extra as Record<string, unknown>)?.uncovered_census).toBe(3)
  })

  it("records a FAILED census as null, never 0, and still logs an ok run", async () => {
    // The honesty half. `?? 0` here would publish "every edition is priced" out
    // of a read that never answered; supabase-js RETURNS errors rather than
    // throwing, so nothing else would catch it. 0 and null are different claims.
    const { rpcCalls } = instrument({
      ...fallbackFixtures(QS({})),
      "rpc:fmv_recalc_uncovered_editions": {
        data: null,
        error: { message: "uncovered census blew up" },
      },
    })
    await POST(req())
    await runDeferred()

    const extra = terminalLog(rpcCalls)?.p_extra as Record<string, unknown>
    expect(extra?.uncovered_census).toBeNull()
    expect(String(extra?.backfill_error)).toContain("uncovered census blew up")
    // one failed fallback step must not fail the sweep
    expect(terminalLog(rpcCalls)).toMatchObject({ p_ok: true })
  })

  // 2026-12-29: Steps 5 and 5b walk every edition, so they run about once an hour, keyed on their last SUCCESS.
  const slowSteps = async (extra: Record<string, unknown> | null, error: { message: string } | null = null) => {
    const { rpcCalls } = instrument({ ...fallbackFixtures(QS({})) })
    // The history read is the only pipeline_runs read that selects exactly "extra".
    const sb = state.sb as { from: (t: string) => Record<string, unknown> }
    const baseFrom = sb.from.bind(sb)
    let historyReads = 0
    sb.from = (t: string) => {
      const b = baseFrom(t)
      if (t !== "pipeline_runs") return b
      const baseSelect = (b.select as (...a: unknown[]) => unknown).bind(b)
      b.select = (...a: unknown[]) => {
        if (a[0] !== "extra") return baseSelect(...a)
        historyReads++
        const q: Record<string, unknown> = {}
        for (const m of ["eq", "gte", "order"]) q[m] = () => q
        q.limit = () => Promise.resolve({ data: extra ? [{ extra }] : null, error })
        return q
      }
      return b
    }
    await POST(req())
    await runDeferred()
    expect(historyReads).toBe(1)
    return {
      ran5: rpcCalls.filter((c) => c.name === "fmv_recalc_uncovered_editions").length,
      ran5b: rpcCalls.filter((c) => c.name === "fmv_recalc_historical_candidates").length,
      extra: terminalLog(rpcCalls)?.p_extra as Record<string, unknown>,
    }
  }

  it("skips Steps 5 and 5b when both succeeded within the hour, and reports null rather than 0", async () => {
    const r = await slowSteps({ uncovered_census: 4, backfill_error: null, historical_fallback: 24, historical_fallback_error: null })
    expect([r.ran5, r.ran5b]).toEqual([0, 0])
    expect(r.extra.backfill).toBeNull()
    expect(r.extra.uncovered_census).toBeNull()
    expect(r.extra.historical_fallback).toBeNull()
  })

  it("retries a slow step on the next tick when its last run failed or was itself skipped", async () => {
    const failed = await slowSteps({ uncovered_census: 4, backfill_error: null, historical_fallback: 0, historical_fallback_error: "statement timeout" })
    expect([failed.ran5, failed.ran5b]).toEqual([0, 1])
    expect(failed.extra.historical_fallback).toBe(0)
    const skipped = await slowSteps({ uncovered_census: null, backfill: null, historical_fallback: null })
    expect([skipped.ran5, skipped.ran5b]).toEqual([1, 1])
  })

  it("runs both slow steps when their history cannot be read", async () => {
    const r = await slowSteps(null, { message: "history read failed" })
    expect([r.ran5, r.ran5b]).toEqual([1, 1])
  })

  it("writes historical-fallback snapshots for editions with sales but no snapshot", async () => {
    // ⚠ The key is `latest_sold_at`, which is what the route reads. This fixture
    // said `last_sale_at` until 2026-09-04, so the route was computing
    // daysSinceSale from `new Date(undefined)` — NaN — and the case still passed
    // because it only asserted fmv_usd > 0. Naming the RPC and fixing the key
    // together, since both were ways this test could pass without exercising the
    // contract it claims.
    const { inserted } = instrument({
      ...fallbackFixtures(QS({})),
      "rpc:fmv_recalc_historical_candidates": {
        data: [
          {
            edition_id: "ed-hist-1",
            collection_id: TOPSHOT,
            avg_price: "42.00",
            min_price: "30.00",
            sales_count: 4,
            latest_sold_at: daysAgo(40),
            prev_confidence: null,
            low_ask: null,
          },
        ],
        error: null,
      },
    })
    await POST(req())
    await runDeferred()

    const hist = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-hist-1")
    expect(hist).toHaveLength(1)
    expect(Number(hist[0].fmv_usd)).toBeGreaterThan(0)
  })

  // 2026-09-23: Step 5b priced an average of old sales with no ask-ceiling, so it
  // published All Day LOW prices above a live buy-it-now (Garrett Wilson Dynamic
  // $62.10 vs a $3 floor). These pin that the PUBLISHED price never exceeds the
  // live floor, while the sales evidence (asp) is kept as-is.
  const ALLDAY_ID = "dee28451-5d62-409e-a1ad-a83f763ac070"
  const histCandidate = (over: Record<string, unknown> = {}) => ({
    edition_id: "ed-hist-ad",
    collection_id: ALLDAY_ID,
    avg_price: "62.10",
    min_price: "40.00",
    sales_count: 2,
    latest_sold_at: daysAgo(20),
    prev_confidence: "LOW",
    low_ask: null,
    ...over,
  })

  it("never publishes a historical-fallback FMV above the live All Day floor", async () => {
    const { inserted } = instrument({
      ...fallbackFixtures(QS({})),
      // Sequence: the FIRST read is Step 2a-ter(b)'s page-scoped ceiling map, which
      // does not contain this candidate. Only Step 5b's own fetch (the second read)
      // sees the floor, so this passes only if that fetch exists and is applied.
      allday_edition_floor_ask: [
        { data: [], error: null },
        { data: [{ edition_id: "ed-hist-ad", floor_ask: 3 }], error: null },
      ],
      "rpc:fmv_recalc_historical_candidates": { data: [histCandidate()], error: null },
    })
    await POST(req())
    await runDeferred()

    const hist = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-hist-ad")
    expect(hist).toHaveLength(1)
    expect(Number(hist[0].fmv_usd)).toBe(3)
    expect(Number(hist[0].asp_usd)).toBe(62.1)
  })

  it("never publishes a historical-fallback FMV above the Candy confirmed ask", async () => {
    const CANDY_ID = "209ade70-32c5-4470-bc7c-4793d660f713"
    const { inserted } = instrument({
      ...fallbackFixtures(QS({})),
      // FIRST read = Step 2a-ter(b')'s page-scoped map (not this candidate); only
      // Step 5b's own fetch (the second read) sees the ask.
      candy_listing_floor: [
        { data: [], error: null },
        { data: [{ edition_id: "ed-hist-candy", confirmed_floor_usd: 66.5 }], error: null },
      ],
      "rpc:fmv_recalc_historical_candidates": {
        data: [histCandidate({ edition_id: "ed-hist-candy", collection_id: CANDY_ID, avg_price: "584.48" })],
        error: null,
      },
    })
    await POST(req())
    await runDeferred()

    const hist = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-hist-candy")
    expect(hist).toHaveLength(1)
    expect(Number(hist[0].fmv_usd)).toBe(66.5)
  })

  it("caps a historical-fallback FMV at the TS ask the candidate RPC returns", async () => {
    // daysSinceSale < 30, so the ASK_ONLY branch does not take it: the sales
    // branch must still respect the ask.
    const { inserted } = instrument({
      ...fallbackFixtures(QS({})),
      "rpc:fmv_recalc_historical_candidates": {
        data: [histCandidate({ edition_id: "ed-hist-ts", collection_id: TOPSHOT, low_ask: "12.50" })],
        error: null,
      },
    })
    await POST(req())
    await runDeferred()

    const hist = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-hist-ts")
    expect(hist).toHaveLength(1)
    expect(Number(hist[0].fmv_usd)).toBe(12.5)
  })

  // 2026-10-28: this step does not count in-window sales, so it may publish a zero only where the newest sale's
  // AGE proves it — it wrote "0 sales in 30 days" on editions whose last sale was 7–29 days old.
  it.each([
    [3, null, null],
    [20, 0, null],
    [45, 0, 0],
  ])("historical fallback, last sale %i days ago: sales_count_7d=%s, sales_count_30d=%s — never a 0 the window contradicts", async (days, c7, c30) => {
    const { inserted } = instrument({
      ...fallbackFixtures(QS({})),
      "rpc:fmv_recalc_historical_candidates": {
        data: [histCandidate({ edition_id: "ed-hist-age", collection_id: TOPSHOT, latest_sold_at: daysAgo(days as number) })],
        error: null,
      },
    })
    await POST(req())
    await runDeferred()

    const hist = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-hist-age")
    expect(hist).toHaveLength(1)
    expect(hist[0].sales_count_7d).toBe(c7)
    expect(hist[0].sales_count_30d).toBe(c30)
    expect(hist[0].days_since_sale).toBe(days)
  })

  it("leaves a historical-fallback FMV uncapped (not dropped) when the floor read fails", async () => {
    const { inserted } = instrument({
      ...fallbackFixtures(QS({})),
      allday_edition_floor_ask: { data: null, error: { message: "floor view timed out" } },
      "rpc:fmv_recalc_historical_candidates": { data: [histCandidate()], error: null },
    })
    await POST(req())
    await runDeferred()

    const hist = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-hist-ad")
    expect(hist).toHaveLength(1)
    expect(Number(hist[0].fmv_usd)).toBe(62.1)
  })

  it("writes the edition_offers ASK floor for zero-sales NO_DATA editions", async () => {
    const { inserted } = instrument(
      fallbackFixtures(
        QS({ 0: [{ edition_id: "ed-ask-1", collection_id: TOPSHOT, low_ask: 50 }] }),
      ),
    )
    await POST(req())
    await runDeferred()

    const ask = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-ask-1")
    expect(ask).toHaveLength(1)
    expect(Number(ask[0].fmv_usd)).toBeCloseTo(45, 2) // 50 x 0.90
    expect(ask[0].confidence).toBe("ASK_ONLY")
  })

  it("writes the parallel (::) ASK floor for STALE/NO_DATA parallel editions", async () => {
    const { inserted } = instrument(
      fallbackFixtures(
        QS({ 1: [{ edition_id: "ed-par-1", collection_id: TOPSHOT, low_ask: "10.00" }] }),
      ),
    )
    await POST(req())
    await runDeferred()

    const par = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-par-1")
    expect(par).toHaveLength(1)
    expect(Number(par[0].fmv_usd)).toBeCloseTo(9, 2)
  })

  it("writes the All Day ASK floor from a live floor_ask", async () => {
    const { inserted } = instrument(
      fallbackFixtures(
        QS({ 2: [{ edition_id: "ed-ad-1", collection_id: ALLDAY, floor_ask: 8 }] }),
      ),
    )
    await POST(req())
    await runDeferred()

    const ad = (inserted.fmv_snapshots ?? []).filter((r) => r.edition_id === "ed-ad-1")
    expect(ad).toHaveLength(1)
    expect(Number(ad[0].fmv_usd)).toBeCloseTo(7.2, 2) // 8 x 0.90
  })

  it("tolerates a query_sql error on a fallback step without failing the run", async () => {
    const qs = QS({})
    qs[0] = { data: null, error: { message: "ask fallback query blew up" } } as never
    const { rpcCalls } = instrument(fallbackFixtures(qs))
    await POST(req())
    await runDeferred()
    // the step warns and continues; the sweep still logs an ok run
    expect(terminalLog(rpcCalls)).toMatchObject({ p_pipeline: "fmv-recalc", p_ok: true })
  })
})
