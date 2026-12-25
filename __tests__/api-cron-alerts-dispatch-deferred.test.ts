import { describe, it, expect, beforeEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// Deep drive of /api/cron/alerts-dispatch's DEFERRED body — the work that runs
// inside after(), which the sibling api-cron-alerts-dispatch.test.ts stubs to a
// no-op (it only pins the auth guard + immediate 202 ack). This file captures the
// after() callback and runs it, then reads the log_pipeline_run RPC call to assert
// every classification leg the dispatcher can take:
//   - both dispatchers succeed         -> ok:true,  error:null, rows = deal+fmv
//   - a dispatcher returns { error }    -> ok:false, error prefixed "deal:"/"fmv:"
//   - a dispatcher THROWS               -> ok:false, error "... threw: <msg>"
//   - both fail                         -> both messages concatenated with "; "
//   - log_pipeline_run itself throws    -> swallowed (the callback never rejects)
// These are exactly the silent-failure paths of the alert pipeline: if the
// dispatcher errors but the run is logged ok:true (or the callback crashes before
// logging), a real missed-page never surfaces in pipeline_runs.

let capturedAfter: null | (() => Promise<void>) = null
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => Promise<void>) => { capturedAfter = fn } }
})

const dealMock = vi.hoisted(() => vi.fn())
const fmvMock = vi.hoisted(() => vi.fn())
const walletMock = vi.hoisted(() => vi.fn())
const squadMock = vi.hoisted(() => vi.fn())
const listingMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/alerts", () => ({
  dispatchDueDealAlerts: dealMock,
  dispatchTriggeredFmvAlerts: fmvMock,
  dispatchWalletMoveAlerts: walletMock,
  dispatchMflSquadAlerts: squadMock,
  dispatchMflListingAlerts: listingMock,
  getOwnerChannelTargets: async () => [],
}))

// 2026-11-02: the pack-chase leg (lib/packs/chase-alerts.ts). Stubbed to a quiet
// pass by default so the deal/fmv cases above keep measuring only their legs.
const QUIET_CHASE = { watches_scanned: 0, fired: 0, rearmed: 0, unknown: 0, no_channel: 0, deliveries_written: 0, enqueue_error: null, state_error: null }
const chaseMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/packs/chase-alerts", () => ({ runPackChaseDispatch: chaseMock }))

const rpcMock = vi.hoisted(() =>
  // Rest params + `any` payload: a zero-arg vi.fn infers an empty tuple, which
  // makes `rpcMock(...a)` a spread error and `mock.calls[0]?.[1]` an index-out-of
  // -range error (TS2556 / TS2493).
  vi.fn(async (..._a: any[]): Promise<any> => ({ data: null, error: null })),
)
const sb = vi.hoisted(() => ({ rpc: (...a: any[]) => rpcMock(...a) }))
vi.mock("@supabase/supabase-js", () => ({ createClient: () => sb }))

import { POST } from "@/app/api/cron/alerts-dispatch/route"

const url = "https://t/api/cron/alerts-dispatch"

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "tok"
  process.env.CRON_SECRET = "cron"
  capturedAfter = null
  dealMock.mockReset()
  fmvMock.mockReset()
  chaseMock.mockReset()
  chaseMock.mockResolvedValue(QUIET_CHASE)
  // 2026-12-20: the whole-wallet leg, quiet by default so the cases above keep
  // measuring only their own legs.
  walletMock.mockReset()
  walletMock.mockResolvedValue({ scanned: 0, eligible: 0, enqueued: 0, stopped_early: false })
  squadMock.mockReset()
  squadMock.mockResolvedValue({ scanned: 0, eligible: 0, enqueued: 0 })
  listingMock.mockReset()
  listingMock.mockResolvedValue({ scanned: 0, eligible: 0, enqueued: 0 })
  rpcMock.mockReset()
  rpcMock.mockResolvedValue({ data: null, error: null })
})

// Fire the handler (immediate 202), then run the deferred after() body.
async function drive() {
  const res = await POST(makeReq({ url, auth: "Bearer tok" }))
  expect(res.status).toBe(202)
  expect(typeof capturedAfter).toBe("function")
  await capturedAfter!()
  return rpcMock.mock.calls[0]?.[1] // params passed to log_pipeline_run
}

