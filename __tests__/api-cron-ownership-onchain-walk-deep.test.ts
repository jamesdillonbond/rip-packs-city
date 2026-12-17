import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeInstrumentedSupabaseFixture,
  type RecordedRpcCall,
} from "./helpers/route-harness"

// Deep-drive of POST/GET /api/cron/ownership-onchain-walk — Pipeline B, the
// on-chain VERIFICATION walk for the TopShot ownership index. Work runs in
// after(): for each stale-verified wallet it reads the wallet's held moment IDs
// via fcl (mocked) and re-stamps every still-held Dune-attributed row as
// source='onchain_walk'; rows no longer held are counted `vanished` (untouched).
// Pinned:
//   - happy walk: exact topshot_ownership upsert row (source onchain_walk, fresh
//     observed_at, onConflict nft_id), confirmed vs vanished split, and the
//     log_pipeline_run accounting (rows_found=confirmed+vanished, written=confirmed,
//     skipped=vanished);
//   - an fcl error on a wallet -> wallet_errors (not walked, no select);
//   - a per-wallet select error -> wallet_errors (walked, no confirm);
//   - an upsert error -> ok=false 'upsert:' log;
//   - the stale-wallets RPC error -> ok=false 'stale-wallets:' log;
//   - the 401 auth guard defers nothing.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
  heldByWallet: {} as Record<string, string[] | "throw" | "throw1110">,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@/lib/chains/flow/flow", () => ({
  default: {
    query: async ({ args }: { args: (arg: (v: unknown, t: unknown) => unknown) => unknown[] }) => {
      // The route's args builder is (arg)=>[arg(wallet, t.Address)] — capture the wallet.
      const captured = args((v: unknown) => v)
      const wallet = String(captured[0])
      const held = state.heldByWallet[wallet]
      if (held === "throw") throw new Error("fcl query failed")
      if (held === "throw1110") throw new Error("Invalid Flow argument: [Error Code: 1110] computation limit exceeded (used: 100001, limit: 100000)")
      return held ?? []
    },
  },
}))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy(
    {},
    { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] },
  ),
}))

process.env.INGEST_SECRET_TOKEN = "walk-ingest"
process.env.CRON_SECRET = "walk-cron"
const { POST, GET } = await import("@/app/api/cron/ownership-onchain-walk/route")

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures, opts: { failWrites?: string[] } = {}) {
  const spy = makeInstrumentedSupabaseFixture(fixtures, opts)
  state.sb = spy.fixture
  return spy
}

function req(headers?: Record<string, string>): NextRequest {
  return new NextRequest("https://t/api/cron/ownership-onchain-walk", {
    method: "POST",
    headers: new Headers(headers ?? { authorization: "Bearer walk-ingest" }),
  })
}

async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  for (const cb of cbs) await cb()
}

function logRun(rpcCalls: RecordedRpcCall[]) {
  return rpcCalls.filter((c) => c.name === "log_pipeline_run").at(-1)?.args
}

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "walk-ingest"
  process.env.CRON_SECRET = "walk-cron"
  state.afterCbs.length = 0
  state.heldByWallet = {}
})

describe("ownership-onchain-walk — auth", () => {
  it("401s with a wrong token and defers nothing", async () => {
    install({})
    const res = await POST(req({ authorization: "Bearer nope" }))
    expect(res.status).toBe(401)
    expect(state.afterCbs).toHaveLength(0)
  })
})

