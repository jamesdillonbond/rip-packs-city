import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeInstrumentedSupabaseFixture,
  type RecordedRpcCall,
} from "./helpers/route-harness"

// Deep-drive of POST /api/wallet-backfill — the fire-and-forget TopShot Cadence
// walk. The shallow test stops at the 202/4xx guards; these capture after() and
// drive the real walk body through a stubbed fcl seam, pinning:
//   - the exact upsert_wmc_batch row contract computed from Cadence metadata
//     (edition_key = setID:playID, parsed serial/series, null-safe fields);
//   - skip_cached diff semantics (cached ids never re-walked, honest skip
//     accounting) vs the forced full walk;
//   - per-moment metadata failures degrade per-row, never the run;
//   - the concurrency lock no-op, storage-limit (1106) ok:true reclass,
//     no-capability reclass, and generic-error ok:false paths;
//   - recordScan + stampLastRefreshed side effects and username resolution.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
  ownedIds: [] as number[],
  ownedIdsError: null as Error | null,
  metadataById: {} as Record<string, Record<string, string>>,
  metadataCalls: [] as string[],
  ownedCalls: 0,
  lockClaimed: true as boolean | "db_saturated",
  lockClaims: [] as string[],
  lockReleases: [] as string[],
  resolveOutcome: { found: false } as { found: boolean; walletAddress?: string; reason?: string },
  resolveCalls: [] as string[],
  // proveCollectionEmpty's answer for the empty-wallet branch (wmc-empty-proof.ts).
  emptyProof: "no_collection" as string,
  emptyProofCalls: [] as string[],
  // readCollectionCount's answer when the >90 % cap trips (null = no confirmation).
  collectionCount: null as number | null,
  countCalls: 0,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy(
    {},
    { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] },
  ),
}))
vi.mock("@/lib/chains/flow/flow", () => ({
  default: {
    query: async (opts: { cadence: string; args?: (arg: unknown, t: unknown) => unknown[] }) => {
      if (opts.cadence.includes("getIDs")) {
        state.ownedCalls++
        if (state.ownedIdsError) throw state.ownedIdsError
        return state.ownedIds
      }
      const collected: string[] = []
      opts.args?.(((v: unknown) => {
        collected.push(String(v))
        return v
      }) as never, {} as never)
      const id = collected[1]
      state.metadataCalls.push(id)
      const meta = state.metadataById[id]
      if (!meta) throw new Error(`no nft ${id}`)
      return meta
    },
  },
}))
vi.mock("@/lib/chains/flow/topshot-username-resolve", () => ({
  isWalletAddress: (v: string) => /^(0x)?[a-fA-F0-9]{16}$/.test(v.trim()),
  resolveTopShotUsernameCacheAware: async (_sb: unknown, input: string) => {
    state.resolveCalls.push(input)
    return state.resolveOutcome
  },
}))
vi.mock("@/lib/chains/flow/wallet-backfill-helpers", () => ({
  priceNewRows: async (wallet: string) => {
    const { error } = await (state.sb as any).rpc("reconcile_wmc_fmv_for_wallet", { p_wallet: wallet })
    return !error
  },
  isStorageLimitError: (err: unknown) =>
    String(err instanceof Error ? err.message : err).includes("1106"),
  isComputationLimitError: (err: unknown) =>
    String(err instanceof Error ? err.message : err).includes("1110"),
  isNoCollectionCapabilityError: (err: unknown) =>
    String(err instanceof Error ? err.message : err).includes("could not borrow a reference"),
}))
vi.mock("@/lib/chains/flow/wmc-empty-proof", () => ({
  proveCollectionEmpty: async (wallet: string, slug: string) => {
    state.emptyProofCalls.push(`${slug}:${wallet}`)
    return state.emptyProof
  },
  readCollectionCount: async () => {
    state.countCalls++
    return state.collectionCount
  },
}))
vi.mock("@/lib/wallet-backfill-lock", () => ({
  walletBackfillLockKey: (slug: string, wallet: string) => `${slug}:${wallet}`,
  claimPipelineLock: async (key: string) => {
    state.lockClaims.push(key)
    return state.lockClaimed === true
  },
  claimPipelineLockDetailed: async (key: string) => {
    state.lockClaims.push(key)
    if (state.lockClaimed === "db_saturated") return { claimed: false, reason: "db_saturated" }
    return state.lockClaimed ? { claimed: true, reason: "claimed" } : { claimed: false, reason: "in_progress" }
  },
  skippedReasonFor: (claim: { reason: string }) =>
    claim.reason === "db_saturated" ? "skipped_db_saturated" : "skipped_in_progress",
  releasePipelineLock: async (key: string) => {
    state.lockReleases.push(key)
  },
}))

const { POST } = await import("@/app/api/wallet-backfill/route")

const WALLET = "0xbd94cade097e50ac"
const TS_UUID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures) {
  const spy = makeInstrumentedSupabaseFixture({
    "rpc:upsert_wmc_batch": { data: { written: 0 }, error: null },
    // A SEEDED wallet, never stats-refreshed: the stats gate (lib/wallet/seeded-stats-gate.ts) refreshes.
    seeded_wallets: { data: [{ last_refreshed_at: null }], error: null },
    ...fixtures,
  })
  state.sb = spy.fixture
  return spy
}

function post(body: Record<string, unknown>): NextRequest {
  return new NextRequest("https://t/api/wallet-backfill", {
    method: "POST",
    headers: new Headers({
      authorization: "Bearer backfill-token",
      "content-type": "application/json",
    }),
    body: JSON.stringify(body),
  })
}

async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  for (const cb of cbs) await cb()
}

function meta(over: Partial<Record<string, string>> = {}): Record<string, string> {
  return {
    player: "Damian Lillard",
    team: "Portland Trail Blazers",
    setName: "Base Set",
    series: "5",
    serial: "12",
    mint: "15000",
    playID: "45",
    setID: "3",
    ...over,
  }
}

