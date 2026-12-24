import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { adminReq } from "./helpers/admin-req"
import { makeInstrumentedSupabaseFixture } from "./helpers/route-harness"

// Phase 4 of /api/admin/backfill-pinnacle-catalog (2026-12-23): the wallet rows follow the mint counts the
// run changed.
//
// WHY. The run raises pinnacle_catalog.total_minted while a set is still minting (21–94 renders a run on
// 12-23). A wallet row's mint_count followed only on its render's hour of the 24-slot drift rotation, so
// 2,314 Pinnacle wallet rows read up to 24 h behind their own catalog row (a held pin said 276 where its
// edition was at 307) while the drift arm itself was healthy. The run now calls
// sync_pinnacle_wmc_mint_counts for exactly the renders whose count it changed.
//
// What is pinned here is the ROUTE's half: which renders it names, that it repeats while a call comes
// back full, and that a sync which did not finish is reported as a failed run with the rows it DID write
// (never as "complete", never as a silent success). The SQL half is supabase/tests/sync_pinnacle_wmc_mint_counts.sql.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))

// Atlas is reached through dbAtlasDisneyCall(db); only that factory is swapped, every parser runs for real.
const atlasState = vi.hoisted(() => ({
  editions: [] as unknown[],
}))
vi.mock("@/lib/pinnacle/atlas-disney", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pinnacle/atlas-disney")>()
  return {
    ...actual,
    dbAtlasDisneyCall: () => async (method: string, body: Record<string, unknown>) => {
      const limit = Number(body.limit)
      const offset = Number(body.offset)
      if (method === "EditionService/SearchEditions") {
        const page = atlasState.editions.slice(offset, offset + limit)
        return {
          ok: true,
          body: { editions: page, pagination: { totalCount: String(atlasState.editions.length), hasMore: offset + limit < atlasState.editions.length } },
        }
      }
      if (method === "MarketplaceService/SearchMarketplaceTransactions") {
        return { ok: true, body: { transactions: [], pagination: { totalCount: "0", hasMore: false } } }
      }
      return { ok: false, status: 404, error: `unexpected method ${method}` }
    },
  }
})

// The chain's own Edition.numberMinted, by edition id. Empty = the chain read answered nothing.
const chainState = vi.hoisted(() => ({ counts: new Map<number, number>() }))
vi.mock("@/lib/pinnacle/chain-catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pinnacle/chain-catalog")>()
  return { ...actual, fetchChainMintedCounts: async () => ({ counts: chainState.counts, errors: [] }) }
})

const route = await import("@/app/api/admin/backfill-pinnacle-catalog/route")

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures) {
  const spy = makeInstrumentedSupabaseFixture(fixtures)
  state.sb = spy.fixture
  return spy
}

async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  for (const cb of cbs) await cb()
}

const edition = (id: string, renderId: string, numMinted: string) => ({
  id,
  renderId,
  parallel: "Standard",
  printing: "1",
  numMinted,
  chaser: false,
  lowAskCents: "300",
  series: { name: "Series 1" },
  set: { id: "7", name: "Gingerbread Vol.1", renderId: "set-rid" },
  editionTemplate: { name: "Cinderella", renderId: "shape-rid", editionType: "Limited Release", metadata: {} },
  metadata: {},
})

const SYNC = "sync_pinnacle_wmc_mint_counts"
const FLOORS_ONLY = "https://t/api/admin/backfill-pinnacle-catalog?floors_only=1"
const FULL = "https://t/api/admin/backfill-pinnacle-catalog"

const runFloors = async () => {
  await route.GET(adminReq(FLOORS_ONLY, { authorization: "Bearer cron-secret" }))
  await runDeferred()
}
const logOf = (spy: ReturnType<typeof install>) => spy.rpcCalls.find((c) => c.name === "log_pipeline_run")!.args!
const syncCalls = (spy: ReturnType<typeof install>) => spy.rpcCalls.filter((c) => c.name === SYNC)