describe("ownership-onchain-walk — verification walk", () => {
  it("re-stamps still-held rows (confirmed), counts vanished, upserts onConflict nft_id, logs the split", async () => {
    const W = "0xwallet0000000001"
    state.heldByWallet = { [W]: ["100", "200"] } // holds 100 & 200, not 300
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: [
        // per-wallet select
        {
          data: [
            { nft_id: "100", edition_external_id: "3:45", serial_number: 12 },
            { nft_id: "300", edition_external_id: "9:90", serial_number: 7 }, // no longer held -> vanished
          ],
          error: null,
        },
        // upsert
        { data: null, error: null },
      ],
    })

    const res = await POST(req())
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ ok: true, accepted: true, pipeline: "ownership-onchain-walk" })
    await runDeferred()

    const upserts = (spy.writes.topshot_ownership ?? []).filter((w) => w.method === "upsert")
    const rows = upserts.flatMap((w) => w.rows)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      nft_id: "100",
      edition_external_id: "3:45",
      owner_address: W,
      serial_number: 12,
      source: "onchain_walk",
    })
    expect(typeof rows[0].observed_at).toBe("string")

    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({
      p_pipeline: "ownership-onchain-walk",
      p_rows_found: 2, // confirmed + vanished
      p_rows_written: 1, // confirmed
      p_rows_skipped: 1, // vanished
      p_ok: true,
    })
    expect(log?.p_extra).toMatchObject({ wallets_walked: 1, confirmed: 1, vanished: 1, wallet_errors: 0, budget_hit: false })
  })

  it("an fcl error on the wallet counts wallet_errors and skips its select", async () => {
    const W = "0xwallet0000000002"
    state.heldByWallet = { [W]: "throw" }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: { data: [], error: null },
    })

    await POST(req())
    await runDeferred()

    expect(spy.writes.topshot_ownership ?? []).toHaveLength(0)
    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0, p_rows_written: 0 })
    expect(log?.p_extra).toMatchObject({ wallets_walked: 0, wallet_errors: 1, confirmed: 0 })
    // 2026-11-22: the count alone read 2 on every run for days with nothing naming the wallets.
    const samples = (log?.p_extra as Record<string, unknown>).wallet_error_samples as Array<Record<string, string>>
    expect(samples).toHaveLength(1)
    expect(samples[0]).toMatchObject({ wallet: W, stage: "chain" })
    expect(samples[0].error.length).toBeGreaterThan(0)
  })

  it("a per-wallet select error counts wallet_errors (walked, but no confirm)", async () => {
    const W = "0xwallet0000000003"
    state.heldByWallet = { [W]: ["500"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: { data: null, error: { message: "select denied" } },
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_extra).toMatchObject({ wallets_walked: 1, wallet_errors: 1, confirmed: 0, vanished: 0 })
    expect((log?.p_extra as Record<string, unknown>).wallet_error_samples).toEqual([
      { wallet: W, stage: "ownership-read", error: "select denied" },
    ])
    // 2026-11-22 (20261123000937): p_walked ranks the scheduler, so a wallet whose ownership read failed is
    // NOT stamped as walked — it stays at the head and is retried next run.
    const stamped = spy.rpcCalls
      .filter((c) => c.name === "topshot_index_walk_holdings")
      .flatMap((c) => ((c.args as { p_walked?: string[] } | undefined)?.p_walked ?? []))
    expect(stamped).not.toContain(W)
  })

  it("an upsert error flips ok=false with an 'upsert:' error", async () => {
    const W = "0xwallet0000000004"
    state.heldByWallet = { [W]: ["600"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: [
        { data: [{ nft_id: "600", edition_external_id: "1:1", serial_number: 1 }], error: null }, // select
        { data: null, error: { message: "conflict target missing" } }, // upsert
      ],
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("upsert:")
    // The chain confirmed the row, but it did not LAND — never reported as written
    // (2026-09-26: rows_written used to be the buffered `confirmed` count).
    expect(log?.p_rows_written).toBe(0)
    const extra = log?.p_extra as { confirmed?: number; written?: number } | undefined
    expect(extra?.confirmed).toBe(1)
    expect(extra?.written).toBe(0)
  })

  it("a stale-wallets RPC error flips ok=false with a 'stale-wallets:' error", async () => {
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: null, error: { message: "rpc down" } },
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("stale-wallets:")
  })

  // Regression pins for the 2026-08-15/16 outage: two consecutive daily ticks died
  // at ~72s with "Timed out acquiring connection from connection pool" on the
  // get_stale_ownership_wallets call, walking ZERO wallets and never touching the
  // route's own 720s budget. The gating read now goes through rpcWithRetry with a
  // batch-sized backoff (not the page-render default).
  //
  // Both directions matter. Retrying too EAGERLY is its own defect — a genuine
  // logic error must still fail fast instead of stalling a cron for five minutes —
  // so the non-transient case is pinned right alongside the transient one.
  it("retries a pool-acquire timeout on the gating read and recovers (wallets still get walked)", async () => {
    vi.useFakeTimers()
    try {
      const W = "0xwallet0000000002"
      state.heldByWallet = { [W]: ["100"] }
      const spy = install({
        "rpc:get_stale_ownership_wallets": [
          // Attempt 1 — the exact shape observed in prod on 08-15 and 08-16.
          {
            data: null,
            error: { message: "Timed out acquiring connection from connection pool." },
          },
          // Attempt 2 — the pool frees up.
          { data: [{ owner_address: W }], error: null },
        ],
        topshot_ownership: [
          { data: [{ nft_id: "100", edition_external_id: "3:45", serial_number: 12 }], error: null },
          { data: null, error: null },
        ],
      })

      await POST(req())
      const drained = runDeferred()
      // Drive the 20s backoff without sleeping for real.
      await vi.runAllTimersAsync()
      await drained

      const staleCalls = spy.rpcCalls.filter((c) => c.name === "get_stale_ownership_wallets")
      expect(staleCalls).toHaveLength(2) // retried, not fatal on the first error

      const log = logRun(spy.rpcCalls)
      expect(log?.p_ok).toBe(true)
      // The whole point: the run recovered and did real work rather than logging
      // wallets_walked: 0 like the two failed prod ticks.
      expect(Number((log?.p_extra as Record<string, unknown>)?.wallets_walked)).toBe(1)
      expect(String(log?.p_error ?? "")).not.toContain("stale-wallets:")
    } finally {
      vi.useRealTimers()
    }
  })

  it("does NOT retry a non-transient gating-read error — it still fails fast", async () => {
    const spy = install({
      "rpc:get_stale_ownership_wallets": [
        { data: null, error: { message: "relation does not exist" } },
        { data: [{ owner_address: "0xshould_never_be_reached" }], error: null },
      ],
    })

    await POST(req())
    await runDeferred()

    const staleCalls = spy.rpcCalls.filter((c) => c.name === "get_stale_ownership_wallets")
    expect(staleCalls).toHaveLength(1)
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("stale-wallets:")
  })

  it("GET alias reaches the same 202 accept when authed", async () => {
    install({ "rpc:get_stale_ownership_wallets": { data: [], error: null } })
    const res = await GET(req({ authorization: "Bearer walk-cron" }))
    expect(res.status).toBe(202)
    await runDeferred()
  })
})