function walkLog(rpcCalls: RecordedRpcCall[]) {
  return rpcCalls
    .filter((c) => c.name === "log_pipeline_run" && c.args?.p_pipeline === "wallet-backfill")
    .at(-1)?.args
}
function scanCall(rpcCalls: RecordedRpcCall[]) {
  return rpcCalls.find((c) => c.name === "record_wallet_backfill_scan")?.args
}

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "backfill-token"
  state.afterCbs.length = 0
  state.ownedIds = []
  state.ownedIdsError = null
  state.metadataById = {}
  state.metadataCalls = []
  state.ownedCalls = 0
  state.lockClaimed = true
  state.lockClaims = []
  state.lockReleases = []
  state.resolveOutcome = { found: false }
  state.resolveCalls = []
  state.emptyProof = "no_collection"
  state.emptyProofCalls = []
  state.collectionCount = null
  state.countCalls = 0
})

describe("wallet-backfill — walk + upsert contract", () => {
  // 2027-01-01: a walk recorded as finished with its rows unpriced put $36,673 on a $69,640 account.
  it("prices a big walk before its read counts as finished; a late one leaves that, and the record, to its continuation", async () => {
    const ids = Array.from({ length: 30 }, (_, i) => i + 1)
    const load = (n: number) => {
      state.ownedIds = ids.slice(0, n)
      state.metadataById = Object.fromEntries(ids.map((i) => [String(i), meta({ serial: String(i) })]))
      return install({
        "rpc:upsert_wmc_batch": { data: { written: n }, error: null },
        "rpc:backfill_wmc_metadata_from_editions": { data: 0, error: null },
      })
    }
    const order = (spy: { rpcCalls: RecordedRpcCall[] }) =>
      spy.rpcCalls.map((c) => c.name).filter((n) => ["backfill_wmc_metadata_from_editions", "reconcile_wmc_fmv_for_wallet", "record_wallet_backfill_scan"].includes(n))
    const ALL = ["backfill_wmc_metadata_from_editions", "reconcile_wmc_fmv_for_wallet", "record_wallet_backfill_scan"]

    let spy = load(30)
    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()
    expect(order(spy)).toEqual(ALL)

    spy = load(3) // a Moment or two waits for the job
    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()
    expect(order(spy)).toEqual([ALL[0], ALL[2]])

    // the same 30, all in only after 150 s: nothing finishing is started, and the next leg is asked for
    spy = load(30)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 202 }))
    const realNow = Date.now
    try {
      await POST(post({ wallet: WALLET, skip_cached: false }))
      const t0 = realNow()
      Date.now = () => realNow() + (state.metadataCalls.length >= 60 + 3 ? 160_000 : 0)
      expect(realNow()).toBeGreaterThanOrEqual(t0)
      await runDeferred()
      expect(order(spy)).toEqual([])
      expect((walkLog(spy.rpcCalls)?.p_extra as Record<string, unknown>).finish_handed_off).toBe(true)
      const self = fetchSpy.mock.calls.filter((c) => String(c[0]).includes("/api/wallet-backfill"))
      expect(JSON.parse(String(self[0][1]?.body))).toEqual({ wallet: WALLET, skip_cached: true, continuation: 1 })
    } finally {
      Date.now = realNow
    }

    // pricing that could not get its rows is not a finished read either; the last leg allowed records it as it is
    const LOCKED = { "rpc:reconcile_wmc_fmv_for_wallet": { data: null, error: { message: "canceling statement due to lock timeout" } } }
    for (const [continuation, recorded, asked] of [[3, false, 1], [8, true, 0]] as const) {
      fetchSpy.mockClear()
      spy = install({
        "rpc:upsert_wmc_batch": { data: { written: 0 }, error: null },
        "rpc:backfill_wmc_metadata_from_editions": { data: 0, error: null },
        wallet_moments_cache: { data: ids.map((i) => ({ moment_id: String(i), edition_key: "3:45" })), error: null },
        ...LOCKED,
      })
      await POST(post({ wallet: WALLET, continuation }))
      await runDeferred()
      expect(Boolean(scanCall(spy.rpcCalls))).toBe(recorded)
      expect((walkLog(spy.rpcCalls)?.p_extra as Record<string, unknown>).unpriced).toBe(true)
      expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes("/api/wallet-backfill"))).toHaveLength(asked)
    }

    // and a leg that writes nothing but can price does all three
    spy = load(0)
    state.ownedIds = ids
    spy = install({
      "rpc:upsert_wmc_batch": { data: { written: 0 }, error: null },
      "rpc:backfill_wmc_metadata_from_editions": { data: 0, error: null },
      wallet_moments_cache: { data: ids.map((i) => ({ moment_id: String(i), edition_key: "3:45" })), error: null },
    })
    await POST(post({ wallet: WALLET, continuation: 1 }))
    await runDeferred()
    expect(order(spy)).toEqual(ALL)
    fetchSpy.mockRestore()
  })

  it("full walk (skip_cached=false): exact wmc rows, post-pass, stats stamp, scan record, ok log", async () => {
    state.ownedIds = [1, 2, 3]
    state.metadataById = {
      "1": meta({ serial: "12" }),
      "2": meta({ serial: "3401", playID: "46" }),
      "3": meta({ serial: "", series: "", setName: "" }), // null-safe branches
    }
    const spy = install({
      "rpc:upsert_wmc_batch": { data: { written: 3 }, error: null },
      "rpc:backfill_wmc_metadata_from_editions": { data: 2, error: null },
    })

    const res = await POST(post({ wallet: WALLET, skip_cached: false }))
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({
      accepted: true,
      wallet_address: WALLET,
      skip_cached: false,
    })
    await runDeferred()

    // One flush (3 rows < UPSERT_CHUNK) with the handler-computed row shape.
    const upserts = spy.rpcCalls.filter((c) => c.name === "upsert_wmc_batch")
    expect(upserts).toHaveLength(1)
    const rows = upserts[0].args?.p_rows as Array<Record<string, unknown>>
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      wallet_address: WALLET,
      collection_id: TS_UUID,
      moment_id: "1",
      edition_key: "3:45",
      serial_number: 12,
      player_name: "Damian Lillard",
      set_name: "Base Set",
      tier: null,
      series_number: 5,
      acquired_at: null,
      fmv_usd: null,
    })
    expect(typeof rows[0].last_seen_at).toBe("string")
    expect(rows[1]).toMatchObject({ moment_id: "2", edition_key: "3:46", serial_number: 3401 })
    // Empty-string Cadence fields become nulls, not "" echoes.
    expect(rows[2]).toMatchObject({
      moment_id: "3",
      serial_number: null,
      series_number: null,
      set_name: null,
    })

    // Post-pass metadata fill + refresh stamp + per-collection jsonb bump.
    expect(
      spy.rpcCalls.some(
        (c) =>
          c.name === "backfill_wmc_metadata_from_editions" &&
          c.args?.p_wallet_address === WALLET &&
          c.args?.p_collection_id === TS_UUID,
      ),
    ).toBe(true)
    expect(spy.rpcCalls.some((c) => c.name === "refresh_seeded_wallet_stats")).toBe(true)
    const stamp = (spy.writes.seeded_wallets ?? []).find((w) => w.method === "update")
    expect(Object.keys((stamp?.rows[0].last_refreshed_per_collection as object) ?? {})).toEqual([
      "nba_top_shot",
    ])

    expect(scanCall(spy.rpcCalls)).toMatchObject({
      p_wallet: WALLET,
      p_collection_slug: "nba_top_shot",
      p_found_count: 3,
    })

    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 3, p_rows_written: 3, p_rows_skipped: 0 })
    // ⚠ `rows_to_write` is the DENOMINATOR deep-audit R30 asks loss to be judged
    // against. This lane buffers and flushes its own chunks, so it had no `rows`
    // array to measure and emitted nothing — leaving the biggest wallet lane the
    // only one whose loss RATE was not computable. An absolute `chunk_rows_lost: 0`
    // proves nothing on a day only a handful of rows are handed to the writer.
    expect(log?.p_extra).toMatchObject({ chunk_errors: 0, chunk_rows_lost: 0, rows_to_write: 3 })
    expect(log?.p_extra).toMatchObject({
      wallet: WALLET,
      on_chain_count: 3,
      total_moments_seen: 3,
      post_pass_metadata_updated: 2,
      terminated_reason: "no_more_moments",
      skip_cached: false,
    })
    // 2026-12-09: a run past the soft deadline must say WHERE its time went —
    // every phase of a completed walk is recorded, as a non-negative number.
    const phases = (log?.p_extra as Record<string, unknown>).phase_ms as Record<string, unknown>
    expect(Object.keys(phases)).toEqual(["list", "cache", "walk", "flush", "post_pass", "unseen", "stamp", "price"])
    for (const v of Object.values(phases)) {
      expect(typeof v).toBe("number")
      expect(v as number).toBeGreaterThanOrEqual(0)
    }

    expect(state.lockClaims).toEqual([`nba_top_shot:${WALLET}`])
    expect(state.lockReleases).toEqual([`nba_top_shot:${WALLET}`])
  })

  it("skip_cached (default) walks only the on-chain diff and counts the cached skips honestly", async () => {
    state.ownedIds = [1, 2, 3]
    state.metadataById = { "3": meta({ serial: "7" }) } // 1/2 cached + KEYED — must never be fetched
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "1", edition_key: "1:1" }, { moment_id: "2", edition_key: "1:2" }], error: null },
      "rpc:upsert_wmc_batch": { data: { written: 1 }, error: null },
    })

    const res = await POST(post({ wallet: WALLET }))
    expect((await res.json()).skip_cached).toBe(true)
    await runDeferred()

    expect(state.metadataCalls).toEqual(["3"])
    const rows = spy.rpcCalls.find((c) => c.name === "upsert_wmc_batch")?.args
      ?.p_rows as Array<Record<string, unknown>>
    expect(rows.map((r) => r.moment_id)).toEqual(["3"])

    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_rows_found: 1, p_rows_written: 1, p_rows_skipped: 2 })
    expect(log?.p_extra).toMatchObject({ on_chain_count: 3, skipped_cached: 2, skip_cached: true })
    // recordScan reports the full on-chain holding, not the diff.
    expect(scanCall(spy.rpcCalls)).toMatchObject({ p_found_count: 3 })
  })

  it("⛔ a cached row WITHOUT an edition_key is walked again, not skipped forever (Dame Time, 2026-11-08)", async () => {
    // 2,987 Top Shot Moments sat key-less because the skip set was presence-only:
    // one failed metadata read and the row was never retried.
    state.ownedIds = [1, 2, 3]
    state.metadataById = { "2": meta({ serial: "5" }), "3": meta({ serial: "7" }) }
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "1", edition_key: "1:1" }, { moment_id: "2", edition_key: null }], error: null },
      "rpc:upsert_wmc_batch": { data: { written: 2 }, error: null },
    })

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    expect(state.metadataCalls.sort()).toEqual(["2", "3"])
    const rows = spy.rpcCalls.find((c) => c.name === "upsert_wmc_batch")?.args?.p_rows as Array<Record<string, unknown>>
    expect(rows.map((r) => r.moment_id).sort()).toEqual(["2", "3"])
    // The key-less row is still OWNED: it must never be treated as unseen.
    expect(spy.deletes["wallet_moments_cache"]).toBeUndefined()
    expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ skipped_cached: 1, unseen_deleted: 0 })
  })

  it("a walk cut at the soft deadline with progress re-dispatches itself, depth-bounded (Dame Time, 2026-11-08)", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 202 }))
    vi.stubGlobal("fetch", fetchSpy)
    const realNow = Date.now
    let calls = 0
    // Each clock read moves 100 s, so a batch or two lands before the 260 s soft
    // deadline cuts the walk: progress made, walk unfinished.
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + calls++ * 100_000)
    try {
      state.ownedIds = Array.from({ length: 45 }, (_, i) => i + 1)
      state.metadataById = Object.fromEntries(state.ownedIds.map((id) => [String(id), meta({ serial: String(id) })]))
      const spy = install({
        wallet_moments_cache: { data: [], error: null },
        "rpc:upsert_wmc_batch": { data: { written: 20 }, error: null },
      })
      await POST(post({ wallet: WALLET, continuation: 2 }))
      await runDeferred()
      expect((walkLog(spy.rpcCalls)?.p_extra as Record<string, unknown>).terminated_reason).toBe("timeout")
      const self = fetchSpy.mock.calls.filter((c) => String(c[0]).endsWith("/api/wallet-backfill"))
      expect(self.length).toBe(1)
      expect(JSON.parse(String(self[0][1]?.body))).toEqual({ wallet: WALLET, skip_cached: true, continuation: 3 })

      // A first walk sent with skip_cached=false (the signup walk) continues too,
      // and its continuation skips what it already named (geds, 2026-11-09).
      fetchSpy.mockClear()
      calls = 0
      await POST(post({ wallet: WALLET, skip_cached: false }))
      await runDeferred()
      const fromFull = fetchSpy.mock.calls.filter((c) => String(c[0]).endsWith("/api/wallet-backfill"))
      expect(fromFull.length).toBe(1)
      expect(JSON.parse(String(fromFull[0][1]?.body))).toEqual({ wallet: WALLET, skip_cached: true, continuation: 1 })

      fetchSpy.mockClear()
      calls = 0
      await POST(post({ wallet: WALLET, continuation: 8 }))
      await runDeferred()
      expect(fetchSpy.mock.calls.filter((c) => String(c[0]).endsWith("/api/wallet-backfill")).length).toBe(0)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  // 2026-11-11: a 508 the resume queue CATCHES is a deferred continuation, not a broken
  // chain. Every such row used to be ok=false, so the failure_rate arm read HIGH on chains
  // the queue had already walked on (0x32c66e…: three 508s, each resumed within 2–4 min).
  // Both outcomes are pinned: queued → ok, deferred_to resume_queue; NOT queued → ok=false.
  async function walkThatHits508(queueUpsert: { data: unknown; error: unknown }) {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => new Response("loop", { status: 508 }))
    vi.stubGlobal("fetch", fetchSpy)
    const realNow = Date.now
    let calls = 0
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + calls++ * 100_000)
    vi.useFakeTimers({ toFake: ["setTimeout"] })
    try {
      state.ownedIds = Array.from({ length: 45 }, (_, i) => i + 1)
      state.metadataById = Object.fromEntries(state.ownedIds.map((id) => [String(id), meta({ serial: String(id) })]))
      const spy = install({
        wallet_moments_cache: { data: [], error: null },
        "rpc:upsert_wmc_batch": { data: { written: 20 }, error: null },
        "wallet_backfill_resume_queue:upsert": queueUpsert,
      } as never)
      await POST(post({ wallet: WALLET, continuation: 2 }))
      const run = runDeferred()
      await vi.runAllTimersAsync()
      await run
      const row = spy.rpcCalls.find(
        (c) => c.name === "log_pipeline_run" && c.args?.p_pipeline === "wallet-backfill-continuation",
      )?.args
      return { row, queued: spy.writes["wallet_backfill_resume_queue"] ?? [] }
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }

  it("a 508 continuation that the resume queue CATCHES is recorded as deferred, not failed", async () => {
    const { row, queued } = await walkThatHits508({ data: null, error: null })
    expect(queued).toHaveLength(1)
    expect(queued[0].rows[0]).toMatchObject({ wallet: WALLET, depth: 3 })
    expect(row).toMatchObject({ p_ok: true, p_error: null })
    expect(row?.p_extra).toMatchObject({ depth: 3, status: 508, deferred_to: "resume_queue", queue_error: null })
    expect(String((row?.p_extra as Record<string, unknown>).dispatch_error)).toContain("HTTP 508")
  })

  it("a 508 continuation the queue could NOT take is a broken chain: ok=false, both errors named", async () => {
    const { row } = await walkThatHits508({ data: null, error: { message: "queue down" } })
    expect(row?.p_ok).toBe(false)
    expect(String(row?.p_error)).toContain("HTTP 508")
    expect(String(row?.p_error)).toContain("resume queue write failed: queue down")
    expect(row?.p_extra).toMatchObject({ deferred_to: null, queue_error: "queue down" })
  })

  it("a wallet with no seeded_wallets row never pays for refresh_seeded_wallet_stats", async () => {
    // The RPC's only write is an UPDATE of that row (2026-12-10: 30 s thrown away per pass on an
    // 18,785-Moment unseeded wallet). The walk itself still logs.
    state.ownedIds = []
    const spy = install({ seeded_wallets: { data: [], error: null } })

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    expect(spy.rpcCalls.some((c) => c.name === "refresh_seeded_wallet_stats")).toBe(false)
    expect(walkLog(spy.rpcCalls)).toMatchObject({ p_ok: true })
  })

  it("an empty wallet short-circuits: no upsert, stats still stamped, scan records 0", async () => {
    state.ownedIds = []
    const spy = install({})

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    expect(spy.rpcCalls.filter((c) => c.name === "upsert_wmc_batch")).toHaveLength(0)
    expect(spy.rpcCalls.some((c) => c.name === "refresh_seeded_wallet_stats")).toBe(true)
    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0 })
    expect(log?.p_extra).toMatchObject({ on_chain_count: 0, terminated_reason: "no_more_moments" })
    expect(scanCall(spy.rpcCalls)).toMatchObject({ p_found_count: 0 })
  })

  it("a per-moment metadata failure degrades that row only — the run stays ok", async () => {
    state.ownedIds = [1, 2]
    state.metadataById = { "1": meta() } // id 2 throws
    const spy = install({ "rpc:upsert_wmc_batch": { data: { written: 1 }, error: null } })

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    const rows = spy.rpcCalls.find((c) => c.name === "upsert_wmc_batch")?.args
      ?.p_rows as Array<Record<string, unknown>>
    expect(rows.map((r) => r.moment_id)).toEqual(["1"])
    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 2, p_rows_written: 1 })
    expect(log?.p_extra).toMatchObject({ total_moments_seen: 1 })
    // 2026-10-27: ok, but NOT a scan — moment 2 was never read, so the wallet is not "fully re-enumerated".
    expect(scanCall(spy.rpcCalls)).toBeUndefined()
  })

  // A per-moment metadata failure (above) is a tolerable partial — the moment was
  // never fetched, so nothing was lost. A failed wmc UPSERT is different: the rows
  // WERE fetched and then dropped. Those used to be console.error'd and swallowed
  // with the run still logging ok:true, making chunk-level data loss invisible
  // (3,497 runs reported 0 failures while ~37 chunks of up to 200 rows vanished).
  it("a failed wmc upsert chunk marks the run ok=false and reports the lost rows", async () => {
    state.ownedIds = [1, 2]
    state.metadataById = { "1": meta(), "2": meta({ playID: "46" }) }
    const spy = install({
      "rpc:upsert_wmc_batch": { data: null, error: { message: "wmc upsert boom" } },
    })

    const res = await POST(post({ wallet: WALLET, skip_cached: false }))
    // The route still accepts + returns 202; the failure surfaces in pipeline_runs.
    expect(res.status).toBe(202)
    await runDeferred()

    const log = walkLog(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(log?.p_rows_written).toBe(0)
    expect(log?.p_error).toContain("wmc_upsert_chunk_failures=1")
    expect(log?.p_error).toContain("wmc upsert boom")
    expect(log?.p_extra).toMatchObject({
      chunk_errors: 1,
      chunk_rows_lost: 2,
      // Both halves of the ratio, on the same run: 2 of 2 attempted were lost.
      rows_to_write: 2,
      first_chunk_error: "wmc upsert boom",
    })
    // the 2 fetched-but-unwritten rows are attributed as skipped
    expect(log?.p_rows_skipped).toBe(2)
  })
})