describe("/api/cron/alerts-dispatch — deferred dispatch body", () => {
  it("both dispatchers succeed → logs ok:true, error null, rows = deal+fmv", async () => {
    dealMock.mockResolvedValue({ enqueued: 3 })
    fmvMock.mockResolvedValue({ enqueued: 2 })

    const p = await drive()

    expect(p.p_ok).toBe(true)
    expect(p.p_error).toBeNull()
    expect(p.p_rows_found).toBe(5)
    expect(p.p_rows_written).toBe(5)
    expect(p.p_extra.enqueued_deal).toBe(3)
    expect(p.p_extra.enqueued_fmv).toBe(2)
    expect(typeof p.p_extra.duration_ms).toBe("number")
  })

  it("deal dispatcher returns { error } → ok:false, error prefixed 'deal:', still counts fmv", async () => {
    dealMock.mockResolvedValue({ error: "deal pool timeout" })
    fmvMock.mockResolvedValue({ enqueued: 4 })

    const p = await drive()

    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("deal: deal pool timeout")
    expect(p.p_rows_found).toBe(4) // deal enqueued stays 0
    expect(p.p_extra.enqueued_deal).toBe(0)
    expect(p.p_extra.enqueued_fmv).toBe(4)
  })

  it("deal dispatcher THROWS → ok:false, error 'deal threw: <msg>'", async () => {
    dealMock.mockRejectedValue(new Error("connection reset"))
    fmvMock.mockResolvedValue({ enqueued: 1 })

    const p = await drive()

    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("deal threw: connection reset")
    expect(p.p_extra.enqueued_fmv).toBe(1)
  })

  it("fmv dispatcher returns { error } → ok:false, error prefixed 'fmv:'", async () => {
    dealMock.mockResolvedValue({ enqueued: 2 })
    fmvMock.mockResolvedValue({ error: "fmv rpc 500" })

    const p = await drive()

    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("fmv: fmv rpc 500")
    expect(p.p_rows_found).toBe(2) // deal counted, fmv 0
  })

  it("both fail (deal error + fmv throw) → both messages joined with '; '", async () => {
    dealMock.mockResolvedValue({ error: "d1" })
    fmvMock.mockRejectedValue(new Error("f2"))

    const p = await drive()

    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("deal: d1; fmv threw: f2")
    expect(p.p_rows_found).toBe(0)
  })

  it("missing enqueued fields default to 0 (nullish coalesce)", async () => {
    dealMock.mockResolvedValue({}) // no enqueued
    fmvMock.mockResolvedValue({}) // no enqueued

    const p = await drive()

    expect(p.p_ok).toBe(true)
    expect(p.p_rows_found).toBe(0)
    expect(p.p_extra.enqueued_deal).toBe(0)
    expect(p.p_extra.enqueued_fmv).toBe(0)
  })

  // ── The pool sizes are the DENOMINATOR for the unconfirmed counts ─────────
  // `unconfirmed_serial: 0` over an EMPTY serial pool and over a pool the gate
  // fully admitted read identically without the size beside it (inbox
  // 2026-09-23T0155Z needed a hand query against the board to tell them apart).
  it("logs each pool's size beside its unconfirmed count, keeping a REPORTED 0", async () => {
    dealMock.mockResolvedValue({
      subscriptions_scanned: 2,
      enqueued: 0,
      serial_enqueued: 0,
      deal_pool_size: 140,
      price_pool_size: 13160,
      serial_pool_size: 17,
      deal_pool_unconfirmed: 64,
      price_pool_unconfirmed: 2480,
      serial_pool_unconfirmed: 0,
      exact_serial_enqueued: 3,
    })
    fmvMock.mockResolvedValue({ enqueued: 0 })

    const p = await drive()

    expect(p.p_extra).toMatchObject({
      subscriptions_scanned: 2,
      enqueued_serial: 0,
      enqueued_exact_serial: 3,
      pool_deal: 140,
      pool_price: 13160,
      pool_serial: 17,
      unconfirmed_deal: 64,
      unconfirmed_price: 2480,
      unconfirmed_serial: 0,
    })
  })

  it("a verdict key the RPC did NOT return is OMITTED, never logged as a measured 0", async () => {
    // An older RPC body with no pool sizes and no serial count.
    dealMock.mockResolvedValue({ enqueued: 1, deal_pool_unconfirmed: 5, price_pool_unconfirmed: 7 })
    fmvMock.mockResolvedValue({ enqueued: 0 })

    const p = await drive()

    expect(p.p_extra.unconfirmed_deal).toBe(5)
    expect(p.p_extra.unconfirmed_price).toBe(7)
    for (const k of ["unconfirmed_serial", "pool_deal", "pool_price", "pool_serial", "subscriptions_scanned", "enqueued_exact_serial"]) {
      expect(p.p_extra).not.toHaveProperty(k)
    }
  })

  it("a failed deal dispatch carries NO verdict keys at all", async () => {
    dealMock.mockResolvedValue({ error: "timeout" })
    fmvMock.mockResolvedValue({ enqueued: 0 })

    const p = await drive()

    for (const k of ["unconfirmed_deal", "pool_price", "pool_serial", "deal_skipped"]) {
      expect(p.p_extra).not.toHaveProperty(k)
    }
  })

  // 2026-10-14: per-edition FMV alerts fire on transition; the run row carries
  // the FMV verdict so "suppressed, unchanged" is distinguishable from "nothing due".
  it("the FMV verdict (scanned / suppressed_unchanged / rearmed) reaches the run row; a failed FMV call carries none", async () => {
    dealMock.mockResolvedValue({ enqueued: 0 })
    fmvMock.mockResolvedValue({ scanned: 3, eligible: 450, enqueued: 1, suppressed_unchanged: 2, rearmed: 1 })
    const p = await drive()
    // 2026-11-14: + fmv_eligible — the rotating scan's backlog (450 eligible, 3 scanned).
    expect(p.p_extra).toMatchObject({ fmv_scanned: 3, fmv_eligible: 450, fmv_suppressed_unchanged: 2, fmv_rearmed: 1, enqueued_fmv: 1 })

    rpcMock.mockClear()
    fmvMock.mockResolvedValue({ error: "timeout" })
    const q = await drive()
    for (const k of ["fmv_scanned", "fmv_eligible", "fmv_suppressed_unchanged", "fmv_rearmed"]) {
      expect(q.p_extra).not.toHaveProperty(k)
    }
  })

  it("the RPC's no-subscriptions early return is labelled, so its zero pools read as NOT BUILT", async () => {
    dealMock.mockResolvedValue({
      subscriptions_scanned: 0, enqueued: 0, deal_pool_size: 0, price_pool_size: 0, serial_pool_size: 0,
      skipped: "no_active_subscriptions",
    })
    fmvMock.mockResolvedValue({ enqueued: 0 })

    const p = await drive()

    expect(p.p_extra.deal_skipped).toBe("no_active_subscriptions")
  })

  it("log_pipeline_run RESOLVING with { error } is surfaced, not dropped", async () => {
    dealMock.mockResolvedValue({ enqueued: 1 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    rpcMock.mockResolvedValue({ data: null, error: { message: "permission denied for function log_pipeline_run" } })
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})

    try {
      await drive()
      expect(spy.mock.calls.flat().join(" ")).toMatch(/log_pipeline_run error: permission denied/)
    } finally {
      spy.mockRestore()
    }
  })

  it("log_pipeline_run throwing is swallowed — the deferred callback never rejects", async () => {
    dealMock.mockResolvedValue({ enqueued: 1 })
    fmvMock.mockResolvedValue({ enqueued: 1 })
    rpcMock.mockRejectedValue(new Error("log write failed"))

    const res = await POST(makeReq({ url, auth: "Bearer tok" }))
    expect(res.status).toBe(202)
    // The callback must resolve despite the logging RPC throwing (caught + console.log'd).
    await expect(capturedAfter!()).resolves.toBeUndefined()
  })

  it("the chase leg's written deliveries count toward rows and its verdict reaches the run row", async () => {
    dealMock.mockResolvedValue({ enqueued: 1 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    chaseMock.mockResolvedValue({ ...QUIET_CHASE, watches_scanned: 4, fired: 1, rearmed: 1, unknown: 1, no_channel: 1, deliveries_written: 2 })
    const p = await drive()
    expect(p.p_ok).toBe(true)
    expect(p.p_rows_written).toBe(3)
    expect(p.p_extra).toMatchObject({ chase_watches_scanned: 4, chase_fired: 1, chase_rearmed: 1, chase_unknown: 1, chase_no_channel: 1, enqueued_chase: 2 })
  })

  it("a chase enqueue error fails the run, named", async () => {
    dealMock.mockResolvedValue({ enqueued: 0 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    chaseMock.mockResolvedValue({ ...QUIET_CHASE, enqueue_error: "insert failed" })
    const p = await drive()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("chase: insert failed")
  })

  it("a chase leg that throws fails the run and carries no chase keys", async () => {
    dealMock.mockResolvedValue({ enqueued: 0 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    chaseMock.mockRejectedValue(new Error("pack_chase_watches: boom"))
    const p = await drive()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("chase threw: pack_chase_watches: boom")
    expect(p.p_extra).not.toHaveProperty("chase_watches_scanned")
  })

  // ── Whole-wallet leg (2026-12-20) ─────────────────────────────────────────────
  it("wallet leg: its enqueued rows count, and its verdict keys are logged under wallet_*", async () => {
    dealMock.mockResolvedValue({ enqueued: 1 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    walletMock.mockResolvedValue({ scanned: 3, eligible: 5, seeded: 1, quiet: 1, fired: 1, enqueued: 2, no_channel: 0, empty_wallet: 0, stopped_early: true })
    const p = await drive()
    expect(p.p_ok).toBe(true)
    expect(p.p_rows_written).toBe(3)
    expect(p.p_extra).toMatchObject({ enqueued_wallet: 2, wallet_scanned: 3, wallet_eligible: 5, wallet_fired: 1, wallet_stopped_early: true })
  })

  it("wallet leg returning { error } fails the run and says so; deal/fmv still logged", async () => {
    dealMock.mockResolvedValue({ enqueued: 1 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    walletMock.mockResolvedValue({ error: "canceling statement due to statement timeout" })
    const p = await drive()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toContain("wallet: canceling statement")
    // An unanswered leg carries NO wallet keys rather than zeros.
    expect(p.p_extra).not.toHaveProperty("enqueued_wallet")
    expect(p.p_extra).not.toHaveProperty("wallet_scanned")
  })

  it("wallet leg throwing fails the run with 'wallet threw'", async () => {
    dealMock.mockResolvedValue({ enqueued: 0 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    walletMock.mockRejectedValue(new Error("boom"))
    const p = await drive()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toContain("wallet threw: boom")
  })

  // ── MFL squad leg (2026-12-24) ────────────────────────────────────────────────
  it("squad leg: its rows count, its verdict is logged under squad_*, and 'settling' is kept", async () => {
    dealMock.mockResolvedValue({ enqueued: 1 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    squadMock.mockResolvedValue({ scanned: 4, eligible: 4, quiet: 1, fired: 1, enqueued: 2, no_channel: 1, no_squad: 0, stale_squad: 1, stopped_early: false, changes_through: "x" })
    const p = await drive()
    expect(p.p_ok).toBe(true)
    expect(p.p_rows_written).toBe(3)
    expect(p.p_extra).toMatchObject({ enqueued_squad: 2, squad_scanned: 4, squad_fired: 1, squad_no_channel: 1, squad_stale_squad: 1, squad_stopped_early: false })
    squadMock.mockResolvedValue({ scanned: 0, eligible: 0, enqueued: 0, skipped: "settling" })
    rpcMock.mockClear()
    expect((await drive()).p_extra).toMatchObject({ squad_skipped: "settling" })
  })

  it("listing leg: counts, verdict under listing_*, a stale read is named, a failure fails the run", async () => {
    dealMock.mockResolvedValue({ enqueued: 0 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    listingMock.mockResolvedValue({ scanned: 2, eligible: 2, quiet: 1, fired: 1, enqueued: 3, no_channel: 0, stopped_early: false })
    const p = await drive()
    expect(p.p_rows_written).toBe(3)
    expect(p.p_extra).toMatchObject({ enqueued_listing: 3, listing_scanned: 2, listing_fired: 1 })
    rpcMock.mockClear()
    listingMock.mockResolvedValue({ scanned: 0, eligible: 0, enqueued: 0, skipped: "stale_listings" })
    expect((await drive()).p_extra).toMatchObject({ listing_skipped: "stale_listings" })
    rpcMock.mockClear()
    listingMock.mockResolvedValue({ error: "timeout" })
    const f = await drive()
    expect(f.p_ok).toBe(false)
    expect(f.p_error).toContain("listing: timeout")
    expect(f.p_extra).not.toHaveProperty("enqueued_listing")
  })

  it("squad leg failing (returned or thrown) fails the run and carries no squad key", async () => {
    dealMock.mockResolvedValue({ enqueued: 0 })
    fmvMock.mockResolvedValue({ enqueued: 0 })
    squadMock.mockResolvedValue({ error: "timeout" })
    const p = await drive()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toContain("squad: timeout")
    expect(p.p_extra).not.toHaveProperty("enqueued_squad")
    squadMock.mockRejectedValue(new Error("boom"))
    rpcMock.mockClear()
    expect((await drive()).p_error).toContain("squad threw: boom")
  })
})