describe("ownership-onchain-walk — a whale's rows page past PostgREST's 1000-row cap", () => {
  // 🚨 THE OLD JUSTIFICATION WAS AN AVERAGE USED AS A BOUND. The comment read
  // "avg ~23/wallet, well under PostgREST's 1000-row cap" — but an average says
  // nothing about the tail, and the tail is exactly who a verification walk
  // exists for. Measured live 2026-09-02: 270,424 rows over 7,903 owners
  // (avg 34), MAX **26,737**, and **21 owners hold more than 1,000**. For each of
  // those the read returned 1,000 rows with no error and no short page, so the
  // walk confirmed a fraction of their holdings and left the rest looking
  // unconfirmed — on the pipeline whose entire job is confirming ownership.

  const PAGE = 1000
  const row = (id: string) => ({ nft_id: id, edition_external_id: "1:1", serial_number: 1 })
  /** A full page of ids, zero-padded so nft_id sorts as the cursor expects. */
  const fullPage = () => Array.from({ length: PAGE }, (_, i) => row(`a${String(i).padStart(6, "0")}`))

  it("confirms a moment that only appears on the SECOND page", async () => {
    const W = "0xwhale000000001"
    const late = "z999999"
    state.heldByWallet = { [W]: [...fullPage().map((r) => r.nft_id), late] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: [
        { data: fullPage(), error: null },
        { data: [row(late)], error: null },
        { data: null, error: null }, // upsert
      ],
    })
    await POST(req())
    await runDeferred()

    const ids = (spy.writes.topshot_ownership ?? [])
      .filter((w) => w.method === "upsert")
      .flatMap((w) => w.rows)
      .map((r) => r.nft_id)
    expect(ids).toContain(late)
    expect(ids).toHaveLength(PAGE + 1)
  })

  it("NO-CHANGE CONTROL: a SHORT first page stops after one read", async () => {
    const W = "0xsmall000000001"
    state.heldByWallet = { [W]: ["100", "should-not-appear"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: [
        { data: [row("100")], error: null },
        // Consumed only if the loop wrongly asks for a second page.
        { data: [row("should-not-appear")], error: null },
        { data: null, error: null },
      ],
    })
    await POST(req())
    await runDeferred()

    const ids = (spy.writes.topshot_ownership ?? [])
      .filter((w) => w.method === "upsert")
      .flatMap((w) => w.rows)
      .map((r) => r.nft_id)
    expect(ids).toEqual(["100"])
  })

  it("terminates when the cursor cannot advance, instead of walking to MAX_PAGES", async () => {
    // The pathological case the no-progress guard exists for: an upstream that
    // keeps returning the same full page. Without the guard the loop runs to its
    // page ceiling and accumulates 100x the rows — slow, and the confirmed count
    // becomes nonsense rather than merely incomplete.
    const W = "0xwhale000000003"
    const page = fullPage()
    state.heldByWallet = { [W]: page.map((r) => r.nft_id) }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      // A single-entry sequence repeats its last payload on every read.
      topshot_ownership: [{ data: page, error: null }],
    })
    await POST(req())
    await runDeferred()

    const rows = (spy.writes.topshot_ownership ?? [])
      .filter((w) => w.method === "upsert")
      .flatMap((w) => w.rows)
    // Two reads at most: the first page, then the repeat that proves no progress.
    expect(rows.length).toBeLessThanOrEqual(2 * PAGE)
  })

  it("a page error mid-walk counts the wallet as an ERROR rather than confirming a partial set", async () => {
    // ⛔ Confirming half a whale's holdings and reporting the rest vanished would
    // be worse than skipping the wallet: `vanished` feeds the index's own view of
    // who still holds what.
    const W = "0xwhale000000002"
    state.heldByWallet = { [W]: fullPage().map((r) => r.nft_id) }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: [
        { data: fullPage(), error: null },
        { data: null, error: { message: "canceling statement due to statement timeout" } },
        { data: null, error: null },
      ],
    })
    await POST(req())
    await runDeferred()

    expect((spy.writes.topshot_ownership ?? []).filter((w) => w.method === "upsert")).toHaveLength(0)
    const log = logRun(spy.rpcCalls)
    expect((log?.p_extra as Record<string, unknown>)?.wallet_errors).toBe(1)
  })
})