describe("wallet-backfill — lock + error reclassification", () => {
  it("a concurrent run holding the lock no-ops (no walk, no release, skipped_in_progress log)", async () => {
    state.lockClaimed = false
    state.ownedIds = [1]
    const spy = install({})

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    expect(state.ownedCalls).toBe(0) // never even asked the chain
    expect(state.lockReleases).toHaveLength(0)
    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0 })
    expect(log?.p_extra).toMatchObject({ terminated_reason: "skipped_in_progress" })
    // 2026-10-27: a skipped run walked nothing, so it records NO scan — "verified, found 0" would be a
    // claim this run never measured (the run holding the lock records its own).
    expect(scanCall(spy.rpcCalls)).toBeUndefined()
  })

  it("a claim refused by a saturated database no-ops with skipped_db_saturated (no walk, no release) — 2026-08-30", async () => {
    state.lockClaimed = "db_saturated"
    state.ownedIds = [1]
    const spy = install({})

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    expect(state.ownedCalls).toBe(0)
    expect(state.lockReleases).toHaveLength(0)
    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0 })
    expect(log?.p_extra).toMatchObject({ terminated_reason: "skipped_db_saturated" })
  })

  // 2026-09-25 — the sharded-collection whale: `getIDs()` over 80k+ Moments
  // trips the COMPUTATION limit (1110), which fell through to ok:false and was
  // re-dispatched five times a day. Same permanent property as 1106.
  it("Cadence 1110 computation-limit reclassifies as ok:true + sharded-scan flag, naming the limit", async () => {
    state.ownedIdsError = new Error("[Error Code: 1110] computation limit exceeded (used: 100563, limit: 100000) --> ef4d8b44dd7f7ef6.TopShotShardedCollection:138:22")
    const spy = install({})

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true })
    expect(log?.p_extra).toMatchObject({
      terminated_reason: "computation_limit_exceeded",
      flagged_for_sharded_scan: true,
    })
    expect(String((log?.p_extra as { error_excerpt?: string } | undefined)?.error_excerpt)).toMatch(/1110/)
  })

  it("Cadence 1106 storage-limit reclassifies as ok:true + sharded-scan flag (mega-wallet, not a failure)", async () => {
    state.ownedIdsError = new Error("[Error Code: 1106] computation exceeds max interaction with storage")
    const spy = install({})

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true })
    expect(log?.p_extra).toMatchObject({
      terminated_reason: "storage_limit_exceeded",
      flagged_for_sharded_scan: true,
    })
    // ⚠ THE CHUNK KEYS MUST BE PRESENT ON THIS PATH, not merely zero-valued.
    // These three exit paths used to emit no chunk fields at all, so a run that
    // lost chunks and THEN hit one of them reported neither the loss nor the
    // attempt — the run most likely to have lost rows was the one that hid it.
    // Asserted as PRESENCE, because absent and zero are different answers.
    for (const k of ["chunk_errors", "chunk_rows_lost", "rows_to_write"]) {
      expect(Object.keys(log?.p_extra as object)).toContain(k)
    }
    expect(String((log?.p_extra as Record<string, unknown>).error_excerpt)).toContain("1106")
    expect(state.lockReleases).toEqual([`nba_top_shot:${WALLET}`])
    // The wallet was never enumerated, so no scan is recorded (2026-10-27).
    expect(scanCall(spy.rpcCalls)).toBeUndefined()
  })

  it("a no-collection-capability wallet reclassifies as ok:true with its own flag", async () => {
    state.ownedIdsError = new Error("could not borrow a reference to the collection")
    const spy = install({})

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true })
    expect(log?.p_extra).toMatchObject({
      terminated_reason: "no_collection_capability",
      flagged_for_no_capability: true,
    })
    for (const k of ["chunk_errors", "chunk_rows_lost", "rows_to_write"]) {
      expect(Object.keys(log?.p_extra as object)).toContain(k)
    }
    // CONTROL: lacking the collection IS a measured answer — the scan records 0.
    expect(scanCall(spy.rpcCalls)).toMatchObject({ p_found_count: 0 })
  })

  it("a generic walk error logs ok:false with the message and still releases the lock", async () => {
    state.ownedIdsError = new Error("access node timeout")
    const spy = install({})

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    const log = walkLog(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: false, p_error: "access node timeout" })
    expect(log?.p_extra).toMatchObject({ terminated_reason: "error" })
    for (const k of ["chunk_errors", "chunk_rows_lost", "rows_to_write"]) {
      expect(Object.keys(log?.p_extra as object)).toContain(k)
    }
    expect(state.lockReleases).toEqual([`nba_top_shot:${WALLET}`])
    // ⚠ The 2026-10-27 defect: this failed walk recorded a scan, stamping the wallet freshly verified
    // with 0 found. A failed read records NOTHING.
    expect(scanCall(spy.rpcCalls)).toBeUndefined()
  })
})