beforeEach(() => {
  process.env.RPC_ADMIN_TOKEN = "admin-token"
  process.env.CRON_SECRET = "cron-secret"
  state.afterCbs.length = 0
  atlasState.editions = []
  chainState.counts = new Map()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("/api/admin/backfill-pinnacle-catalog — wallet rows follow the mint counts the run changed", () => {
  it("a raised count is synced for exactly that render, and the run repeats while a call comes back full", async () => {
    // The catalog holds 276 / 500; Atlas says 290 / 500; the chain says 307 for edition 3139.
    const spy = install({
      pinnacle_catalog: {
        data: [
          { render_id: "CIND", edition_id: "3139", total_minted: 276 },
          { render_id: "SNOW", edition_id: "3153", total_minted: 500 },
        ],
        error: null,
      },
      "pinnacle_catalog:update": { data: null, error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 2, error: null },
      [`rpc:${SYNC}`]: [
        { data: { picked: 200, written: 200 }, error: null },
        { data: { picked: 37, written: 37 }, error: null },
      ],
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "290"), edition("3153", "SNOW", "500")]
    chainState.counts = new Map([[3139, 307]])
    await runFloors()

    const updates = (spy.writes.pinnacle_catalog ?? []).filter((w) => w.method === "update")
    expect(updates.map((u) => u.rows[0])).toEqual([{ total_minted: 307 }])

    // Exactly the render whose count changed — never the one that did not move.
    const calls = syncCalls(spy)
    expect(calls).toHaveLength(2)
    for (const c of calls) expect(c.args).toEqual({ p_render_ids: ["CIND"], p_limit: 200 })

    // Last: the floors are written before the wallet rows are touched.
    const names = spy.rpcCalls.map((c) => c.name)
    expect(names.indexOf(SYNC)).toBeGreaterThan(names.indexOf("pinnacle_catalog_set_floor_asks"))
    expect(names.indexOf("log_pipeline_run")).toBeGreaterThan(names.lastIndexOf(SYNC))

    const log = logOf(spy)
    expect(log.p_ok).toBe(true)
    expect(log.p_extra).toMatchObject({
      minted_raised: 1,
      wmc_mint_changed_renders: 1,
      wmc_mint_synced: 237, // the rows the two UPDATEs wrote, not the rows picked or the renders named
      wmc_mint_sync_calls: 2,
      wmc_mint_sync_complete: true,
      wmc_mint_sync_error: null,
    })
  })

  it("a run that changed no count never calls the sync, and says nothing was due (null, not true)", async () => {
    const spy = install({
      pinnacle_catalog: { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 307 }], error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "307")]
    chainState.counts = new Map([[3139, 307]])
    await runFloors()

    expect(syncCalls(spy)).toHaveLength(0)
    const log = logOf(spy)
    expect(log.p_ok).toBe(true)
    expect(log.p_extra).toMatchObject({ wmc_mint_changed_renders: 0, wmc_mint_synced: 0, wmc_mint_sync_calls: 0, wmc_mint_sync_complete: null })
  })

  it("⚠ a FULL run syncs a count its own upsert moved, though Phase 1a raised nothing", async () => {
    // Before the upsert the catalog held 276. The upsert writes Atlas's 307, the chain agrees, so there is no
    // "raise" to make — and a sync keyed on the raise list alone would leave the wallet rows at 276.
    const spy = install({
      pinnacle_catalog: [
        { data: null, error: null, count: 4 }, // limited_edition = true rows for "Limited Release"
        { data: null, error: null, count: 0 }, // limited_edition = false rows
        { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 276 }], error: null }, // the before-picture
        { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 307 }], error: null }, // after the upsert
      ],
      "pinnacle_catalog:upsert": { data: null, error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      "rpc:pinnacle_minted_renders_missing_from_catalog": { data: { missing_renders: 0, missing_pins: 0, missing_recent_renders: 0, sample: [] }, error: null },
      [`rpc:${SYNC}`]: { data: { picked: 116, written: 116 }, error: null },
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "307")]
    chainState.counts = new Map([[3139, 307]])
    await route.POST(adminReq(FULL, { authorization: "Bearer admin-token" }))
    await runDeferred()

    expect((spy.writes.pinnacle_catalog ?? []).filter((w) => w.method === "update")).toHaveLength(0)
    expect(syncCalls(spy).map((c) => c.args)).toEqual([{ p_render_ids: ["CIND"], p_limit: 200 }])
    const log = logOf(spy)
    expect(log.p_ok).toBe(true)
    expect(log.p_extra).toMatchObject({ minted_raised: 0, wmc_mint_changed_renders: 1, wmc_mint_synced: 116, wmc_mint_sync_complete: true })
  })

  it("⚠ a raise whose catalog write FAILED is not synced as if it had landed", async () => {
    const spy = install({
      pinnacle_catalog: { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 276 }], error: null },
      "pinnacle_catalog:update": { data: null, error: { message: "canceling statement due to statement timeout" } },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      [`rpc:${SYNC}`]: { data: { picked: 5, written: 5 }, error: null },
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "307")]
    await runFloors()

    expect(syncCalls(spy)).toHaveLength(0)
    const log = logOf(spy)
    expect(log.p_ok).toBe(false)
    expect(String(log.p_error)).toMatch(/total_minted update CIND/)
    expect(log.p_extra).toMatchObject({ minted_raised: 0, wmc_mint_changed_renders: 0, wmc_mint_sync_complete: null })
  })

  it("⚠ a sync that errors part-way fails the run and reports the rows it DID write, not a finished sync", async () => {
    const spy = install({
      pinnacle_catalog: { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 276 }], error: null },
      "pinnacle_catalog:update": { data: null, error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      [`rpc:${SYNC}`]: [
        { data: { picked: 200, written: 200 }, error: null },
        { data: null, error: { message: "canceling statement due to statement timeout" } },
      ],
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "307")]
    await runFloors()

    expect(syncCalls(spy)).toHaveLength(2) // it stops at the error; it does not retry into the deadline
    const log = logOf(spy)
    expect(log.p_ok).toBe(false)
    expect(String(log.p_error)).toBe(
      "wmc mint sync: canceling statement due to statement timeout — 200 row(s) written for 1 render(s); the rest wait for their drift slot",
    )
    expect(log.p_extra).toMatchObject({
      wmc_mint_synced: 200,
      wmc_mint_sync_complete: false,
      wmc_mint_sync_error: "canceling statement due to statement timeout",
    })
    // The floors this run read are still written: the sync runs after them and cannot take them down with it.
    expect(spy.rpcCalls.some((c) => c.name === "pinnacle_catalog_set_floor_asks")).toBe(true)
  })

  it("⚠ an answer with no row counts is a failed sync, never zero rows behind", async () => {
    const spy = install({
      pinnacle_catalog: { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 276 }], error: null },
      "pinnacle_catalog:update": { data: null, error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      [`rpc:${SYNC}`]: { data: null, error: null },
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "307")]
    await runFloors()

    expect(syncCalls(spy)).toHaveLength(1)
    const log = logOf(spy)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra).toMatchObject({ wmc_mint_synced: 0, wmc_mint_sync_complete: false, wmc_mint_sync_error: "the sync returned no row counts" })
  })

  it("a full page picked with nothing written stops at once instead of spinning to the deadline", async () => {
    const spy = install({
      pinnacle_catalog: { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 276 }], error: null },
      "pinnacle_catalog:update": { data: null, error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      [`rpc:${SYNC}`]: { data: { picked: 200, written: 0 }, error: null },
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    atlasState.editions = [edition("3139", "CIND", "307")]
    await runFloors()

    expect(syncCalls(spy)).toHaveLength(1)
    const log = logOf(spy)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra).toMatchObject({ wmc_mint_sync_complete: false, wmc_mint_sync_error: "200 rows picked and none written" })
  })

  it("no call starts after the deadline: the run stops, says how far it got, and is not ok", async () => {
    let clock = 1_800_000_000_000
    vi.spyOn(Date, "now").mockImplementation(() => clock)
    const spy = install({
      pinnacle_catalog: { data: [{ render_id: "CIND", edition_id: "3139", total_minted: 276 }], error: null },
      "pinnacle_catalog:update": { data: null, error: null },
      "rpc:pinnacle_catalog_set_floor_asks": { data: 1, error: null },
      [`rpc:${SYNC}`]: { data: { picked: 200, written: 200 }, error: null }, // always "call again"
      "rpc:log_pipeline_run": { data: null, error: null },
    })
    // Each sync call takes 100 s of the run's clock.
    const fixture = spy.fixture as { rpc: (name: string, args?: Record<string, unknown>) => Promise<unknown> }
    const baseRpc = fixture.rpc
    fixture.rpc = async (name, args) => {
      if (name === SYNC) clock += 100_000
      return baseRpc(name, args)
    }
    atlasState.editions = [edition("3139", "CIND", "307")]
    await runFloors()

    // 0 s → call 1 (100 s) → call 2 (200 s) → call 3 (300 s) → past 230 s: stop.
    expect(syncCalls(spy)).toHaveLength(3)
    const log = logOf(spy)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra).toMatchObject({ wmc_mint_synced: 600, wmc_mint_sync_complete: false, wmc_mint_sync_error: "stopped at the 230 s deadline" })
  })
})