// 2026-10-15: a row the walk did NOT find is flagged (walk_missed_at) through
// mark_topshot_ownership_walk_missed, so holdings boards stop crediting a moment
// the holder traded in, sold or moved. Fail OPEN on every unclean read.
describe("ownership-onchain-walk — flags what the walk did not find", () => {
  function markCalls(rpcCalls: RecordedRpcCall[]) {
    return rpcCalls.filter((c) => c.name === "mark_topshot_ownership_walk_missed")
  }

  it("flags exactly the vanished (owner, nft) pairs, stamped with the walk time, after the confirmations land", async () => {
    const W = "0xwallet00000000f1"
    state.heldByWallet = { [W]: ["100"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:mark_topshot_ownership_walk_missed": { data: 2, error: null },
      topshot_ownership: [
        {
          data: [
            { nft_id: "100", edition_external_id: "3:45", serial_number: 1 },
            { nft_id: "300", edition_external_id: "9:90", serial_number: 7 },
            { nft_id: "301", edition_external_id: "9:90", serial_number: 8 },
          ],
          error: null,
        },
        { data: null, error: null },
      ],
    })

    await POST(req())
    await runDeferred()

    const calls = markCalls(spy.rpcCalls)
    expect(calls).toHaveLength(1)
    expect(calls[0].args).toMatchObject({ p_owners: [W, W], p_nft_ids: ["300", "301"] })
    // the flag time is the same instant the confirmed rows were re-stamped with
    const upserted = (spy.writes.topshot_ownership ?? []).flatMap((w) => w.rows)
    expect(calls[0].args?.p_walk_at).toBe(upserted[0].observed_at)
    // the call happens AFTER the confirmation log order: mark precedes the final log
    const names = spy.rpcCalls.map((c) => c.name)
    expect(names.indexOf("mark_topshot_ownership_walk_missed")).toBeLessThan(names.lastIndexOf("log_pipeline_run"))
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true)
    expect(log?.p_extra).toMatchObject({ vanished: 2, marked_missed: 2, mark_error: null })
  })

  it("an EMPTY id set flags nothing (a missing collection capability also reads as [])", async () => {
    const W = "0xwallet00000000f2"
    state.heldByWallet = { [W]: [] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: { data: [{ nft_id: "700", edition_external_id: "1:1", serial_number: 1 }], error: null },
    })

    await POST(req())
    await runDeferred()

    expect(markCalls(spy.rpcCalls)).toHaveLength(0)
    expect(logRun(spy.rpcCalls)?.p_extra).toMatchObject({ vanished: 1, marked_missed: 0 })
  })

  it("a failed confirmation upsert flags nothing (a held row must never be flagged without its re-stamp)", async () => {
    const W = "0xwallet00000000f3"
    state.heldByWallet = { [W]: ["600"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      topshot_ownership: [
        {
          data: [
            { nft_id: "600", edition_external_id: "1:1", serial_number: 1 },
            { nft_id: "601", edition_external_id: "1:1", serial_number: 2 },
          ],
          error: null,
        },
        { data: null, error: { message: "write refused" } },
      ],
    })

    await POST(req())
    await runDeferred()

    expect(markCalls(spy.rpcCalls)).toHaveLength(0)
    expect(logRun(spy.rpcCalls)?.p_ok).toBe(false)
  })

  it("a flag-write error fails the run and names it", async () => {
    const W = "0xwallet00000000f4"
    state.heldByWallet = { [W]: ["100"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:mark_topshot_ownership_walk_missed": { data: null, error: { message: "permission denied" } },
      topshot_ownership: [
        {
          data: [
            { nft_id: "100", edition_external_id: "3:45", serial_number: 1 },
            { nft_id: "300", edition_external_id: "9:90", serial_number: 7 },
          ],
          error: null,
        },
        { data: null, error: null },
      ],
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("mark-missed:")
    expect(log?.p_extra).toMatchObject({ marked_missed: 0, mark_error: "permission denied" })
  })
})