describe("wallet-backfill — input resolution", () => {
  it("resolves a username to its wallet before the walk and reports it in the 202", async () => {
    state.resolveOutcome = { found: true, walletAddress: WALLET }
    state.ownedIds = []
    install({})

    const res = await POST(post({ wallet: "jamesdillonbond" }))
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body).toMatchObject({ accepted: true, wallet_address: WALLET, input: "jamesdillonbond" })
    expect(state.resolveCalls).toEqual(["jamesdillonbond"])
  })

  it("prefixes a bare 16-hex address with 0x", async () => {
    state.ownedIds = []
    install({})
    const res = await POST(post({ wallet: "bd94cade097e50ac" }))
    expect(res.status).toBe(202)
    expect((await res.json()).wallet_address).toBe(WALLET)
    expect(state.resolveCalls).toHaveLength(0)
  })
})

describe("wallet-backfill — the invocation marker", () => {
  // ⚠ `after-route-heartbeat-ratchet` only sees that this route CALLS
  // writeInvocationHeartbeat. The contract is the ORDERING — a marker written
  // after the walk cannot survive the `maxDuration` kill it exists to record —
  // and a static read is structurally blind to it. Asserted here off ONE
  // interleaved event log, because two separate recorders cannot see an order
  // between them.
  //
  // ⭐ Why this route: `wallet-backfill` is one of the few watchlist rows at
  // severity HIGH, and its longest recorded tick (2026-09-02, 73 h window) is
  // 261,273 ms against a 300,000 ms wall — 87%, one second past its own soft
  // deadline. The median wallet is nowhere near it; the whale is.
  function withOrdering(sb: any) {
    const events: string[] = []
    const rows: Record<string, unknown>[] = []
    const baseFrom = sb.from.bind(sb)
    const baseRpc = sb.rpc.bind(sb)
    sb.from = (table: string) => {
      const b = baseFrom(table)
      const baseInsert = b.insert?.bind(b)
      if (baseInsert) {
        b.insert = (r: unknown, o?: unknown) => {
          events.push(`insert:${table}`)
          rows.push(r as Record<string, unknown>)
          return baseInsert(r, o)
        }
      }
      return b
    }
    sb.rpc = (name: string, args?: unknown) => {
      events.push(`rpc:${name}`)
      return baseRpc(name, args)
    }
    return { events, rows }
  }

  it("writes the marker BEFORE the walk, suffixed, with a zero duration and NULL counters", async () => {
    state.ownedIds = [1]
    state.metadataById = { "1": meta({ serial: "12" }) }
    const spy = install({ "rpc:upsert_wmc_batch": { data: { written: 1 }, error: null } })
    const seen = withOrdering(spy.fixture)

    const res = await POST(post({ wallet: WALLET, skip_cached: false }))
    // The 202 is already returned — which is exactly why the marker matters:
    // the caller has been told this succeeded before any work has happened.
    expect(res.status).toBe(202)
    await runDeferred()

    const firstMarker = seen.events.indexOf("insert:pipeline_runs")
    const firstLog = seen.events.indexOf("rpc:log_pipeline_run")
    expect(firstMarker, "no marker row was written at all").toBeGreaterThanOrEqual(0)
    expect(firstLog, "no terminal row was written, so this tick proves nothing").toBeGreaterThanOrEqual(0)
    expect(
      firstMarker,
      `marker at event ${firstMarker}, terminal row at ${firstLog}`,
    ).toBeLessThan(firstLog)
    // ⚠ And before the WALK, not merely before the terminal row: the lock claim
    // is the first thing runBackfill does, so a marker after it would already
    // have missed a kill inside the claim.
    // ⚠ NOT written `if (firstWalk >= 0) expect(...)`. A conditional assertion is
    // vacuous the moment the fixture stops reaching the walk, and it would still
    // read as coverage — so the walk's presence is asserted first.
    const firstWalk = seen.events.findIndex((e) => e.startsWith("rpc:upsert_wmc_batch"))
    expect(firstWalk, "the fixture never reached the walk, so this arm proves nothing").toBeGreaterThanOrEqual(0)
    expect(firstMarker).toBeLessThan(firstWalk)

    const marker = seen.rows[0]
    expect(marker.pipeline).toBe("wallet-backfill-heartbeat")
    expect(marker.pipeline).not.toBe("wallet-backfill")
    expect(marker.finished_at).toBe(marker.started_at)
    expect(marker.rows_found).toBeNull()
    expect(marker.rows_written).toBeNull()
    expect(marker.rows_skipped).toBeNull()
    expect(marker.ok).toBe(true)
    // ⚠ The wallet is load-bearing HERE and nowhere else in the fleet: this
    // pipeline is keyed per wallet, and the correlation query matches a marker
    // to its terminal row on `started_at`. Several wallets can be in flight in
    // the same second, so a marker with no wallet cannot be correlated at all.
    expect((marker.extra as Record<string, unknown>).wallet).toBe(WALLET)
  })

  it("POSITIVE CONTROL — an unauthorized call writes no marker", async () => {
    const spy = install({})
    const seen = withOrdering(spy.fixture)
    const res = await POST(
      new NextRequest("https://t/api/wallet-backfill", {
        method: "POST",
        headers: new Headers({ "content-type": "application/json" }),
        body: JSON.stringify({ wallet: WALLET }),
      }),
    )
    expect(res.status).toBe(401)
    await runDeferred()
    expect(seen.events).toEqual([])
  })
})