// 2026-10-15: the walk indexes holdings in sets past the Dune-era index (ids at or
// above get_topshot_index_walk_id_floor) and stamps every wallet it read, so
// candidate wallets (new pack openers / buyers) do not hold the rotation's head.
describe("ownership-onchain-walk — indexes new-set holdings", () => {
  function indexCalls(rpcCalls: RecordedRpcCall[]) {
    return rpcCalls.filter((c) => c.name === "topshot_index_walk_holdings")
  }

  // 2026-11-22: a wallet no single script can enumerate (Cadence 1110) is a permanent property, not an error:
  // counted apart (wallet_errors stays 0) and stamped so the scheduler stops handing it back every run.
  it("a computation-limit wallet is counted as too large, not as an error, and is stamped as walked", async () => {
    const BIG = "0xwallet00000000b1"
    const OK = "0xwallet00000000b2"
    state.heldByWallet = { [BIG]: "throw1110", [OK]: ["100"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: BIG }, { owner_address: OK }], error: null },
      "rpc:get_topshot_index_walk_id_floor": { data: 52537846, error: null },
      "rpc:topshot_index_walk_holdings": { data: { written: 0, candidates_stamped: 0, unmapped_queued: 0 }, error: null },
      topshot_ownership: { data: [], error: null },
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_extra).toMatchObject({ wallet_errors: 0, wallets_too_large: 1, wallets_too_large_list: [BIG] })
    const stamped = indexCalls(spy.rpcCalls).flatMap((c) => ((c.args as { p_walked?: string[] }).p_walked ?? []))
    expect(stamped).toEqual(expect.arrayContaining([BIG, OK]))
  })

  it("sends only ids at or above the floor, paired with their wallet, and stamps the walked wallets", async () => {
    const W = "0xwallet00000000a1"
    state.heldByWallet = { [W]: ["100", "52537846", "53000000"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:get_topshot_index_walk_id_floor": { data: 52537846, error: null },
      "rpc:topshot_index_walk_holdings": { data: { written: 2, candidates_stamped: 1, unmapped_queued: 3 }, error: null },
      topshot_ownership: [
        { data: [{ nft_id: "100", edition_external_id: "219:1", serial_number: 1 }], error: null },
        { data: null, error: null },
      ],
    })

    await POST(req())
    await runDeferred()

    const calls = indexCalls(spy.rpcCalls)
    expect(calls).toHaveLength(1)
    expect(calls[0].args).toMatchObject({ p_owners: [W, W], p_nft_ids: [52537846, 53000000], p_walked: [W] })
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true)
    expect(log?.p_extra).toMatchObject({ id_floor: 52537846, index_ids_sent: 2, index_written: 2, candidates_stamped: 1, unmapped_queued: 3, index_error: null })
  })

  // 2026-12-16 (B-4): one holdings call must stay well under the 30 s service_role cap in the evening
  // spell, so the ids go out in chunks of at most 2000, and only the first chunk stamps the walked wallets.
  it("sends a large id set in chunks of at most 2000, stamping the walked wallets once", async () => {
    const W = "0xwallet00000000a5"
    const FLOOR = 52537846
    state.heldByWallet = { [W]: Array.from({ length: 4500 }, (_, i) => String(FLOOR + i)) }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:get_topshot_index_walk_id_floor": { data: FLOOR, error: null },
      "rpc:topshot_index_walk_holdings": { data: { written: 1, candidates_stamped: 0, unmapped_queued: 0 }, error: null },
      topshot_ownership: { data: [], error: null },
    })

    await POST(req())
    await runDeferred()

    const calls = indexCalls(spy.rpcCalls)
    expect(calls).toHaveLength(3)
    const sizes = calls.map((c) => ((c.args as { p_nft_ids: number[] }).p_nft_ids).length)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(2000)
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(4500)
    const walked = calls.map((c) => ((c.args as { p_walked: string[] }).p_walked))
    expect(walked[0]).toEqual([W])
    expect(walked.slice(1).every((w) => w.length === 0)).toBe(true)
    expect(logRun(spy.rpcCalls)?.p_extra).toMatchObject({ index_ids_sent: 4500, index_written: 3 })
  })

  it("a failed floor read sends NO ids, still stamps the walked wallets, and fails the run", async () => {
    const W = "0xwallet00000000a2"
    state.heldByWallet = { [W]: ["53000000"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:get_topshot_index_walk_id_floor": { data: null, error: { message: "timeout" } },
      "rpc:topshot_index_walk_holdings": { data: { written: 0, candidates_stamped: 1 }, error: null },
      topshot_ownership: { data: [], error: null },
    })

    await POST(req())
    await runDeferred()

    const calls = indexCalls(spy.rpcCalls)
    expect(calls).toHaveLength(1)
    expect(calls[0].args).toMatchObject({ p_owners: [], p_nft_ids: [], p_walked: [W] })
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("id floor")
  })

  it("an index-write error fails the run and names it", async () => {
    const W = "0xwallet00000000a3"
    state.heldByWallet = { [W]: ["53000000"] }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:get_topshot_index_walk_id_floor": { data: 52537846, error: null },
      "rpc:topshot_index_walk_holdings": { data: null, error: { message: "permission denied" } },
      topshot_ownership: { data: [], error: null },
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("index-walk:")
    expect(log?.p_extra).toMatchObject({ index_written: 0, index_error: "permission denied" })
  })

  it("a wallet whose id read FAILED is neither indexed nor stamped", async () => {
    const W = "0xwallet00000000a4"
    state.heldByWallet = { [W]: "throw" }
    const spy = install({
      "rpc:get_stale_ownership_wallets": { data: [{ owner_address: W }], error: null },
      "rpc:get_topshot_index_walk_id_floor": { data: 52537846, error: null },
      topshot_ownership: { data: [], error: null },
    })

    await POST(req())
    await runDeferred()

    expect(indexCalls(spy.rpcCalls)).toHaveLength(0)
  })
})