// ── delete-not-seen (phantom holdings) ───────────────────────────────────────
//
// Top Shot is the collection with the confirmed case: wallet 0x0d79d58c5fe83cdc,
// 2026-09-14 — a forced COMPLETE pass saw 1,109 moments while wmc held 1,159, so
// the dashboard and /share card overcounted by 50 and would not self-correct for
// ~14-21 days (prune_stale_wmc is 14 days of last_seen_at, run weekly).
//
// These drive the REAL helper: the route imports it from wmc-unseen-delete, not
// through wallet-backfill-helpers, which this suite stubs wholesale — routing it
// through the stub would leave the Top Shot path untested while every assertion
// still passed.
describe("wallet-backfill — delete-not-seen", () => {
  function deletedIds(spy: ReturnType<typeof install>) {
    return (spy.deletes["wallet_moments_cache"] ?? []).flatMap((d) => {
      const inFilter = d.filters.find((f) => f.method === "in")
      return (inFilter?.args[1] as string[]) ?? []
    })
  }

  it("removes the cached ids a complete pass did not see, and reports the count", async () => {
    state.ownedIds = [1, 2]
    state.metadataById = { "1": meta(), "2": meta() }
    const spy = install({
      // 3 cached, only 1 and 2 still on chain — 3 was sold or transferred.
      wallet_moments_cache: {
        data: [{ moment_id: "1" }, { moment_id: "2" }, { moment_id: "3" }],
        error: null,
      },
      "rpc:upsert_wmc_batch": { data: { written: 2 }, error: null },
    })

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    expect(deletedIds(spy)).toEqual(["3"])
    const log = walkLog(spy.rpcCalls)
    expect(log?.p_extra).toMatchObject({
      terminated_reason: "no_more_moments",
      unseen_deleted: 1,
    })
  })

  it("scopes the delete to this wallet AND Top Shot AND an explicit id list", async () => {
    // The filters are the whole safety property of a DELETE: drop one and it
    // removes the complement. There are no rows to inspect after the fact.
    state.ownedIds = [1]
    state.metadataById = { "1": meta() }
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "1" }, { moment_id: "99" }], error: null },
      "rpc:upsert_wmc_batch": { data: { written: 1 }, error: null },
    })

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    const deletes = spy.deletes["wallet_moments_cache"] ?? []
    expect(deletes).toHaveLength(1)
    expect(deletes[0].options).toEqual({ count: "exact" })
    expect(deletes[0].filters.map((f) => [f.method, f.args[0], f.args[1]])).toEqual([
      ["eq", "wallet_address", WALLET],
      ["eq", "collection_id", TS_UUID],
      ["in", "moment_id", ["99"]],
    ])
    // No other table is ever deleted from on this path.
    expect(Object.keys(spy.deletes)).toEqual(["wallet_moments_cache"])
  })

  it("deletes nothing when every cached id is still held, and still reports unseen_deleted: 0", async () => {
    // Absent-vs-zero: the healthy case must report 0, never omit the field.
    state.ownedIds = [1, 2]
    state.metadataById = { "1": meta(), "2": meta() }
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "1" }, { moment_id: "2" }], error: null },
      "rpc:upsert_wmc_batch": { data: { written: 2 }, error: null },
    })

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    expect(spy.deletes["wallet_moments_cache"]).toBeUndefined()
    expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ unseen_deleted: 0 })
  })

  it("a SKIP-CACHED pass never deletes the rows it skipped — they were confirmed, not missed", async () => {
    // skip_cached suppresses the metadata re-walk, not the ownership check: the
    // cached ids are all present in onChainIds. Keying the delete on what the
    // pass WROTE rather than what it OBSERVED wipes them.
    state.ownedIds = [1, 2, 3]
    state.metadataById = { "3": meta() }
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "1", edition_key: "1:1" }, { moment_id: "2", edition_key: "1:2" }], error: null },
      "rpc:upsert_wmc_batch": { data: { written: 1 }, error: null },
    })

    await POST(post({ wallet: WALLET }))
    await runDeferred()

    expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ skipped_cached: 2, unseen_deleted: 0 })
    expect(spy.deletes["wallet_moments_cache"]).toBeUndefined()
  })

  it("an empty scan deletes nothing — a degraded read looks exactly like an emptied wallet", async () => {
    // Premise made explicit 2026-10-14: the separate proof read could NOT show
    // the collection (no_collection) — or failed — so the empty list stays inert.
    for (const proof of ["no_collection", "read_failed"]) {
      state.emptyProof = proof
      state.ownedIds = []
      const spy = install({
        wallet_moments_cache: { data: [{ moment_id: "1" }, { moment_id: "2" }], error: null },
      })

      await POST(post({ wallet: WALLET, skip_cached: false }))
      await runDeferred()

      expect(spy.deletes["wallet_moments_cache"]).toBeUndefined()
      expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ empty_proof: proof, unseen_deleted: 0, unseen_delete_skipped: `empty_${proof}` })
    }
  })

  it("an emptied TRACKED wallet is retired on positive proof: collection present, 0 ids (2026-10-14)", async () => {
    // 0x8e655887a360cc3f read `has_collection, 0` on chain with 137 rows cached;
    // prune_stale_wmc() skips seeded wallets, so nothing else would remove them.
    state.emptyProof = "proven_empty"
    state.ownedIds = []
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "1" }, { moment_id: "2" }], error: null },
    })

    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()

    expect(state.emptyProofCalls).toEqual([`nba_top_shot:${WALLET}`])
    const deletes = spy.deletes["wallet_moments_cache"] ?? []
    expect(deletes).toHaveLength(1)
    expect(deletes[0].filters.map((f) => [f.method, f.args[0], f.args[1]])).toEqual([
      ["eq", "wallet_address", WALLET],
      ["eq", "collection_id", TS_UUID],
      ["in", "moment_id", ["1", "2"]],
    ])
    expect(walkLog(spy.rpcCalls)).toMatchObject({ p_ok: true })
    expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ on_chain_count: 0, empty_proof: "proven_empty", unseen_deleted: 2 })
  })

  it("past the >90 % cap, an independent count EQUAL to the walk's licenses the delete (2026-10-14)", async () => {
    // 0x0e4ba505d4482579: 1,199 cached, 74 held — cap-blocked forever; a separate
    // getIDs().length returned exactly 74.
    state.ownedIds = [1, 2]
    state.metadataById = { "1": meta(), "2": meta() }
    state.collectionCount = 2
    const cached = Array.from({ length: 150 }, (_, i) => ({ moment_id: String(i + 1) }))
    const spy = install({
      wallet_moments_cache: { data: cached, error: null },
      "rpc:upsert_wmc_batch": { data: { written: 2 }, error: null },
    })
    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()
    expect(state.countCalls).toBe(1)
    const ids = (spy.deletes["wallet_moments_cache"] ?? []).flatMap((d) => (d.filters.find((f) => f.method === "in")?.args[1] as string[]) ?? [])
    expect(ids).toHaveLength(148)
    expect(ids).not.toContain("1")
    expect(ids).not.toContain("2")
    expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ unseen_deleted: 148, unseen_delete_cap_confirmed: true })
  })

  it("past the cap, a count that DIFFERS from the walk (or no count) keeps the skip", async () => {
    for (const count of [3, null]) {
      state.ownedIds = [1, 2]
      state.metadataById = { "1": meta(), "2": meta() }
      state.collectionCount = count
      const spy = install({
        wallet_moments_cache: { data: Array.from({ length: 150 }, (_, i) => ({ moment_id: String(i + 1) })), error: null },
        "rpc:upsert_wmc_batch": { data: { written: 2 }, error: null },
      })
      await POST(post({ wallet: WALLET, skip_cached: false }))
      await runDeferred()
      expect(spy.deletes["wallet_moments_cache"]).toBeUndefined()
      expect(walkLog(spy.rpcCalls)?.p_extra).toMatchObject({ unseen_deleted: 0, unseen_delete_skipped: "suspiciously_large" })
    }
  })

  it("a non-empty walk never asks for the empty proof", async () => {
    state.emptyProof = "proven_empty"
    state.ownedIds = [1]
    state.metadataById = { "1": meta() }
    install({
      wallet_moments_cache: { data: [{ moment_id: "1" }], error: null },
      "rpc:upsert_wmc_batch": { data: { written: 1 }, error: null },
    })
    await POST(post({ wallet: WALLET, skip_cached: false }))
    await runDeferred()
    expect(state.emptyProofCalls).toEqual([])
  })

  it("a run that did NOT finish its walk (timeout) deletes nothing and says why", async () => {
    // The id set is in fact complete here, but the run does not CLAIM to have
    // finished. Tying the trigger to the run's own completeness keeps a future
    // change to either loop from silently licensing a delete on a partial pass.
    const realNow = Date.now
    let tick = 0
    // A clock that jumps past SOFT_DEADLINE_MS (260s) between any two reads, so
    // the batch loop breaks on its first deadline check.
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + tick++ * 300_000)
    try {
      state.ownedIds = [1, 2]
      state.metadataById = { "1": meta(), "2": meta() }
      const spy = install({
        wallet_moments_cache: {
          data: [{ moment_id: "1" }, { moment_id: "2" }, { moment_id: "3" }],
          error: null,
        },
      })

      await POST(post({ wallet: WALLET, skip_cached: false }))
      await runDeferred()

      const extra = walkLog(spy.rpcCalls)?.p_extra as Record<string, unknown>
      expect(extra.terminated_reason).toBe("timeout")
      expect(spy.deletes["wallet_moments_cache"]).toBeUndefined()
      expect(extra.unseen_deleted).toBe(0)
      expect(extra.unseen_delete_skipped).toBe("incomplete_pass_timeout")
    } finally {
      nowSpy.mockRestore()
    }
  })
})
