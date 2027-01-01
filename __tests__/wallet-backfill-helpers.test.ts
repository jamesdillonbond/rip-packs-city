import { describe, it, expect, beforeEach, vi } from "vitest"

// Unit/integration tests for lib/chains/flow/wallet-backfill-helpers.ts — the
// generic per-collection wallet-backfill runner layer (previously ~4%). Seams:
// a hoisted mutable `state` drives a thenable Supabase stub (routes .from()
// reads + .rpc() by name), a mocked fcl.query (details Cadence calls), the
// pipeline-lock module, and a stubbed global fetch that returns base64 JSON-CDC
// Flow-REST getIDs() payloads and enrich-chain JSON. We pin the pure error
// classifiers + Cadence/UUID constants exactly, and drive each runner through
// its guard / happy / skip-cached / mega-wallet / error branches.

const H = vi.hoisted(() => {
  const state: any = {
    // wallet_moments_cache read result (loadCachedMomentIds / *AndKeys)
    cachedRows: [] as Array<{ moment_id: string; edition_key?: string | null }>,
    // Overrides the head:true count returned for wallet_moments_cache (used by
    // countCachedRows in the empty-scan honesty guard). null => derive from
    // cachedRows.length.
    cachedCount: null as number | null,
    cachedError: null as any,
    // rpc results
    upsertResult: { data: { written: 0 }, error: null } as any,
    backfillResult: { data: 0, error: null } as any,
    // write_pinnacle_first_read: null = every pin handed over is written.
    pinWriteResult: null as any,
    // seeded_wallets SELECT result — drives the stats-refresh freshness gate in
    // stampLastRefreshed. Default = a SEEDED wallet that was never stats-refreshed
    // => always refresh, the behaviour every other test assumes. [] now means the
    // wallet has NO seeded_wallets row, which skips the refresh (2026-12-10).
    seededWalletRows: [{ last_refreshed_at: null }] as Array<{ last_refreshed_at: string | null }>,
    // lock + fcl + username-resolve
    lockClaim: true as boolean | "db_saturated",
    fclQuery: (async () => []) as (arg?: any) => Promise<any>,
    // The All Day custody walk (Atlas SearchNftsByOwner via pg_net, #218):
    // null = no answer configured; {status} = Atlas failed with that HTTP status.
    atlas: null as null | { nodes: Array<[string, string, string]>; total: number } | { status: number },
    usernameOutcome: { found: false, reason: "not_found" } as any,
    // captured
    rpcCalls: [] as Array<{ name: string; params: any }>,
    // every builder method call on a wallet_moments_cache read, in order —
    // pins the keyset-paging shape (2026-08-30: no .range, .gt cursor).
    wmcReadCalls: [] as Array<{ method: string; args: any[] }>,
    // Every wallet_moments_cache DELETE, captured by its filters (the whole
    // safety property of a delete) plus the id list it was handed.
    wmcDeletes: [] as Array<{
      options: any
      filters: Array<{ method: string; args: any[] }>
      ids: string[]
    }>,
    // Forces the delete chain to return an error, to drive the partial path.
    deleteError: null as any,
    // wmc_clean_walks upserts (the clean-walk stamp, 2026-09-28) + a forced error.
    cleanWalkUpserts: [] as any[],
    cleanWalkError: null as any,
  }

  function resolveRead(ctx: any) {
    if (ctx.op === "delete") {
      const rec = ctx.deleteRec
      if (state.deleteError) return { data: null, error: state.deleteError, count: null }
      return { data: null, error: null, count: rec ? rec.ids.length : 0 }
    }
    if (ctx.table === "wallet_moments_cache") {
      if (state.cachedError) return { data: null, error: state.cachedError, count: null }
      // countCachedRows() reads `count` (head:true). Default: derive from
      // cachedRows; tests can override via state.cachedCount.
      const count = state.cachedCount != null
        ? state.cachedCount
        : (Array.isArray(state.cachedRows) ? state.cachedRows.length : 0)
      // Emulate keyset paging: `.gt("moment_id", cursor)` then `.limit(n)`.
      let rows = Array.isArray(state.cachedRows) ? [...state.cachedRows] : state.cachedRows
      if (Array.isArray(rows)) {
        if (ctx.gtMomentId != null) rows = rows.filter((r: any) => String(r.moment_id) > ctx.gtMomentId)
        if (ctx.limit != null) rows = rows.slice(0, ctx.limit)
      }
      return { data: rows, error: null, count }
    }
    // seeded_wallets SELECT (the stats freshness probe). The UPDATE that
    // stamps last_refreshed_per_collection sets ctx.op and falls through.
    if (ctx.table === "seeded_wallets" && ctx.op !== "update") {
      return { data: state.seededWalletRows, error: null }
    }
    if (ctx.table === "wmc_clean_walks") return { data: null, error: state.cleanWalkError }
    // seeded_wallets update, everything else
    return { data: null, error: null }
  }

  function makeClient() {
    return {
      from(table: string) {
        const ctx: any = { table, op: "select" }
        const b: any = {}
        for (const m of [
          "select", "eq", "in", "order", "limit", "is", "gte", "lt", "gt",
          "not", "ilike", "upsert", "insert", "delete", "update", "range",
        ]) {
          b[m] = (...a: any[]) => {
            if (m === "update") ctx.op = "update"
            if (m === "upsert" && table === "wmc_clean_walks") state.cleanWalkUpserts.push(a[0])
            if (m === "delete") {
              ctx.op = "delete"
              ctx.deleteRec = { options: a[0], filters: [], ids: [] as string[] }
              if (table === "wallet_moments_cache") state.wmcDeletes.push(ctx.deleteRec)
            }
            if (ctx.op === "delete" && m !== "delete") {
              ctx.deleteRec.filters.push({ method: m, args: a })
              if (m === "in" && a[0] === "moment_id") ctx.deleteRec.ids = a[1].map(String)
            }
            if (table === "wallet_moments_cache" && ctx.op !== "delete") {
              state.wmcReadCalls.push({ method: m, args: a })
              if (m === "gt" && a[0] === "moment_id") ctx.gtMomentId = String(a[1])
              if (m === "limit") ctx.limit = a[0]
            }
            return b
          }
        }
        b.then = (resolve: any) => resolve(resolveRead(ctx))
        return b
      },
      rpc: async (name: string, params: any) => {
        state.rpcCalls.push({ name, params })
        if (name === "upsert_wmc_batch") return state.upsertResult
        if (name === "write_pinnacle_first_read") return state.pinWriteResult ?? { data: params.p_pins.length, error: null }
        // pg_net request id = offset + 1, so the await knows which page it is.
        if (name === "atlas_allday_nfts_by_owner_begin") return { data: params.p_offset + 1, error: null }
        if (name === "atlas_await_owner_page") {
          const a = state.atlas
          if (!a) return { data: { ok: false, status: null, error: "no response" }, error: null }
          if ("status" in a) return { data: { ok: false, status: a.status, error: `HTTP ${a.status}` }, error: null }
          const offset = params.p_request_id - 1
          const nodes = offset === 0 || a.nodes.length > offset ? a.nodes.slice(offset, offset + 100) : a.nodes.slice(0, 100)
          return {
            data: {
              ok: true,
              body: {
                nfts: nodes.map(([id, editionId, serialNumber]: [string, string, string]) => ({ id, editionId, serialNumber })),
                pagination: { totalCount: String(a.total), hasMore: offset + 100 < a.total },
              },
            },
            error: null,
          }
        }
        if (
          name === "backfill_wmc_metadata_from_editions" ||
          name === "backfill_pinnacle_wmc_metadata_from_editions"
        ) {
          return state.backfillResult
        }
        // log_pipeline_run, refresh_seeded_wallet_stats
        return { data: null, error: null }
      },
    }
  }

  return { state, client: makeClient() }
})

vi.mock("@/lib/supabase", () => ({ supabase: H.client, supabaseAdmin: H.client }))
vi.mock("@/lib/chains/flow/flow", () => ({ default: { query: (arg?: any) => H.state.fclQuery(arg) } }))
vi.mock("@/lib/wallet-backfill-lock", () => ({
  walletBackfillLockKey: (slug: string, wallet: string) => `${slug}:${wallet}`,
  claimPipelineLock: async () => H.state.lockClaim === true,
  // Mirrors the real helper: boolean true/false = claimed / held by a sibling;
  // the literal "db_saturated" = the claim was refused by a saturated database.
  claimPipelineLockDetailed: async () =>
    H.state.lockClaim === "db_saturated"
      ? { claimed: false, reason: "db_saturated" }
      : H.state.lockClaim
        ? { claimed: true, reason: "claimed" }
        : { claimed: false, reason: "in_progress" },
  skippedReasonFor: (claim: { reason: string }) =>
    claim.reason === "db_saturated" ? "skipped_db_saturated" : "skipped_in_progress",
  releasePipelineLock: async () => {},
}))
vi.mock("@/lib/chains/flow/topshot-username-resolve", () => ({
  isWalletAddress: (v: string) => /^(0x)?[0-9a-fA-F]{16}$/.test(v.trim()),
  resolveTopShotUsernameCacheAware: async () => H.state.usernameOutcome,
}))
vi.mock("@/lib/chains/flow/allday-cadence", () => ({
  GET_UNLOCKED_MOMENT_DETAILS: "ALLDAY_DETAILS",
  GET_UNLOCKED_MOMENT_DETAILS_RANGE: "ALLDAY_DETAILS_RANGE",
}))
vi.mock("@/lib/chains/flow/cadence/pinnacle-wallet", () => ({
  GET_PINNACLE_PINS_BY_ID: "PINS_BY_ID",
}))

import {
  resolveWalletInput,
  fetchOnChainIds,
  FLOW_429_RETRIES,
  isFlowQueryTimeout,
  isStorageLimitError,
  isComputationLimitError,
  isAccessApiInternalServerError,
  isNoCollectionCapabilityError,
  triggerUfcEnrichmentChain,
  UFC_ENRICH_PAGE_TIMEOUT_MS,
  runIdOnlyBackfill,
  priceNewRows,
  runAllDayDetailsBackfill,
  runPinnacleDetailsBackfill,
  runPaginatedDetailsBackfill,
  CADENCE_ALLDAY,
  CADENCE_PINNACLE,
  CADENCE_GOLAZOS,
  GET_GOLAZOS_MOMENT_DETAILS,
  GET_GOLAZOS_IDS,
  CADENCE_UFC,
  ALLDAY_COLLECTION_UUID,
  PINNACLE_COLLECTION_UUID,
  GOLAZOS_COLLECTION_UUID,
  UFC_COLLECTION_UUID,
} from "@/lib/chains/flow/wallet-backfill-helpers"
import { deleteUnseenWmcRows, unseenDeleteExtra } from "@/lib/chains/flow/wmc-unseen-delete"

// ── helpers ────────────────────────────────────────────────────────────────
function flowIdsResponse(ids: Array<string | number>) {
  const json = JSON.stringify({ type: "Array", value: ids.map(id => ({ value: String(id) })) })
  const b64 = Buffer.from(json, "utf8").toString("base64")
  return { ok: true, status: 200, text: async () => b64 }
}

const CFG = {
  slug: "nfl_all_day",
  collectionUuid: ALLDAY_COLLECTION_UUID,
  cadenceScript: CADENCE_ALLDAY,
  pipelineName: "wallet-backfill-allday",
}
const WALLET = "0xaaaaaaaaaaaaaaaa"

function baseArgs(over: Partial<any> = {}) {
  return {
    config: CFG,
    startedAtIso: "2026-07-13T00:00:00.000Z",
    startedMs: Date.now(),
    wallet: WALLET,
    skipCached: false,
    force: false,
    ...over,
  }
}

function lastLog() {
  const calls = H.state.rpcCalls.filter((c: any) => c.name ==="log_pipeline_run")
  return calls[calls.length - 1]?.params
}

beforeEach(() => {
  H.state.cachedRows = []
  H.state.cachedCount = null
  H.state.cachedError = null
  H.state.upsertResult = { data: { written: 0 }, error: null }
  H.state.backfillResult = { data: 0, error: null }
  H.state.pinWriteResult = null
  H.state.seededWalletRows = [{ last_refreshed_at: null }]
  H.state.lockClaim = true
  H.state.fclQuery = async () => []
  H.state.atlas = null
  H.state.usernameOutcome = { found: false, reason: "not_found" }
  H.state.rpcCalls = []
  H.state.wmcDeletes = []
  H.state.deleteError = null
  H.state.cleanWalkUpserts = []
  H.state.cleanWalkError = null
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co"
  process.env.INGEST_SECRET_TOKEN = "test-ingest-token"
  vi.stubGlobal("fetch", vi.fn())
})

// ── error classifiers (pure) ─────────────────────────────────────────────────

// The real shape of a Flow REST 400 for a script over the computation limit (0xb6f2… 2026-09-29):
// the cause sits behind two InvalidArgument wrappers, several hundred characters in.
const FLOW_1110_BODY = JSON.stringify({
  code: 400,
  message:
    "Invalid Flow argument: failed to execute the script on the execution node execution-002.mainnet28.nodes.onflow.org:3569: " +
    "rpc error: code = InvalidArgument desc = failed to execute script: [Error Code: 1110] failed to execute script at block " +
    "(d763184c226fa09d24709ec2c52135646ece2925ecb3ac84b052cff4f4c524f1): [Error Code: 1110] error caused by: 1 error occurred:\n" +
    "\t* [Error Code: 1101] cadence runtime error: Execution failed:\n --> 6:12\n  let ids = ref!.getIDs()\n\n" +
    "error: computation error: [Error Code: 1110] computation limit exceeded (used: 146171, limit: 100000)",
})

describe("error classifiers", () => {
  it("isFlowQueryTimeout matches the flow_query_timeout marker only", () => {
    expect(isFlowQueryTimeout(new Error("flow_query_timeout: X exceeded 35000ms"))).toBe(true)
    expect(isFlowQueryTimeout("flow_query_timeout raw string")).toBe(true)
    expect(isFlowQueryTimeout(new Error("something else"))).toBe(false)
  })

  it("isStorageLimitError matches 1106 / storage-interaction phrasing", () => {
    expect(isStorageLimitError(new Error("error code 1106"))).toBe(true)
    expect(isStorageLimitError(new Error("max interaction with storage exceeded"))).toBe(true)
    expect(isStorageLimitError(new Error("storage used exceeds the limit"))).toBe(true)
    expect(isStorageLimitError("plain 11060 not a word boundary")).toBe(false)
    expect(isStorageLimitError(new Error("unrelated"))).toBe(false)
  })

  it("isComputationLimitError matches Flow's current 'computation limit exceeded' wording", () => {
    expect(isComputationLimitError(new Error("error: computation error: computation limit exceeded (used: 146171, limit: 100000)"))).toBe(true)
  })

  it("isComputationLimitError matches 1110 / computation-exceeds phrasing", () => {
    expect(isComputationLimitError(new Error("Cadence error 1110"))).toBe(true)
    expect(isComputationLimitError(new Error("computation exceeds limit (100000)"))).toBe(true)
    expect(isComputationLimitError(new Error("nope"))).toBe(false)
  })

  it("isAccessApiInternalServerError needs BOTH the 500 phrase and /v1/scripts", () => {
    expect(isAccessApiInternalServerError(new Error("error=internal server error path=/v1/scripts"))).toBe(true)
    expect(isAccessApiInternalServerError(new Error("error=internal server error"))).toBe(false)
    expect(isAccessApiInternalServerError(new Error("/v1/scripts only"))).toBe(false)
  })

  // ── NON-Error REJECTIONS ─────────────────────────────────────────────────
  //
  // Every classifier is `err instanceof Error ? err.message : String(err)`, and
  // until now only two of the five had ANY non-Error case — so the `String(err)`
  // half was dark for the other three. It is not a hypothetical path: FCL and
  // the Flow REST wrapper both reject with non-Error values in practice.
  //
  // ⚠ WHAT THESE PIN IS A REAL LIMITATION, NOT A FIX. `String(err)` on an
  // OBJECT-shaped rejection yields "[object Object]", so a genuine 1106 arriving
  // as `{ message: "... 1106 ..." }` is NOT classified — and the consequence is
  // operational, not cosmetic: storage/computation-limit wallets are marked
  // `ok: true` with a terminated_reason precisely so they stop counting as
  // pipeline failures, so a missed classification puts a permanently-unfixable
  // mega-wallet back into the failure count forever, where it looks like a
  // regression nobody can clear.
  //
  // These tests deliberately DOCUMENT the current behaviour rather than assert
  // the behaviour I would prefer. Reading `.message` off an object-shaped
  // rejection would change retry-vs-abort on production wallet ingest, which is
  // a behaviour change to make deliberately and measure — not a side effect of a
  // coverage pass. Filed rather than shipped.
  it("classifiers read a raw STRING rejection (the String(err) half)", () => {
    expect(isStorageLimitError("Cadence error code 1106 raised")).toBe(true)
    expect(isComputationLimitError("computation exceeds limit (100000)")).toBe(true)
    expect(isAccessApiInternalServerError("error=internal server error path=/v1/scripts")).toBe(true)
    expect(
      isNoCollectionCapabilityError("Flow script HTTP 400: code = InvalidArgument desc = x"),
    ).toBe(true)
  })

  it("an OBJECT-shaped rejection stringifies to [object Object] and is NOT classified", () => {
    // ⚠ Documented limitation — see the block comment above. If this ever starts
    // returning true, someone has taught the classifiers to read `.message` off
    // a non-Error, which is a deliberate change to ingest retry behaviour and
    // should arrive with a measurement of how many wallets it re-classifies.
    const objectShaped = { message: "Cadence error code 1106: max interaction with storage" }
    expect(isStorageLimitError(objectShaped)).toBe(false)
    expect(isComputationLimitError({ message: "computation exceeds limit (100000)" })).toBe(false)
    expect(
      isAccessApiInternalServerError({ message: "error=internal server error /v1/scripts" }),
    ).toBe(false)
  })

  it("null / undefined rejections are classified as unknown, never as a limit", () => {
    // `String(null)` is "null" and `String(undefined)` is "undefined" — neither
    // matches any pattern, which is the safe direction: an unknown failure must
    // stay a real failure rather than be silently marked ok:true.
    for (const bad of [null, undefined, 0, false]) {
      expect(isStorageLimitError(bad), `${String(bad)} must not read as a storage limit`).toBe(false)
      expect(isComputationLimitError(bad)).toBe(false)
      expect(isAccessApiInternalServerError(bad)).toBe(false)
      expect(isNoCollectionCapabilityError(bad)).toBe(false)
      expect(isFlowQueryTimeout(bad)).toBe(false)
    }
  })

  it("isStorageLimitError is CASE-INSENSITIVE but isAccessApiInternalServerError's shape check is explicit", () => {
    // The storage/computation classifiers lowercase the message first; the other
    // two rely on /i flags instead. Both work, and mixing them up when adding a
    // sixth classifier is the easy mistake — an uppercased upstream message
    // would silently stop matching a non-/i pattern.
    expect(isStorageLimitError(new Error("MAX INTERACTION WITH STORAGE EXCEEDED"))).toBe(true)
    expect(isComputationLimitError(new Error("COMPUTATION EXCEEDS LIMIT (100000)"))).toBe(true)
    expect(isAccessApiInternalServerError(new Error("ERROR=INTERNAL SERVER ERROR /V1/SCRIPTS"))).toBe(true)
    expect(
      isNoCollectionCapabilityError(new Error("FLOW SCRIPT HTTP 400: CODE = INVALIDARGUMENT")),
    ).toBe(true)
  })

  it("isNoCollectionCapabilityError's elapsed gate is checked ON the boundary", () => {
    // ⚠ The guard is `elapsedMs > 10_000`, and a fixture at 4s or 20s passes
    // whether the comparison is `>` or `>=` and whether the constant is 10s or
    // 15s — so the existing cases assert far less about the gate than they look
    // like they do. Exactly 10,000 must still classify (the boundary is
    // exclusive); one millisecond past must not.
    const msg = "Flow script HTTP 400: code = InvalidArgument desc = failed to ex"
    expect(isNoCollectionCapabilityError(new Error(msg), 10_000)).toBe(true)
    expect(isNoCollectionCapabilityError(new Error(msg), 10_001)).toBe(false)
    // A non-numeric elapsed is ignored entirely rather than treated as slow —
    // otherwise omitting the argument would flip the verdict.
    expect(isNoCollectionCapabilityError(new Error(msg), undefined)).toBe(true)
  })

  it("isNoCollectionCapabilityError requires the 400/InvalidArgument shape and fast elapsed", () => {
    const msg = "Flow script HTTP 400: code = InvalidArgument desc = failed to ex"
    expect(isNoCollectionCapabilityError(new Error(msg))).toBe(true)
    expect(isNoCollectionCapabilityError(new Error(msg), 4000)).toBe(true)
    expect(isNoCollectionCapabilityError(new Error(msg), 20000)).toBe(false) // slow → storage-limit class
    expect(isNoCollectionCapabilityError(new Error("Flow script HTTP 500"))).toBe(false)
  })
})

// ── Cadence + UUID constants ─────────────────────────────────────────────────
describe("Cadence scripts and collection UUIDs", () => {
  it("each getIDs() script targets its collection public path", () => {
    expect(CADENCE_ALLDAY).toContain("/public/AllDayNFTCollection")
    expect(CADENCE_PINNACLE).toContain("/public/PinnacleCollection")
    expect(CADENCE_GOLAZOS).toContain("/public/GolazoNFTCollection")
    expect(CADENCE_UFC).toContain("/public/UFC_NFTCollection")
    for (const s of [CADENCE_ALLDAY, CADENCE_PINNACLE, CADENCE_GOLAZOS, CADENCE_UFC]) {
      expect(s).toContain("getIDs()")
    }
  })

  it("Golazos details script borrows the broad CollectionPublic interface (has borrowNFT), not the narrow Collection", () => {
    // The narrow &{NonFungibleToken.Collection} borrow returned nil for ~23 live
    // wallets holding real moments (2026-08-04). CollectionPublic is broader and
    // declares borrowNFT, so it resolves for those wallets too.
    expect(GET_GOLAZOS_MOMENT_DETAILS).toContain("&{NonFungibleToken.CollectionPublic}")
    expect(GET_GOLAZOS_MOMENT_DETAILS).not.toContain("&{NonFungibleToken.Collection}>")
    expect(GET_GOLAZOS_MOMENT_DETAILS).toContain("borrowNFT")
    expect(GET_GOLAZOS_MOMENT_DETAILS).toContain("/public/GolazosNFTCollection")
    expect(GET_GOLAZOS_MOMENT_DETAILS).toContain("/public/GolazoNFTCollection")
  })

  it("exposes the four collection UUIDs verbatim", () => {
    expect(ALLDAY_COLLECTION_UUID).toBe("dee28451-5d62-409e-a1ad-a83f763ac070")
    expect(PINNACLE_COLLECTION_UUID).toBe("7dd9dd11-e8b6-45c4-ac99-71331f959714")
    expect(GOLAZOS_COLLECTION_UUID).toBe("06248cc4-b85f-47cd-af67-1855d14acd75")
    expect(UFC_COLLECTION_UUID).toBe("9b4824a8-736d-4a96-b450-8dcc0c46b023")
  })
})

// ── resolveWalletInput ───────────────────────────────────────────────────────
describe("resolveWalletInput", () => {
  it("rejects an empty input", async () => {
    expect(await resolveWalletInput("   ")).toEqual({ ok: false, error: "wallet field required", input: "" })
  })

  it("passes a 0x address through and prefixes a bare 16-hex address", async () => {
    expect(await resolveWalletInput("0xbd94cade097e50ac")).toEqual({ ok: true, wallet: "0xbd94cade097e50ac" })
    expect(await resolveWalletInput("bd94cade097e50ac")).toEqual({ ok: true, wallet: "0xbd94cade097e50ac" })
  })

  it("resolves a username via the cache-aware resolver", async () => {
    H.state.usernameOutcome = { found: true, walletAddress: "0xdeadbeefdeadbeef" }
    expect(await resolveWalletInput("jamesdillonbond")).toEqual({ ok: true, wallet: "0xdeadbeefdeadbeef" })
  })

  it("returns a structured error when the username can't be resolved", async () => {
    H.state.usernameOutcome = { found: false, reason: "no_match" }
    const out = await resolveWalletInput("ghost")
    expect(out).toEqual({ ok: false, error: "could not resolve username", reason: "no_match", input: "ghost" })
  })
})

// ── fetchOnChainIds ──────────────────────────────────────────────────────────
describe("fetchOnChainIds", () => {
  it("decodes a base64 JSON-CDC array into string ids", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
    expect(await fetchOnChainIds("main(){}", WALLET)).toEqual(["1", "2", "3"])
  })

  it("returns [] when the decoded value array is absent", async () => {
    const b64 = Buffer.from(JSON.stringify({ type: "Array" }), "utf8").toString("base64")
    ;(fetch as any).mockResolvedValue({ ok: true, status: 200, text: async () => b64 })
    expect(await fetchOnChainIds("main(){}", WALLET)).toEqual([])
  })

  it("throws on a non-2xx Flow script response", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 500, text: async () => "boom" })
    await expect(fetchOnChainIds("main(){}", WALLET)).rejects.toThrow(/Flow script HTTP 500/)
  })

  // 2026-10-26. The access node's per-second limit (HTTP 429) is transient: retried, bounded.
  it("retries a 429 and returns the ids from the attempt that succeeds", async () => {
    vi.useFakeTimers()
    try {
      const limited = { ok: false, status: 429, headers: new Headers(), text: async () => '{"code":-32007,"message":"100/second request limit reached"}' }
      ;(fetch as any).mockReset()
      ;(fetch as any).mockResolvedValueOnce(limited).mockResolvedValueOnce(limited).mockResolvedValueOnce(flowIdsResponse([7, 8]))
      const p = fetchOnChainIds("main(){}", WALLET)
      await vi.runAllTimersAsync()
      expect(await p).toEqual(["7", "8"])
      expect((fetch as any).mock.calls.length).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("gives up after FLOW_429_RETRIES more attempts and throws the 429", async () => {
    vi.useFakeTimers()
    try {
      const limited = { ok: false, status: 429, headers: new Headers({ "retry-after": "1" }), text: async () => "100/second request limit reached" }
      ;(fetch as any).mockReset()
      ;(fetch as any).mockResolvedValue(limited)
      const p = fetchOnChainIds("main(){}", WALLET).catch((e) => e)
      await vi.runAllTimersAsync()
      const err = await p
      expect(String(err.message)).toMatch(/Flow script HTTP 429/)
      expect((fetch as any).mock.calls.length).toBe(FLOW_429_RETRIES + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not retry a non-429 failure", async () => {
    ;(fetch as any).mockReset()
    ;(fetch as any).mockResolvedValue({ ok: false, status: 500, text: async () => "boom" })
    await expect(fetchOnChainIds("main(){}", WALLET)).rejects.toThrow(/Flow script HTTP 500/)
    expect((fetch as any).mock.calls.length).toBe(1)
  })

  // 2026-09-29. Flow nests the cause behind two InvalidArgument wrappers; the body was cut at 200
  // characters, which kept only the wrapper, so a script-limit failure could not be classified.
  it("keeps the nested cause of a 400, well past the first 200 characters", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 400, text: async () => FLOW_1110_BODY })
    const err = await fetchOnChainIds("main(){}", WALLET).catch((e) => e)
    // Faithful to production: NEITHER signal survives a 200-character cut.
    expect(FLOW_1110_BODY.indexOf("computation limit exceeded")).toBeGreaterThan(200)
    expect(FLOW_1110_BODY.indexOf("1110")).toBeGreaterThan(200)
    expect(String(err.message)).toContain("computation limit exceeded")
    expect(isComputationLimitError(err)).toBe(true)
    expect(isNoCollectionCapabilityError(err, 1_000)).toBe(false)
  })
})

// ── triggerUfcEnrichmentChain ────────────────────────────────────────────────
describe("triggerUfcEnrichmentChain", () => {
  it("no-ops when the supabase url / ingest token env is missing", async () => {
    delete process.env.INGEST_SECRET_TOKEN
    expect(await triggerUfcEnrichmentChain(WALLET)).toEqual({ pagesFired: 0, totalEnriched: 0, done: false })
  })

  it("walks unkeyed pages by the moment_id keyset until done, summing enriched", async () => {
    ;(fetch as any)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, enriched: 50, done: false, nextAfter: "1582500" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, enriched: 40, done: true, nextAfter: null }) })
    const out = await triggerUfcEnrichmentChain(WALLET)
    expect(out).toEqual({ pagesFired: 2, totalEnriched: 90, done: true })
    const urls = (fetch as any).mock.calls.map((c: any[]) => new URL(String(c[0])))
    // Only NULL-edition_key rows, never an offset: an offset over a set that
    // shrinks as it is enriched skips rows (inbox 2026-11-24T0114Z).
    expect(urls.every((u: URL) => u.searchParams.get("unkeyed") === "1")).toBe(true)
    expect(urls.some((u: URL) => u.searchParams.has("start"))).toBe(false)
    expect(urls[0].searchParams.has("after")).toBe(false)
    expect(urls[1].searchParams.get("after")).toBe("1582500")
  })

  it("gives each page a timeout ABOVE one page of work (the 45 s abort never let page 0 finish)", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout")
    ;(fetch as any).mockResolvedValue({ ok: true, json: async () => ({ ok: true, enriched: 1, done: true }) })
    await triggerUfcEnrichmentChain(WALLET)
    expect(spy).toHaveBeenCalledWith(UFC_ENRICH_PAGE_TIMEOUT_MS)
    expect(UFC_ENRICH_PAGE_TIMEOUT_MS).toBeGreaterThan(45_000)
    expect(UFC_ENRICH_PAGE_TIMEOUT_MS).toBeLessThan(150_000)
    spy.mockRestore()
  })

  it("does not start a page past the caller's deadline", async () => {
    ;(fetch as any).mockResolvedValue({ ok: true, json: async () => ({ ok: true, enriched: 1, done: true }) })
    const out = await triggerUfcEnrichmentChain(WALLET, { deadlineMs: Date.now() + 5_000 })
    expect(fetch).not.toHaveBeenCalled()
    expect(out).toEqual({ pagesFired: 0, totalEnriched: 0, done: false })
  })

  it("stops NOT done when a page reports its writes did not land (ok:false)", async () => {
    ;(fetch as any).mockResolvedValue({ ok: true, json: async () => ({ ok: false, enriched: 50, done: false, nextAfter: "9" }) })
    const out = await triggerUfcEnrichmentChain(WALLET)
    expect(out).toEqual({ pagesFired: 1, totalEnriched: 50, done: false })
  })

  it("breaks (not done) on a non-ok HTTP response", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 502, json: async () => ({}) })
    const out = await triggerUfcEnrichmentChain(WALLET)
    expect(out).toEqual({ pagesFired: 0, totalEnriched: 0, done: false })
  })

  it("breaks (not done) when a page fetch throws", async () => {
    ;(fetch as any).mockRejectedValue(new Error("network down"))
    const out = await triggerUfcEnrichmentChain(WALLET)
    expect(out.done).toBe(false)
    expect(out.pagesFired).toBe(0)
  })

  it("breaks (not done) when the cursor is missing or does not move forward", async () => {
    ;(fetch as any)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, enriched: 3, done: false, nextAfter: "500" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, enriched: 2, done: false, nextAfter: "500" }) })
    const out = await triggerUfcEnrichmentChain(WALLET)
    expect(out).toEqual({ pagesFired: 2, totalEnriched: 5, done: false })
    ;(fetch as any).mockReset()
    ;(fetch as any).mockResolvedValue({ ok: true, json: async () => ({ ok: true, enriched: 3, done: false, nextAfter: null }) })
    expect(await triggerUfcEnrichmentChain(WALLET)).toEqual({ pagesFired: 1, totalEnriched: 3, done: false })
  })
})

// ── stampLastRefreshed stats-refresh gate (2026-07-26) ───────────────────────
// refresh_seeded_wallet_stats wraps holdings_summary(), a CROSS-collection
// aggregate (~290 ms typical, ~21 s / 247 MB on a 152,806-moment whale) — yet
// it was called at the end of EVERY per-collection backfill, so it ran ~11x per
// wallet per day recomputing the same number. 92.9% of backfill runs write zero
// rows and therefore cannot have changed holdings. These pin the gate.
describe("stampLastRefreshed — cross-collection stats refresh gate", () => {
  const statsCalls = () => H.state.rpcCalls.filter((c: any) => c.name === "refresh_seeded_wallet_stats").length

  it("SKIPS the stats refresh when the run wrote nothing and the stats are fresh", async () => {
    H.state.seededWalletRows = [{ last_refreshed_at: new Date(Date.now() - 60_000).toISOString() }]
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    await runIdOnlyBackfill(baseArgs())
    expect(statsCalls()).toBe(0)
  })

  it("still refreshes a zero-write run once the stats age past the window", async () => {
    // cached_fmv_usd drifts as FMV is repriced, so "nothing changed" can never
    // mean "never refresh again" — the skip has to be time-bounded.
    H.state.seededWalletRows = [{ last_refreshed_at: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString() }]
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    await runIdOnlyBackfill(baseArgs())
    expect(statsCalls()).toBe(1)
  })

  it("ALWAYS refreshes when the run actually wrote rows, however fresh the stats are", async () => {
    // This is what keeps last-wins semantics: a real holdings change is never
    // delayed, which is why this is a changed-rows gate and not a time debounce.
    H.state.seededWalletRows = [{ last_refreshed_at: new Date().toISOString() }]
    H.state.upsertResult = { data: { written: 3 }, error: null }
    ;(fetch as any).mockResolvedValue(flowIdsResponse([10, 11, 12]))
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(statsCalls()).toBe(1)
  })

  it("fails open and refreshes when the wallet has never been stats-refreshed", async () => {
    H.state.seededWalletRows = [{ last_refreshed_at: null }]
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    await runIdOnlyBackfill(baseArgs())
    expect(statsCalls()).toBe(1)
  })

  it("does NOT call the stats refresh for a wallet with no seeded_wallets row, even when the run wrote rows", async () => {
    // The RPC's only write is an UPDATE of that row: with no row it computed
    // holdings_summary() and wrote nothing (30 s on an 18,785-Moment wallet, 2026-12-10).
    H.state.seededWalletRows = []
    H.state.upsertResult = { data: { written: 3 }, error: null }
    ;(fetch as any).mockResolvedValue(flowIdsResponse([10, 11, 12]))
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(statsCalls()).toBe(0)
    expect(lastLog().p_extra.terminated_reason).toBe("no_more_moments")
  })

  it("still stamps the per-collection freshness marker even when the stats refresh is skipped", async () => {
    // last_refreshed_per_collection means "we checked", not "something
    // changed" — the multi-collection cron uses it to find stale wallets, so
    // skipping it would strand the wallet.
    H.state.seededWalletRows = [{ last_refreshed_at: new Date().toISOString() }]
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    await runIdOnlyBackfill(baseArgs())
    expect(statsCalls()).toBe(0)
    // The run still completed and logged, i.e. the stamp path was reached.
    expect(lastLog().p_extra.terminated_reason).toBe("no_more_moments")
  })
})

// ── runIdOnlyBackfill ────────────────────────────────────────────────────────
describe("runIdOnlyBackfill", () => {
  it("no-ops with skipped_in_progress when the lock is held", async () => {
    H.state.lockClaim = false
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, scanned: false })
    expect(lastLog().p_extra.terminated_reason).toBe("skipped_in_progress")
  })

  it("no-ops with skipped_db_saturated when the claim was refused by a saturated database (2026-08-30)", async () => {
    H.state.lockClaim = "db_saturated"
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, scanned: false })
    expect(lastLog().p_ok).toBe(true)
    expect(lastLog().p_extra.terminated_reason).toBe("skipped_db_saturated")
    // No chain walk and no write: the whole point is adding zero load.
    expect(fetch).not.toHaveBeenCalled()
    expect(H.state.rpcCalls.some((c: any) => c.name === "upsert_wmc_batch")).toBe(false)
  })

  it("logs no_more_moments for an empty wallet and stamps refresh", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, scanned: true })
    expect(lastLog().p_extra.on_chain_count).toBe(0)
    expect(H.state.rpcCalls.some((c: any) => c.name ==="refresh_seeded_wallet_stats")).toBe(true)
  })

  // 2026-10-27 (code review): an empty getIDs() is a scan only when the proof read agrees.
  describe("empty getIDs() + the empty proof (ufc_strike has a proof script)", () => {
    const UFC = { ...CFG, slug: "ufc_strike", pipelineName: "wallet-backfill-ufc" }
    const intResponse = (n: number) => ({ ok: true, status: 200, text: async () => Buffer.from(JSON.stringify({ type: "Int", value: String(n) }), "utf8").toString("base64") })
    it("proof says 0 → a scan", async () => {
      ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockResolvedValueOnce(intResponse(0))
      expect(await runIdOnlyBackfill(baseArgs({ config: UFC }))).toEqual({ rowsFound: 0, scanned: true })
    })
    it("proof CONTRADICTS the empty list (not_empty) → never a scan", async () => {
      ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockResolvedValueOnce(intResponse(7))
      expect(await runIdOnlyBackfill(baseArgs({ config: UFC }))).toEqual({ rowsFound: 0, scanned: false })
    })
    it("proof read FAILED → never a scan", async () => {
      ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockResolvedValueOnce({ ok: false, status: 429, text: async () => "" })
      expect(await runIdOnlyBackfill(baseArgs({ config: UFC }))).toEqual({ rowsFound: 0, scanned: false })
    })
  })

  it("upserts every id and reports written count when not skipping cache", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([10, 11, 12]))
    H.state.upsertResult = { data: { written: 3 }, error: null }
    const out = await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(out.rowsFound).toBe(3)
    const log = lastLog()
    expect(log.p_rows_written).toBe(3)
    expect(log.p_rows_skipped).toBe(0)
    const upsert = H.state.rpcCalls.find((c: any) => c.name ==="upsert_wmc_batch")
    expect(upsert.params.p_rows).toHaveLength(3)
  })

  it("reads the cache with keyset paging (moment_id > last, no OFFSET) and the Set is complete across pages (2026-08-30)", async () => {
    // 1,500 cached ids → two pages of the 1,000-row reader. LIMIT/OFFSET made
    // page k re-walk k*1000 index entries (O(n²) on a 154k-row whale).
    const ids = Array.from({ length: 1500 }, (_, i) => String(100000 + i))
    H.state.cachedRows = ids.map((moment_id) => ({ moment_id }))
    H.state.wmcReadCalls.length = 0
    ;(fetch as any).mockResolvedValue(flowIdsResponse(ids.map(Number)))
    const out = await runIdOnlyBackfill(baseArgs({ skipCached: true }))
    expect(out.rowsFound).toBe(1500)
    // Every on-chain id was found in the cache → nothing to upsert.
    expect(lastLog().p_rows_skipped).toBe(1500)
    expect(H.state.rpcCalls.some((c: any) => c.name === "upsert_wmc_batch")).toBe(false)
    const calls = H.state.wmcReadCalls
    expect(calls.some((c: any) => c.method === "range")).toBe(false)
    const gts = calls.filter((c: any) => c.method === "gt")
    expect(gts).toHaveLength(1) // first page has no cursor; second page has one
    expect(gts[0].args).toEqual(["moment_id", ids[999]])
    expect(calls.filter((c: any) => c.method === "limit").every((c: any) => c.args[0] === 1000)).toBe(true)
  })

  it("filters already-cached ids when skipCached=true", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([10, 11, 12]))
    H.state.cachedRows = [{ moment_id: "10" }, { moment_id: "11" }]
    H.state.upsertResult = { data: { written: 1 }, error: null }
    const out = await runIdOnlyBackfill(baseArgs({ skipCached: true }))
    expect(out.rowsFound).toBe(3)
    expect(lastLog().p_rows_skipped).toBe(2)
    const upsert = H.state.rpcCalls.find((c: any) => c.name ==="upsert_wmc_batch")
    expect(upsert.params.p_rows).toHaveLength(1)
  })

  // CHANGED 2026-07-25. This test used to assert `p_ok === true` on an upsert
  // failure — it PINNED the silent-data-loss bug: a failing chunk was
  // console.error'd and swallowed, so the run reported success with no counter
  // and the lost rows absent from rows_skipped. 3,497 wallet-backfill runs logged
  // 0 failures across a window that dropped ~37 chunks of up to 200 rows each.
  // A chunk that fetched fine and then failed to write is DATA LOSS and must be
  // visible in pipeline_runs.
  it("a failed upsert chunk marks the run ok=false and is counted, not swallowed", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1]))
    H.state.upsertResult = { data: null, error: { message: "upsert boom" } }
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out.rowsFound).toBe(1)
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_rows_written).toBe(0)
    // the failure is counted...
    expect(log.p_extra.chunk_errors).toBe(1)
    // ...the lost rows are attributed...
    expect(log.p_extra.chunk_rows_lost).toBe(1)
    expect(log.p_extra.first_chunk_error).toBe("upsert boom")
    // ...they show up as skipped (found but never written)...
    expect(log.p_rows_skipped).toBe(1)
    // ...and the error column carries the reason.
    expect(log.p_error).toContain("wmc_upsert_chunk_failures=1")
    expect(log.p_error).toContain("upsert boom")
  })

  it("a clean run reports ok=true with a zero chunk-error count", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    H.state.upsertResult = { data: { written: 2 }, error: null }
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    const log = lastLog()
    expect(log.p_ok).toBe(true)
    expect(log.p_error).toBeNull()
    expect(log.p_extra.chunk_errors).toBe(0)
    expect(log.p_extra.chunk_rows_lost).toBe(0)
    expect(log.p_extra.first_chunk_error).toBeNull()
  })

  it("classifies a storage-limit failure as ok with storage_limit_exceeded", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 500, text: async () => "code 1106 max interaction with storage" })
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, scanned: false })
    expect(lastLog().p_ok).toBe(true)
    expect(lastLog().p_extra.terminated_reason).toBe("storage_limit_exceeded")
  })

  it("classifies a fast 400 InvalidArgument as no_collection_capability", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 400, text: async () => "code = InvalidArgument desc = failed to ex" })
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, scanned: true })
    expect(lastLog().p_extra.terminated_reason).toBe("no_collection_capability")
  })

  it("logs a hard error (ok=false) for an unclassified failure", async () => {
    ;(fetch as any).mockRejectedValue(new Error("totally unexpected"))
    const out = await runIdOnlyBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, scanned: false })
    expect(lastLog().p_ok).toBe(false)
    expect(lastLog().p_extra.terminated_reason).toBe("error")
  })
})

// ── runAllDayDetailsBackfill ─────────────────────────────────────────────────
describe("priceNewRows", () => {
  // 2027-01-01 11:48 AM PT: the populate job held the rows, the one try hit the lock timeout, and the read was "finished".
  const run = async (errors: Array<string | null>, until?: number) => {
    vi.useFakeTimers()
    const asked: string[] = []
    const spy = vi.spyOn(H.client as any, "rpc").mockImplementation((async (name: string) => {
      asked.push(name)
      const e = errors[asked.length - 1]
      return { data: null, error: e ? { message: e } : null }
    }) as any)
    try {
      const p = priceNewRows("0xabc", "t", 1, until == null ? undefined : Date.now() + until)
      await vi.advanceTimersByTimeAsync(60_000)
      return [await p, asked.length]
    } finally {
      spy.mockRestore()
      vi.useRealTimers()
    }
  }
  it("asks again after a lock timeout, at most three times, and never past its deadline", async () => {
    const LOCK = "canceling statement due to lock timeout"
    expect(await run([null])).toEqual([true, 1])
    expect(await run([LOCK, null])).toEqual([true, 2])
    expect(await run([LOCK, LOCK, LOCK, null])).toEqual([false, 3])
    expect(await run([LOCK, null], 5_000)).toEqual([false, 1])
  })
})

describe("runAllDayDetailsBackfill", () => {
  // 2027-01-01: a first read of 2,263 Moments was recorded as finished with every one at $0, for up to 20 minutes.
  it("prices the rows it wrote BEFORE the run is logged; a walk that wrote nothing prices nothing", async () => {
    const names = () => H.state.rpcCalls.map((c: any) => c.name)
    H.state.fclQuery = async () => [["1", "10", "5"], ["2", "11", "6"]]
    H.state.upsertResult = { data: { written: 2 }, error: null }
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out.scanned).toBe(true)
    const at = names().indexOf("reconcile_wmc_fmv_for_wallet")
    expect(at).toBeGreaterThan(names().indexOf("upsert_wmc_batch"))
    expect(at).toBeLessThan(names().indexOf("log_pipeline_run"))

    H.state.rpcCalls = []
    H.state.upsertResult = { data: { written: 0 }, error: null }
    await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(names()).not.toContain("reconcile_wmc_fmv_for_wallet")
  })

  it("no-ops (complete) with skipped_in_progress when the lock is held", async () => {
    H.state.lockClaim = false
    const out = await runAllDayDetailsBackfill(baseArgs())
    // complete (stop polling) but SKIPPED: a caller must not read it as a finished walk (2026-12-13)
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false, skipped: "skipped_in_progress" })
    expect(lastLog().p_extra.terminated_reason).toBe("skipped_in_progress")
  })

  it("no-ops (complete) with skipped_db_saturated when the claim was refused by a saturated database", async () => {
    H.state.lockClaim = "db_saturated"
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false, skipped: "skipped_db_saturated" })
    expect(lastLog().p_extra.terminated_reason).toBe("skipped_db_saturated")
  })

  it("logs no_more_moments (complete) for a wallet with no triples", async () => {
    H.state.fclQuery = async () => []
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: true })
    expect(lastLog().p_extra.mode).toBe("details_allday")
  })

  // ── empty-scan honesty guards (2026-08-04 Golazos shell fix) ───────────────
  // A golazos-style config that opts into the guard.
  const GOLAZOS_CFG = {
    slug: "laliga_golazos",
    collectionUuid: GOLAZOS_COLLECTION_UUID,
    cadenceScript: CADENCE_GOLAZOS,
    detailsCadence: GET_GOLAZOS_MOMENT_DETAILS,
    detailsMode: "details_golazos",
    pipelineName: "wallet-backfill-golazos",
    flagEmptyWithCachedHoldings: true,
    idProbeCadence: GET_GOLAZOS_IDS,
  }

  it("flags a non-array fcl result as ok:false (never a silent empty)", async () => {
    H.state.fclQuery = async () => null // degraded resolve, NOT a real [] array
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, complete: false, nextStartIndex: null, scanned: false })
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.terminated_reason).toBe("non_array_scan_result")
    // must NOT stamp a clean refresh on a failed read
    expect(H.state.rpcCalls.some((c: any) => c.name === "refresh_seeded_wallet_stats")).toBe(false)
  })

  it("flags an empty scan as ok:false when the wallet still has cached holdings (guard on)", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedCount = 1832 // wallet has cached wmc rows but scan returned 0
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out).toEqual({ rowsFound: 0, complete: false, nextStartIndex: null, scanned: false })
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.terminated_reason).toBe("empty_scan_but_cached_holdings")
    expect(log.p_extra.cached_row_count).toBe(1832)
    expect(log.p_extra.mode).toBe("details_golazos")
    // stale wallet must stay stale → no clean refresh stamp
    expect(H.state.rpcCalls.some((c: any) => c.name === "refresh_seeded_wallet_stats")).toBe(false)
  })

  it("does NOT flag a genuinely-empty wallet (guard on, zero cached rows)", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedCount = 0
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: true })
    const log = lastLog()
    expect(log.p_ok).toBe(true)
    expect(log.p_extra.terminated_reason).toBe("no_more_moments")
    // genuine empty DOES stamp a refresh
    expect(H.state.rpcCalls.some((c: any) => c.name === "refresh_seeded_wallet_stats")).toBe(true)
  })

  it("keeps the normal empty path when the guard is OFF even with cached rows (AllDay untouched)", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedCount = 500
    const out = await runAllDayDetailsBackfill(baseArgs()) // CFG = allday, no flag
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: true })
    expect(lastLog().p_ok).toBe(true)
    expect(lastLog().p_extra.terminated_reason).toBe("no_more_moments")
  })

  it("does NOT misroute a Golazos computation-limit into the AllDay paginated path", async () => {
    H.state.fclQuery = async () => { throw new Error("computation exceeds limit (100000)") }
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3])) // getIDs() fits: the details loop is the gap
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out).toEqual({ rowsFound: 0, complete: false, nextStartIndex: null, scanned: false })
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.terminated_reason).toBe("computation_limit_no_paginated_path")
    expect(log.p_extra.mode).toBe("details_golazos")
    // terminated_reason proves the gate blocked the paginated path — had it
    // routed, the reason would be pagination_failed / no_more_moments (paginated).
    expect(log.p_extra.id_probe_count).toBe(3)
    expect(log.p_extra.id_probe_error).toBeNull()
  })

  it("a Golazos wallet whose getIDs() ITSELF is over the limit is the unenumerable wallet property, not a failed run", async () => {
    // 0xb6f2481eba4df97b, 2026-10-09: the details script AND the ID-only probe both hit 1110.
    H.state.fclQuery = async () => { throw new Error("[Error Code: 1110] computation limit exceeded (used: 138344, limit: 100000)") }
    ;(fetch as any).mockResolvedValue({ ok: false, status: 400, text: async () => FLOW_1110_BODY })
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false })
    const log = lastLog()
    expect(log.p_ok).toBe(true)
    expect(log.p_extra.terminated_reason).toBe("unenumerable_getids_over_script_limit")
    expect(log.p_extra.flagged_unenumerable).toBe(true)
    expect(log.p_extra.mode).toBe("details_golazos")
    // probed with the ID-only script, not the details script
    const body = JSON.parse((fetch as any).mock.calls[0][1].body)
    expect(Buffer.from(body.script, "base64").toString("utf8")).toBe(GET_GOLAZOS_IDS)
    // nothing written, and no clean refresh stamped: an unread wallet must never read as "not held"
    expect(H.state.rpcCalls.some((c: any) => c.name === "upsert_wmc_batch")).toBe(false)
    expect(H.state.rpcCalls.some((c: any) => c.name === "refresh_seeded_wallet_stats")).toBe(false)
  })

  it("a probe that fails for any OTHER reason leaves the Golazos run red (a surprise is not a wallet property)", async () => {
    H.state.fclQuery = async () => { throw new Error("computation exceeds limit (100000)") }
    ;(fetch as any).mockResolvedValue({ ok: false, status: 500, text: async () => "boom" })
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out.complete).toBe(false)
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.terminated_reason).toBe("computation_limit_no_paginated_path")
    expect(log.p_extra.id_probe_count).toBeNull()
    expect(String(log.p_extra.id_probe_error)).toContain("HTTP 500")
  })

  it("GET_GOLAZOS_IDS tries the canonical public path, then the legacy one", () => {
    expect(GET_GOLAZOS_IDS.indexOf("/public/GolazosNFTCollection")).toBeGreaterThan(-1)
    expect(GET_GOLAZOS_IDS.indexOf("/public/GolazoNFTCollection")).toBeGreaterThan(GET_GOLAZOS_IDS.indexOf("/public/GolazosNFTCollection"))
    expect(GET_GOLAZOS_IDS).toContain("getIDs()")
  })

  it("does NOT misroute a Golazos access-api 500 into the AllDay paginated path", async () => {
    H.state.fclQuery = async () => { throw new Error("error=internal server error path=/v1/scripts") }
    const out = await runAllDayDetailsBackfill(baseArgs({ config: GOLAZOS_CFG }))
    expect(out).toEqual({ rowsFound: 0, complete: false, nextStartIndex: null, scanned: false })
    expect(lastLog().p_ok).toBe(false)
    expect(lastLog().p_extra.terminated_reason).toBe("access_api_500_no_paginated_path")
  })

  it("STILL routes an AllDay computation-limit into the paginated path (unchanged)", async () => {
    // First (single-shot) fcl.query throws 1110; the paginated path then reads
    // getIDs() via fetch and re-queries ranges. We only assert it ENTERED
    // pagination (mode label), i.e. the gate did not block AllDay.
    let call = 0
    H.state.fclQuery = async () => {
      call++
      if (call === 1) throw new Error("Cadence error 1110 computation exceeds limit")
      return [] // range calls return empty → pagination completes cleanly
    }
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    const out = await runAllDayDetailsBackfill(baseArgs()) // CFG = allday
    expect(String(lastLog().p_extra.mode)).toContain("allday_paginated")
    expect(out.complete).toBe(true)
  })

  it("writes edition_key + serial and runs the post-pass JOIN update", async () => {
    H.state.fclQuery = async () => [
      ["100", "42", "7"],
      ["101", "43", "0"], // serial 0 → null
      ["bad"],            // < 2 elems → skipped
    ]
    H.state.upsertResult = { data: { written: 2 }, error: null }
    H.state.backfillResult = { data: 9, error: null }
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 3, complete: true, nextStartIndex: null, scanned: true })
    const log = lastLog()
    expect(log.p_extra.rows_to_write).toBe(2)
    expect(log.p_extra.post_pass_metadata_updated).toBe(9)
    const upsert = H.state.rpcCalls.find((c: any) => c.name ==="upsert_wmc_batch")
    expect(upsert.params.p_rows[0].edition_key).toBe("42")
    expect(upsert.params.p_rows[0].serial_number).toBe(7)
    expect(upsert.params.p_rows[1].serial_number).toBeNull()
  })

  it("skips cached ids when skipCached=true", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"], ["101", "43", "8"]]
    // The cached row must carry edition_key: skipCached is ENRICHMENT-aware, not
    // presence-only (loadCachedMomentIdsAndKeys -> Map<moment_id, edition_key_present>).
    H.state.cachedRows = [{ moment_id: "100", edition_key: "42" }]
    const out = await runAllDayDetailsBackfill(baseArgs({ skipCached: true }))
    expect(out.rowsFound).toBe(2)
    expect(lastLog().p_extra.skipped_cached).toBe(1)
  })

  // Regression for the Golazos "4,796 rows skipped forever" class: a cached row
  // whose edition_key never got written is NOT enriched, so skipCached must
  // re-walk it. A presence-only Set skipped it on every tick, permanently.
  it("does NOT skip a cached id whose edition_key is still null (re-walks it)", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"], ["101", "43", "8"]]
    H.state.cachedRows = [{ moment_id: "100", edition_key: null }]
    H.state.upsertResult = { data: { written: 2 }, error: null }
    const out = await runAllDayDetailsBackfill(baseArgs({ skipCached: true }))
    expect(out.rowsFound).toBe(2)
    expect(lastLog().p_extra.skipped_cached).toBe(0)
    // both rows are re-written, not just the uncached one
    expect(lastLog().p_extra.rows_to_write).toBe(2)
  })

  it("treats a flow_query_timeout as ok and complete", async () => {
    H.state.fclQuery = async () => { throw new Error("flow_query_timeout: GET_UNLOCKED_MOMENT_DETAILS exceeded 35000ms") }
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false })
    expect(lastLog().p_extra.terminated_reason).toBe("flow_query_timeout")
  })

  it("treats a storage limit as ok and complete", async () => {
    H.state.fclQuery = async () => { throw new Error("error code 1106 max interaction with storage") }
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(lastLog().p_extra.terminated_reason).toBe("storage_limit_exceeded")
    expect(out.complete).toBe(true)
  })

  it("falls through to the paginated path on a computation limit", async () => {
    let call = 0
    H.state.fclQuery = async () => {
      call++
      if (call === 1) throw new Error("Cadence error 1110 computation exceeds limit")
      return [["200", "50", "3"]] // range call
    }
    ;(fetch as any).mockResolvedValue(flowIdsResponse([200])) // getIDs()
    H.state.upsertResult = { data: { written: 1 }, error: null }
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out.complete).toBe(true)
    expect(lastLog().p_extra.recovered_from).toBe("computation_limit_exceeded")
    expect(lastLog().p_extra.mode).toBe("details_allday_paginated")
  })

  it("falls through to the paginated path on an access-api 500", async () => {
    let call = 0
    H.state.fclQuery = async () => {
      call++
      if (call === 1) throw new Error("error=internal server error at /v1/scripts")
      return [["201", "51", "4"]]
    }
    ;(fetch as any).mockResolvedValue(flowIdsResponse([201]))
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(out.complete).toBe(true)
    expect(lastLog().p_extra.recovered_from).toBe("access_api_error_likely_computation_limit")
  })

  it("classifies a fast no-collection-capability error", async () => {
    H.state.fclQuery = async () => { throw new Error("Flow script HTTP 400: code = InvalidArgument desc = failed to ex") }
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(lastLog().p_extra.terminated_reason).toBe("no_collection_capability")
    expect(out.complete).toBe(true)
  })

  it("logs a hard error for an unclassified failure", async () => {
    H.state.fclQuery = async () => { throw new Error("weird explosion") }
    const out = await runAllDayDetailsBackfill(baseArgs())
    expect(lastLog().p_ok).toBe(false)
    expect(lastLog().p_extra.terminated_reason).toBe("error")
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false })
  })

  // See the runIdOnlyBackfill chunk-failure tests — same silent-data-loss class,
  // second of the four upsert sites.
  it("a failed upsert chunk marks the AllDay details run ok=false and counts the loss", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"], ["101", "43", "8"]]
    H.state.upsertResult = { data: null, error: { message: "details boom" } }
    await runAllDayDetailsBackfill(baseArgs())
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.chunk_errors).toBe(1)
    expect(log.p_extra.chunk_rows_lost).toBe(2)
    expect(log.p_error).toContain("wmc_upsert_chunk_failures=1")
  })
})

// ── runPinnacleDetailsBackfill ───────────────────────────────────────────────
// 2026-12-31: list the wallet (Flow REST getIDs), then ask the chain only about pins not cached yet.

describe("runPinnacleDetailsBackfill", () => {
  const pinArgs = (over: Partial<any> = {}) =>
    baseArgs({
      config: {
        slug: "disney_pinnacle",
        collectionUuid: PINNACLE_COLLECTION_UUID,
        cadenceScript: CADENCE_PINNACLE,
        pipelineName: "wallet-backfill-pinnacle",
      },
      ...over,
    })
  /** The wallet on chain: getIDs() lists `held`; the by-id script answers edition 77 for the ids it is asked about. */
  function chain(held: Array<number | string>, opts: { maxWindow?: number; gone?: string[] } = {}) {
    const asked: string[][] = []
    ;(fetch as any).mockResolvedValue(flowIdsResponse(held as any))
    H.state.fclQuery = async (q: any) => {
      expect(q.cadence).toBe("PINS_BY_ID")
      const ids = q.args((v: unknown) => v, {})[1] as string[]
      if (opts.maxWindow && ids.length > opts.maxWindow) throw new Error("[Error Code: 1110] computation limit exceeded (used: 100001, limit: 100000)")
      asked.push(ids)
      return ids.filter((id) => !opts.gone?.includes(id)).map((id) => [id, "77", "5"])
    }
    return asked
  }
  const writes = () => H.state.rpcCalls.filter((c: any) => c.name === "write_pinnacle_first_read")
  const keyed = (...ids: Array<number | string>) => ids.map((i) => ({ moment_id: String(i), edition_key: "k" }))

  it("a held lock is complete (stop polling) but marked skipped, never a finished walk (2026-12-13)", async () => {
    H.state.lockClaim = false
    const out = await runPinnacleDetailsBackfill(pinArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false, skipped: "skipped_in_progress" })
    expect(lastLog().p_extra.terminated_reason).toBe("skipped_in_progress")
  })

  it("asks the chain only about pins not cached and keyed, and stores them complete", async () => {
    const asked = chain([1, 2, 3])
    H.state.cachedRows = [...keyed(1), { moment_id: "2", edition_key: null }]
    const out = await runPinnacleDetailsBackfill(pinArgs({ skipCached: true }))
    expect(asked).toEqual([["2", "3"]])
    expect(writes().map((w: any) => w.params)).toEqual([{ p_wallet: WALLET, p_pins: [["2", "77", "5"], ["3", "77", "5"]] }])
    expect(out).toEqual({ rowsFound: 3, complete: true, nextStartIndex: null, scanned: true })
    const log = lastLog()
    expect(log.p_rows_written).toBe(2)
    expect(log.p_rows_skipped).toBe(1)
    expect(log.p_extra).toMatchObject({ mode: "pinnacle_by_id", on_chain_count: 3, rows_to_write: 2, skipped_cached: 1, pins_read: 2, terminated_reason: "no_more_moments" })
    expect(H.state.rpcCalls.some((c: any) => c.name === "backfill_pinnacle_wmc_metadata_from_editions")).toBe(true)
  })

  it("a wallet with nothing new reads no pin and writes none, and still removes what was sold", async () => {
    const asked = chain([1, 2])
    H.state.cachedRows = keyed(1, 2, 3)
    const out = await runPinnacleDetailsBackfill(pinArgs({ skipCached: true }))
    expect(asked).toEqual([])
    expect(writes()).toHaveLength(0)
    expect(H.state.wmcDeletes.flatMap((d: any) => d.ids)).toEqual(["3"])
    expect(out.scanned).toBe(true)
  })

  it("a full re-read asks about every pin and renews last_seen_at on the ones already held", async () => {
    const asked = chain([1, 2])
    H.state.cachedRows = keyed(1)
    await runPinnacleDetailsBackfill(pinArgs({ skipCached: false }))
    expect(asked).toEqual([["1", "2"]])
    const seen = H.state.rpcCalls.find((c: any) => c.name === "upsert_wmc_batch").params.p_rows
    expect(seen.map((r: any) => [r.moment_id, r.edition_key, r.serial_number])).toEqual([["1", null, null]])
    expect(Date.parse(seen[0].last_seen_at)).toBeGreaterThan(0)
  })

  it("halves the window on a computation limit and still reads every pin", async () => {
    const asked = chain(Array.from({ length: 2_500 }, (_, i) => i + 1), { maxWindow: 600 })
    const out = await runPinnacleDetailsBackfill(pinArgs({ skipCached: true }))
    expect(new Set(asked.flat()).size).toBe(2_500)
    expect(lastLog().p_extra.read_narrowings).toBe(2)
    expect(Math.max(...writes().map((w: any) => w.params.p_pins.length))).toBe(500)
    expect(out.scanned).toBe(true)
  })

  it("a pin sold between the list and the read is not stored, and is not an error", async () => {
    chain([1, 2], { gone: ["2"] })
    const out = await runPinnacleDetailsBackfill(pinArgs())
    expect(writes()[0].params.p_pins).toEqual([["1", "77", "5"]])
    expect(out.scanned).toBe(true)
  })

  it("stops at the caller's deadline with a cursor, deletes nothing and records no scan", async () => {
    chain([7, 8])
    H.state.cachedRows = keyed(7, 9)
    const out = await runPinnacleDetailsBackfill(pinArgs({ skipCached: true, softDeadlineAt: Date.now() - 1 }))
    expect(out).toEqual({ rowsFound: 2, complete: false, nextStartIndex: 1, scanned: false })
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(lastLog().p_extra).toMatchObject({ terminated_reason: "soft_deadline", unseen_delete_skipped: "incomplete_pass" })
  })

  it("a resumed trip: skip-cached looks at every id again, a full re-read starts at its index", async () => {
    let asked = chain([1, 2, 3])
    await runPinnacleDetailsBackfill(pinArgs({ skipCached: true, startIndex: 2 }))
    expect(asked).toEqual([["1", "2", "3"]])
    asked = chain([1, 2, 3])
    await runPinnacleDetailsBackfill(pinArgs({ skipCached: false, startIndex: 2 }))
    expect(asked).toEqual([["3"]])
  })

  it("a failed write marks the run failed, counts the loss and records no scan", async () => {
    chain([1])
    H.state.pinWriteResult = { data: null, error: { message: "pin boom" } }
    const out = await runPinnacleDetailsBackfill(pinArgs())
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra).toMatchObject({ chunk_errors: 1, chunk_rows_lost: 1 })
    expect(log.p_error).toContain("pin boom")
    expect(out.scanned).toBe(false)
  })

  it("an unreadable pin answer is a failed run, and nothing is removed", async () => {
    chain([1])
    H.state.cachedRows = keyed(9)
    H.state.fclQuery = async () => null
    const out = await runPinnacleDetailsBackfill(pinArgs())
    expect(out.scanned).toBe(false)
    expect(lastLog().p_ok).toBe(false)
    expect(H.state.wmcDeletes).toHaveLength(0)
  })

  it("keeps the run ok when the post-pass errors", async () => {
    chain([1])
    H.state.backfillResult = { data: null, error: { message: "post-pass down" } }
    await runPinnacleDetailsBackfill(pinArgs())
    expect(lastLog().p_ok).toBe(true)
    expect(lastLog().p_extra.post_pass_metadata_updated).toBe(0)
  })

  it("an empty list is a scan, and removes nothing (it cannot tell sold from unreadable or set-locked)", async () => {
    chain([])
    H.state.cachedRows = keyed(1)
    const out = await runPinnacleDetailsBackfill(pinArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: true })
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect((fetch as any).mock.calls).toHaveLength(1)
  })

  // Each arm decides whether a failure PAGES (ok=false) or is a known condition of the wallet or the node (ok=true).
  describe("error taxonomy", () => {
    const listFails = (status: number, body: string) => (fetch as any).mockResolvedValue({ ok: false, status, text: async () => body })

    it("a list over the script limit is unenumerable, never a failed run or a scan", async () => {
      listFails(400, FLOW_1110_BODY)
      const out = await runPinnacleDetailsBackfill(pinArgs())
      expect(lastLog().p_ok).toBe(true)
      expect(lastLog().p_extra.terminated_reason).toBe("unenumerable_getids_over_script_limit")
      expect(out.scanned).toBe(false)
    })
    it("control: a pin read that hits the limit at the smallest window is a failed run, not an unenumerable wallet", async () => {
      chain([1], { maxWindow: 0.5 })
      await runPinnacleDetailsBackfill(pinArgs())
      expect(lastLog().p_ok).toBe(false)
      expect(lastLog().p_extra.terminated_reason).toBe("error")
    })
    it("a storage limit is ok and flagged", async () => {
      listFails(400, "max interaction with storage exceeded (1106)")
      await runPinnacleDetailsBackfill(pinArgs())
      expect(lastLog().p_ok).toBe(true)
      expect(lastLog().p_extra).toMatchObject({ terminated_reason: "storage_limit_exceeded", flagged_for_sharded_scan: true })
    })
    it("a fast 400 InvalidArgument is a wallet with no collection: ok, and a scan", async () => {
      listFails(400, "code = InvalidArgument desc = failed to ex")
      const out = await runPinnacleDetailsBackfill(pinArgs())
      expect(lastLog().p_extra.terminated_reason).toBe("no_collection_capability")
      expect(out.scanned).toBe(true)
    })
    it("one 5xx or one timeout is retried; a second timeout is named as one and is ok", async () => {
      chain([1])
      ;(fetch as any).mockReset()
      ;(fetch as any).mockResolvedValueOnce({ ok: false, status: 503, text: async () => "down" }).mockResolvedValue(flowIdsResponse([1]))
      expect((await runPinnacleDetailsBackfill(pinArgs())).scanned).toBe(true)
      ;(fetch as any).mockReset()
      ;(fetch as any).mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"))
      expect((await runPinnacleDetailsBackfill(pinArgs())).scanned).toBe(false)
      expect((fetch as any).mock.calls).toHaveLength(2)
      expect(lastLog().p_ok).toBe(true)
      expect(lastLog().p_extra.terminated_reason).toBe("flow_query_timeout")
    })
    it("anything else is a hard error", async () => {
      listFails(500, "something nobody has seen before")
      await runPinnacleDetailsBackfill(pinArgs())
      expect(lastLog().p_ok).toBe(false)
      expect(lastLog().p_error).toContain("something nobody has seen before")
    })
  })
})

// ── runPaginatedDetailsBackfill (direct) ─────────────────────────────────────
describe("runPaginatedDetailsBackfill", () => {
  const pagArgs = (over: Partial<any> = {}) => ({
    ...baseArgs(),
    parentTerminatedReason: "computation_limit_exceeded",
    parentErrorExcerpt: "boom",
    ...over,
  })

  // 2026-09-29. A wallet whose getIDs() ITSELF exceeds the script limit cannot be enumerated by any
  // script (0xb6f2481eba4df97b, Top Shot's pack-distribution account). That is a property of the
  // wallet, logged with its own reason, not a failed run.
  it("a getIDs() over the script limit is logged as unenumerable, not pagination_failed", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 400, text: async () => FLOW_1110_BODY })
    const out = await runPaginatedDetailsBackfill(pagArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false })
    const log = lastLog()
    expect(log.p_extra.terminated_reason).toBe("unenumerable_getids_over_script_limit")
    expect(log.p_extra.flagged_unenumerable).toBe(true)
    expect(log.p_ok).toBe(true)
    expect(H.state.rpcCalls.some((c: any) => c.name === "upsert_wmc_batch")).toBe(false)
  })

  it("control: any OTHER getIDs() failure is still pagination_failed and ok=false", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 400, text: async () => "Invalid Flow argument: code = InvalidArgument desc = something else" })
    await runPaginatedDetailsBackfill(pagArgs())
    const log = lastLog()
    expect(log.p_extra.terminated_reason).toBe("pagination_failed")
    expect(log.p_ok).toBe(false)
  })

  it("logs no_more_moments when getIDs() returns empty", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    const out = await runPaginatedDetailsBackfill(pagArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false })
    expect(lastLog().p_extra.terminated_reason).toBe("no_more_moments")
  })

  it("short-circuits when every on-chain id is already cached+enriched", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    H.state.cachedRows = [
      { moment_id: "1", edition_key: "a" },
      { moment_id: "2", edition_key: "b" },
    ]
    H.state.backfillResult = { data: 7, error: null }
    const out = await runPaginatedDetailsBackfill(pagArgs({ skipCached: true, force: false }))
    expect(out.complete).toBe(true)
    expect(lastLog().p_extra.terminated_reason).toBe("all_ids_already_enriched")
    expect(lastLog().p_extra.post_pass_metadata_updated).toBe(7)
    // chunk loop bypassed → no range fcl.query
    expect(H.state.rpcCalls.some((c: any) => c.name ==="upsert_wmc_batch")).toBe(false)
  })

  it("walks chunks and upserts (allday range mode)", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([500, 501]))
    H.state.fclQuery = async () => [["500", "60", "1"], ["501", "61", "2"]]
    H.state.upsertResult = { data: { written: 2 }, error: null }
    const out = await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    expect(out).toEqual({ rowsFound: 2, complete: true, nextStartIndex: null, scanned: true })
    const log = lastLog()
    expect(log.p_extra.pagination_chunks).toBe(1)
    expect(log.p_extra.pagination_chunk_errors).toBe(0)
    expect(log.p_extra.chunk_errors).toBe(0)
    expect(log.p_extra.terminated_reason).toBe("no_more_moments")
  })

  // Fourth of the four upsert sites, and the one that most needed this:
  // `pagination_chunk_errors` counts only PAGINATION-fetch failures, so an upsert
  // failure here was invisible on BOTH counters. The chunk fetched fine and the
  // rows were then dropped, so the run must not report success.
  it("a failed upsert chunk marks the paginated run ok=false, distinct from pagination errors", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([500, 501]))
    H.state.fclQuery = async () => [["500", "60", "1"], ["501", "61", "2"]]
    H.state.upsertResult = { data: null, error: { message: "paginated boom" } }
    await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    // the pagination FETCH succeeded — the two counters are independent
    expect(log.p_extra.pagination_chunks).toBe(1)
    expect(log.p_extra.pagination_chunk_errors).toBe(0)
    // ...and the upsert failure is what reddens the run
    expect(log.p_extra.chunk_errors).toBe(1)
    expect(log.p_extra.chunk_rows_lost).toBe(2)
    expect(log.p_error).toContain("wmc_upsert_chunk_failures=1")
    expect(log.p_error).toContain("paginated boom")
  })

  // 2026-12-13 skip-ahead. A fresh pass starts at the first id NOT cached-and-keyed, so a mega-wallet a
  // killed run left 23,374/39,826 done is not re-read from index 0 (and killed at the same place) forever.
  describe("skip-ahead past the cached head", () => {
    const rangeStarts = () => {
      const starts: string[] = []
      H.state.fclQuery = async (opts: any) => {
        const a = typeof opts?.args === "function" ? opts.args((v: unknown) => v, {}) : []
        starts.push(String(a[1]))
        return []
      }
      return starts
    }

    it("a fresh skip-cached pass starts at the first uncached id and counts the head as skipped", async () => {
      ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3, 4]))
      H.state.cachedRows = [{ moment_id: "1", edition_key: "a" }, { moment_id: "2", edition_key: "b" }]
      const starts = rangeStarts()
      const out = await runPaginatedDetailsBackfill(pagArgs({ skipCached: true, force: false }))
      expect(starts).toEqual(["2"])
      expect(out.complete).toBe(true)
      expect(lastLog().p_extra.pagination_skipped_ahead).toBe(2)
      expect(lastLog().p_extra.skipped_cached).toBe(2)
    })

    it("control: a cached row WITHOUT an edition key is not skipped — the walk starts at it", async () => {
      ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
      H.state.cachedRows = [{ moment_id: "1", edition_key: null }, { moment_id: "2", edition_key: "b" }]
      const starts = rangeStarts()
      await runPaginatedDetailsBackfill(pagArgs({ skipCached: true, force: false }))
      expect(starts).toEqual(["0"])
      expect(lastLog().p_extra.pagination_skipped_ahead).toBe(0)
    })

    it("control: only the CONTIGUOUS head is skipped — a cached id after a gap is still walked", async () => {
      ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
      H.state.cachedRows = [{ moment_id: "1", edition_key: "a" }, { moment_id: "3", edition_key: "c" }]
      const starts = rangeStarts()
      await runPaginatedDetailsBackfill(pagArgs({ skipCached: true, force: false }))
      expect(starts).toEqual(["1"])
    })

    it("control: force, or skip_cached off, walks from 0", async () => {
      ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
      H.state.cachedRows = [{ moment_id: "1", edition_key: "a" }, { moment_id: "2", edition_key: "b" }]
      let starts = rangeStarts()
      await runPaginatedDetailsBackfill(pagArgs({ skipCached: true, force: true }))
      expect(starts).toEqual(["0"])
      starts = rangeStarts()
      await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
      expect(starts).toEqual(["0"])
    })

    it("control: a checkpointed round trip resumes at its checkpoint, not past the cache", async () => {
      ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3, 4]))
      H.state.cachedRows = [
        { moment_id: "1", edition_key: "a" }, { moment_id: "2", edition_key: "b" }, { moment_id: "3", edition_key: "c" },
      ]
      const starts = rangeStarts()
      await runPaginatedDetailsBackfill(pagArgs({ skipCached: true, force: false, startIndex: 1 }))
      expect(starts).toEqual(["1"])
      expect(lastLog().p_extra.pagination_skipped_ahead).toBe(0)
    })
  })

  it("marks pagination_failed (ok=false) when every chunk throws", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    H.state.fclQuery = async () => { throw new Error("range call died") }
    const out = await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    expect(out.complete).toBe(false) // isComplete = !allChunksFailed && nextStartIndex===null
    const log = lastLog()
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.terminated_reason).toBe("pagination_failed")
    expect(log.p_extra.pagination_chunk_errors).toBeGreaterThan(0)
  })

  // ── adaptive chunk narrowing on Cadence 1110 (2026-08-28) ──────────────────
  //
  // The exact text mainnet returned on 2026-08-28 for
  // GET_PINNACLE_UNLOCKED_DETAILS_RANGE(0, 250) against 0x8bc1c0249e2ebb3e.
  // Pinned VERBATIM: `isComputationLimitError` matches /\b1110\b/, and a
  // paraphrase would keep these tests green while the real message stopped
  // being recognised.
  const CADENCE_1110 =
    "[Error Code: 1110] failed to execute script at block (e4fe6b): [Error Code: 1110] " +
    "error caused by: 1 error occurred:\n\t* [Error Code: 1101] cadence runtime error: " +
    "Execution failed:\nerror: computation error: [Error Code: 1110] computation limit " +
    "exceeded (used: 100001, limit: 100000)"

  it("NARROWS the window and retries the SAME offset on a computation limit", async () => {
    // 600 ids so the WINDOW actually binds: count = min(activeChunk, remaining),
    // so a 3-id wallet would ask for 3 no matter how wide activeChunk is and the
    // narrowing would be untestable. allday starts at 1000, so the first window
    // is 600 and it 1110s until the halving schedule reaches <= 250 (1000 -> 500
    // -> 250).
    ;(fetch as any).mockResolvedValue(
      flowIdsResponse(Array.from({ length: 600 }, (_, i) => i + 1)),
    )
    const seen: number[] = []
    H.state.fclQuery = async (arg: any) => {
      // args: (arg, t) => [addr, start, count] — capture the width it asked for.
      const args = arg?.args?.((v: any) => v, {}) ?? []
      seen.push(Number(args[2]))
      if (Number(args[2]) > 250) throw new Error(CADENCE_1110)
      return [["1", "10", "1"]]
    }
    H.state.upsertResult = { data: { written: 1 }, error: null }

    const out = await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    const log = lastLog()

    // It recovered instead of writing the wallet off.
    expect(out.complete).toBe(true)
    expect(log.p_ok).toBe(true)
    expect(log.p_extra.pagination_chunks).toBeGreaterThan(0)
    // A narrowing is NOT a chunk error — the offset was retried, not skipped.
    expect(log.p_extra.pagination_chunk_errors).toBe(0)
    expect(log.p_extra.pagination_narrowings).toBeGreaterThan(0)
    // ...and the size it settled on is reported, so the drift stays observable.
    expect(log.p_extra.pagination_chunk_size_final).toBeLessThan(
      log.p_extra.pagination_chunk_size,
    )
    // It narrowed rather than gave up, and every later window reused the
    // learned width instead of re-probing the failing one.
    expect(seen.filter((c) => c > 250).length).toBeGreaterThan(0)
    expect(seen[seen.length - 1]).toBeLessThanOrEqual(250)
  })

  it("gives up at the floor rather than narrowing forever", async () => {
    // Always 1110, at every width. Must terminate, and must report the failure
    // rather than looping until maxDuration kills the route.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    let calls = 0
    H.state.fclQuery = async () => {
      calls++
      if (calls > 40) throw new Error("SAFETY: narrowing did not terminate")
      throw new Error(CADENCE_1110)
    }
    const out = await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    const log = lastLog()

    expect(calls).toBeLessThanOrEqual(40)
    expect(out.complete).toBe(false)
    expect(log.p_ok).toBe(false)
    expect(log.p_extra.terminated_reason).toBe("pagination_failed")
    expect(log.p_extra.pagination_chunk_errors).toBeGreaterThan(0)
  })

  it("does NOT narrow for an error that is not a computation limit", async () => {
    // The control. A generic failure must keep the old behaviour — count it,
    // skip the window — or every unrelated outage becomes a narrowing storm.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    H.state.fclQuery = async () => { throw new Error("range call died") }
    await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    const log = lastLog()
    expect(log.p_extra.pagination_narrowings).toBe(0)
    expect(log.p_extra.pagination_chunk_errors).toBeGreaterThan(0)
  })

  it("reports the narrowing fields even on a clean first-try run", async () => {
    // Absent-vs-zero: an observer asking "how often are we narrowing" must get
    // 0 from a healthy run, never NULL.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([500, 501]))
    H.state.fclQuery = async () => [["500", "60", "1"], ["501", "61", "2"]]
    H.state.upsertResult = { data: { written: 2 }, error: null }
    await runPaginatedDetailsBackfill(pagArgs({ skipCached: false }))
    const log = lastLog()
    expect(Object.keys(log.p_extra)).toEqual(
      expect.arrayContaining(["pagination_narrowings", "pagination_chunk_size_final"]),
    )
    expect(log.p_extra.pagination_narrowings).toBe(0)
    expect(log.p_extra.pagination_chunk_size_final).toBe(log.p_extra.pagination_chunk_size)
  })

  it("breaks on the caller soft deadline and returns a resume cursor", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
    H.state.fclQuery = async () => [["1", "1", "1"]]
    const out = await runPaginatedDetailsBackfill(
      pagArgs({ skipCached: false, softDeadlineAt: Date.now() - 1, startIndex: 0 }),
    )
    expect(out.complete).toBe(false)
    expect(out.nextStartIndex).toBe(0)
    expect(lastLog().p_extra.terminated_reason).toBe("soft_deadline")
  })

  it("logs pagination_failed (ok=false) when the getIDs() fetch throws", async () => {
    ;(fetch as any).mockResolvedValue({ ok: false, status: 500, text: async () => "down" })
    const out = await runPaginatedDetailsBackfill(pagArgs())
    expect(out).toEqual({ rowsFound: 0, complete: true, nextStartIndex: null, scanned: false })
    expect(lastLog().p_ok).toBe(false)
    expect(lastLog().p_extra.terminated_reason).toBe("pagination_failed")
  })
})

// ── delete-not-seen: phantom holdings after a moment LEAVES a wallet ─────────
//
// The defect (2026-09-14, wallet 0x0d79d58c5fe83cdc): wallet_moments_cache is
// only ever written, never pruned on sale/transfer. The sole cleanup is the
// weekly prune_stale_wmc() at last_seen_at > 14 days, so a sold moment inflated
// the dashboard, the /share card and cached_moment_count for ~14-21 days. His
// complete Top Shot pass saw 1,109 moments against 1,159 cached rows.
//
// The load-bearing design claim these pin: the trigger is the OBSERVED ID-SET,
// never last_seen_at. upsert_wmc_batch is change-detecting (it skips a row whose
// edition_key/serial are unchanged and whose last_seen_at is under 24h), so a
// complete pass can confirm every moment and write NOTHING — measured the same
// day on 0xba1a13299beb4b19: found 100, wrote 0. A timestamp-keyed prune would
// have deleted all 100 real, currently-held moments.
describe("deleteUnseenWmcRows (direct)", () => {
  // Driven directly, because the RUNNER-level tests cannot reach two of this
  // helper's own guards: a runner with an empty scan returns before it ever
  // calls the helper, so the helper's empty-observed refusal is unreachable
  // from there and a test that looked like it covered the guard covered the
  // runner's early return instead (caught by mutation, 2026-09-14).
  const call = (over: Partial<Parameters<typeof deleteUnseenWmcRows>[0]> = {}) =>
    deleteUnseenWmcRows({
      wallet: WALLET,
      collectionUuid: ALLDAY_COLLECTION_UUID,
      observedIds: new Set(["1"]),
      pipelineName: "test",
      ...over,
    })

  it("refuses to delete on an EMPTY observed set even with rows cached", async () => {
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "2" }]
    const out = await call({ observedIds: new Set<string>() })
    expect(out).toEqual({ deleted: 0, skippedReason: "empty_observed" })
    expect(H.state.wmcDeletes).toHaveLength(0)
  })

  it("refuses when the diff exceeds 90% of a >100-row wallet", async () => {
    H.state.cachedRows = Array.from({ length: 200 }, (_, i) => ({ moment_id: "m" + i }))
    const out = await call({ observedIds: new Set(["m0", "m1"]) })
    expect(out).toEqual({ deleted: 0, skippedReason: "suspiciously_large" })
    expect(H.state.wmcDeletes).toHaveLength(0)
  })

  it("applies the cap only ABOVE 100 cached rows, so an ordinary sell-off still prunes", async () => {
    H.state.cachedRows = Array.from({ length: 100 }, (_, i) => ({ moment_id: "m" + i }))
    const out = await call({ observedIds: new Set(["m0"]) })
    expect(out.deleted).toBe(99)
    expect(out.skippedReason).toBeUndefined()
  })

  it("uses the caller's cached snapshot instead of re-reading the cache", async () => {
    // A second keyset walk on a 154k-row whale is a full index scan for no new
    // information; the reuse is the reason the delete costs nothing extra.
    H.state.cachedRows = [{ moment_id: "ignored" }]
    H.state.wmcReadCalls = []
    const out = await call({ observedIds: new Set(["a"]), cachedIds: new Set(["a", "b"]) })
    expect(out.deleted).toBe(1)
    expect(H.state.wmcDeletes[0].ids).toEqual(["b"])
    expect(H.state.wmcReadCalls).toHaveLength(0)
  })

  it("reads the cache itself when the caller has no snapshot (skip_cached=false)", async () => {
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "2" }]
    H.state.wmcReadCalls = []
    const out = await call({ observedIds: new Set(["1"]) })
    expect(out.deleted).toBe(1)
    expect(H.state.wmcReadCalls.length).toBeGreaterThan(0)
  })

  it("chunks the id list so a large prune never builds one oversized request", async () => {
    const cached = new Set(Array.from({ length: 450 }, (_, i) => "k" + i))
    // 100 still held (under the >90% cap), 350 to delete at 200/chunk -> 200 + 150.
    const observed = new Set(Array.from({ length: 100 }, (_, i) => "k" + i))
    const out = await call({ observedIds: observed, cachedIds: cached })
    expect(H.state.wmcDeletes.map((d: any) => d.ids.length)).toEqual([200, 150])
    expect(out.deleted).toBe(350)
  })

  it("stops and reports on a failed chunk rather than counting it as deleted", async () => {
    H.state.deleteError = { message: "boom" }
    const out = await call({ observedIds: new Set(["a"]), cachedIds: new Set(["a", "b"]) })
    expect(out.deleted).toBe(0)
    expect(out.error).toContain("boom")
  })

  // ── the clean-walk stamp (2026-09-28) ──────────────────────────────────────
  // wmc_clean_walks is the ONLY record that makes "absent from wmc" mean "not
  // held" (trophy held_state). It must be written on exactly the passes where
  // delete-not-seen really ran, and on none of the others.
  it("stamps a clean walk when the delete ran fully", async () => {
    H.state.cleanWalkUpserts = []
    const out = await call({ observedIds: new Set(["a"]), cachedIds: new Set(["a", "b"]) })
    expect(out.deleted).toBe(1)
    expect(H.state.cleanWalkUpserts).toHaveLength(1)
    expect(H.state.cleanWalkUpserts[0]).toMatchObject({ wallet_address: WALLET, collection_id: ALLDAY_COLLECTION_UUID, observed_count: 1 })
  })

  it("stamps a clean walk when nothing left the wallet", async () => {
    H.state.cleanWalkUpserts = []
    const out = await call({ observedIds: new Set(["a"]), cachedIds: new Set(["a"]) })
    expect(out).toEqual({ deleted: 0 })
    expect(H.state.cleanWalkUpserts).toHaveLength(1)
  })

  it("does NOT stamp an empty-observed or suspiciously-large skip", async () => {
    H.state.cleanWalkUpserts = []
    H.state.cachedRows = [{ moment_id: "1" }]
    await call({ observedIds: new Set<string>() })
    H.state.cachedRows = Array.from({ length: 200 }, (_, i) => ({ moment_id: "m" + i }))
    await call({ observedIds: new Set(["m0"]) })
    expect(H.state.cleanWalkUpserts).toHaveLength(0)
  })

  it("does NOT stamp when a delete chunk failed — sold rows may still be cached", async () => {
    H.state.cleanWalkUpserts = []
    H.state.deleteError = { message: "boom" }
    await call({ observedIds: new Set(["a"]), cachedIds: new Set(["a", "b"]) })
    expect(H.state.cleanWalkUpserts).toHaveLength(0)
  })

  it("a failed stamp is reported, not thrown, and not counted as a failed delete", async () => {
    H.state.cleanWalkError = { message: "stamp down" }
    const out = await call({ observedIds: new Set(["a"]), cachedIds: new Set(["a", "b"]) })
    expect(out.deleted).toBe(1)
    expect(out.error).toBeUndefined()
    expect(unseenDeleteExtra(out)).toMatchObject({ unseen_deleted: 1, clean_walk_stamp_error: "stamp down" })
  })

  it("unseenDeleteExtra always carries unseen_deleted, and a skip says WHY", () => {
    // A skip that reported nothing would read as "nothing had left the wallet".
    expect(unseenDeleteExtra({ deleted: 0 })).toEqual({ unseen_deleted: 0 })
    expect(unseenDeleteExtra({ deleted: 0, skippedReason: "empty_observed" })).toEqual({
      unseen_deleted: 0,
      unseen_delete_skipped: "empty_observed",
    })
  })
})

describe("delete-not-seen (wmc phantom holdings)", () => {
  const deletedIds = () => H.state.wmcDeletes.flatMap((d: any) => d.ids)

  it("deletes exactly the cached ids the complete pass did not observe", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([10, 11]))
    H.state.cachedRows = [{ moment_id: "10" }, { moment_id: "11" }, { moment_id: "12" }]
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(deletedIds()).toEqual(["12"])
    expect(lastLog().p_extra.unseen_deleted).toBe(1)
  })

  it("scopes every delete by wallet AND collection AND an explicit id list", async () => {
    // The whole safety property of a DELETE lives in its filters: a missing or
    // negated predicate removes the complement. Assert the shape, not the count.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([10]))
    H.state.cachedRows = [{ moment_id: "10" }, { moment_id: "99" }]
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(H.state.wmcDeletes).toHaveLength(1)
    const d = H.state.wmcDeletes[0]
    expect(d.options).toEqual({ count: "exact" })
    expect(d.filters.map((f: any) => [f.method, f.args[0]])).toEqual([
      ["eq", "wallet_address"],
      ["eq", "collection_id"],
      ["in", "moment_id"],
    ])
    expect(d.filters[0].args[1]).toBe(WALLET)
    expect(d.filters[1].args[1]).toBe(ALLDAY_COLLECTION_UUID)
    expect(d.filters[2].args[1]).toEqual(["99"])
    // Never a negated filter — .not()/.neq() here deletes the complement.
    expect(d.filters.some((f: any) => f.method === "not" || f.method === "neq")).toBe(false)
  })

  it("a complete pass that WROTE NOTHING deletes nothing when it observed every cached id (the 0xba1a trap)", async () => {
    // found=N, written=0 via the change-detect skip. A prune keyed on
    // "last_seen older than this pass" deletes all N here; this one must not.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "2" }, { moment_id: "3" }]
    H.state.upsertResult = { data: { written: 0 }, error: null }
    await runIdOnlyBackfill(baseArgs({ skipCached: true }))
    expect(lastLog().p_rows_written).toBe(0)
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(lastLog().p_extra.unseen_deleted).toBe(0)
  })

  it("an EMPTY scan never deletes — a degraded read and an emptied wallet are the same result", async () => {
    // A nil capability borrow returns [] exactly like an empty collection, so
    // zero observed ids can never license a delete. The 14-day prune is the
    // backstop for a genuinely emptied wallet.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "2" }]
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(H.state.wmcDeletes).toHaveLength(0)
  })

  it("skips the delete when it would remove >90% of a >100-row wallet", async () => {
    H.state.cachedRows = Array.from({ length: 500 }, (_, i) => ({ moment_id: "m" + i }))
    ;(fetch as any).mockResolvedValue(flowIdsResponse(["m0"]))
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(H.state.wmcDeletes).toHaveLength(0)
    const extra = lastLog().p_extra
    expect(extra.unseen_deleted).toBe(0)
    expect(extra.unseen_delete_skipped).toBe("suspiciously_large")
  })

  it("does NOT apply the >90% cap to a small wallet — selling 2 of 3 is ordinary", async () => {
    // The cap guards a whale against a latent scan bug; it must not block the
    // normal case, or the guard punishes its own success.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1]))
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "2" }, { moment_id: "3" }]
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(deletedIds().sort()).toEqual(["2", "3"])
  })

  it("reports unseen_deleted on EVERY complete pass, including when nothing left", async () => {
    // Absent-vs-zero: an observer keying on unseen_deleted must get 0 from a
    // healthy pass, never NULL.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1]))
    H.state.cachedRows = [{ moment_id: "1" }]
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    expect(Object.keys(lastLog().p_extra)).toContain("unseen_deleted")
    expect(lastLog().p_extra.unseen_deleted).toBe(0)
    expect(lastLog().p_extra.unseen_delete_skipped).toBeUndefined()
  })

  it("surfaces a failed delete chunk instead of reporting the rows as removed", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1]))
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "2" }]
    H.state.deleteError = { message: "delete boom" }
    await runIdOnlyBackfill(baseArgs({ skipCached: false }))
    const extra = lastLog().p_extra
    expect(extra.unseen_deleted).toBe(0)
    expect(String(extra.unseen_delete_error)).toContain("delete boom")
  })

  it("a SKIPPED-cached row was still OBSERVED and is never deleted", async () => {
    // observedIds is built before the skip filter. Keying it on what the pass
    // WROTE instead would delete exactly the rows the skip was protecting.
    H.state.fclQuery = async () => [["1", "e1", "1"], ["2", "e2", "2"]]
    H.state.cachedRows = [
      { moment_id: "1", edition_key: "e1" },
      { moment_id: "2", edition_key: "e2" },
    ]
    await runAllDayDetailsBackfill(baseArgs({ skipCached: true }))
    expect(lastLog().p_extra.skipped_cached).toBe(2)
    expect(H.state.wmcDeletes).toHaveLength(0)
  })

  it("an incomplete paginated pass (soft deadline) never deletes", async () => {
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2, 3]))
    H.state.fclQuery = async () => [["1", "1", "1"]]
    H.state.cachedRows = [{ moment_id: "1" }, { moment_id: "9" }]
    const out = await runPaginatedDetailsBackfill({
      ...baseArgs({ skipCached: false, softDeadlineAt: Date.now() - 1, startIndex: 0 }),
      parentTerminatedReason: "computation_limit_exceeded",
      parentErrorExcerpt: "boom",
    })
    expect(out.complete).toBe(false)
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(lastLog().p_extra.unseen_delete_skipped).toBe("incomplete_pass")
  })

  it("the paginated all-ids-already-enriched exit DOES delete — it is complete and writes nothing", async () => {
    // The found-N/wrote-0 shape again, and the only branch fully-enriched whales
    // ever reach. Skipping it would leave them permanently unprunable.
    ;(fetch as any).mockResolvedValue(flowIdsResponse([1, 2]))
    H.state.cachedRows = [
      { moment_id: "1", edition_key: "a" },
      { moment_id: "2", edition_key: "b" },
      { moment_id: "3", edition_key: "c" },
    ]
    const out = await runPaginatedDetailsBackfill({
      ...baseArgs({ skipCached: true, force: false }),
      parentTerminatedReason: "computation_limit_exceeded",
      parentErrorExcerpt: "boom",
    })
    expect(out.complete).toBe(true)
    expect(lastLog().p_extra.terminated_reason).toBe("all_ids_already_enriched")
    expect(deletedIds()).toEqual(["3"])
  })
})

// ── AllDay LOCKED-moment recovery (studio-platform custody union) ─────────────
//
// The bug (2026-08-08): NFL All Day has no on-chain locking contract, so a
// "locked" moment is held by Dapper and is absent from the wallet's own
// /public/AllDayNFTCollection. getIDs() therefore returns nothing for a wallet
// whose AllDay moments are all locked, and the scan logged ok=true /
// rows_found=0 — indistinguishable from an empty wallet. Real case:
// 0xdcd41c74d2dd0a66 held 5 moments and RPC showed 0.
describe("runAllDayDetailsBackfill — studio custody union", () => {
  const STUDIO_CFG = { ...CFG, studioCustodyHoldings: true }

  // The custody walk now reads Atlas through pg_net (#218); the helper keeps its name.
  function studioResponse(nodes: Array<[string, string, string]>, totalCount: number = nodes.length) {
    H.state.atlas = { nodes, total: totalCount }
  }

  function upsertRows() {
    const call = H.state.rpcCalls.find((c: any) => c.name === "upsert_wmc_batch")
    return call?.params?.p_rows ?? []
  }

  it("recovers locked moments when the chain sees NOTHING (the reported bug)", async () => {
    H.state.fclQuery = async () => []
    studioResponse([
        ["6590418", "2813", "1"],
        ["6605288", "2783", "59"],
        ["5847644", "2392", "355"],
      ])
    H.state.upsertResult = { data: { written: 3 }, error: null }

    const out = await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))

    // Previously this returned rowsFound 0 and wrote nothing.
    expect(out.rowsFound).toBe(3)
    expect(out.complete).toBe(true)
    const rows = upsertRows()
    expect(rows).toHaveLength(3)
    expect(rows[0].moment_id).toBe("6590418")
    expect(rows[0].edition_key).toBe("2813")
    expect(rows[0].serial_number).toBe(1)
  })

  it("keeps on_chain_count honest while reporting what studio added", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"]]
    studioResponse([["200", "43", "8"]])
    H.state.upsertResult = { data: { written: 2 }, error: null }

    await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))

    const extra = lastLog().p_extra
    // on_chain_count must NOT be inflated by custody moments — a future reader
    // has to be able to tell chain truth from Dapper's index.
    expect(extra.on_chain_count).toBe(1)
    expect(extra.holdings_count).toBe(2)
    expect(extra.studio_added).toBe(1)
    expect(extra.studio_ok).toBe(true)
  })

  it("lets the CHAIN win on conflict — studio owner_address can be stale", async () => {
    H.state.fclQuery = async () => [["100", "999", "7"]]
    studioResponse([["100", "111", "42"]])
    H.state.upsertResult = { data: { written: 1 }, error: null }

    await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))

    const rows = upsertRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].edition_key).toBe("999")
    expect(rows[0].serial_number).toBe(7)
    expect(lastLog().p_extra.studio_added).toBe(0)
  })

  // FAIL-SOFT: a studio outage must never break a working on-chain backfill.
  it("still writes the on-chain result when studio fails", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"]]
    H.state.atlas = { status: 503 }
    H.state.upsertResult = { data: { written: 1 }, error: null }

    const out = await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))

    expect(out.rowsFound).toBe(1)
    expect(upsertRows()).toHaveLength(1)
    const extra = lastLog().p_extra
    expect(extra.studio_ok).toBe(false)
    expect(String(extra.studio_error)).toContain("503")
  })

  it("does not call studio at all for collections that have not opted in", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"]]
    studioResponse([["999", "1", "1"]])
    H.state.upsertResult = { data: { written: 1 }, error: null }

    // CFG (no studioCustodyHoldings) — Golazos/Pinnacle behaviour is untouched.
    await runAllDayDetailsBackfill(baseArgs())

    expect(upsertRows()).toHaveLength(1)
    expect(lastLog().p_extra.studio_added).toBeUndefined()
    expect(lastLog().p_extra.studio_ok).toBeUndefined()
    expect(H.state.rpcCalls.some((c: any) => c.name === "atlas_allday_nfts_by_owner_begin")).toBe(false)
  })

  // 2026-11-30: 24 runs in 7 days logged ok:true / no_more_moments with studio_ok:false and nothing
  // written -- an All Day wallet whose moments are all LOCKED read as empty because the one source
  // that can see them had failed. Empty-on-chain + failed custody is a FAILED scan.
  it("a wallet EMPTY ON CHAIN whose custody read FAILED is a failed scan, never an empty wallet", async () => {
    H.state.fclQuery = async () => []
    H.state.atlas = { status: 403 }

    const out = await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))

    expect(out.rowsFound).toBe(0)
    expect(out.scanned).toBe(false) // the route must not record a scan that found 0
    expect(out.complete).toBe(false)
    expect(out.custodyUnread).toBe(true) // the route gives back the wallet's dispatch slot on this
    expect(lastLog().p_ok).toBe(false)
    expect(lastLog().p_extra.terminated_reason).toBe("empty_scan_custody_unread")
    expect(lastLog().p_extra.terminated_reason).not.toBe("no_more_moments")
    // Not stamped refreshed, so the refresh lanes re-walk it.
    expect(H.state.rpcCalls.some((c: any) => c.name === "refresh_seeded_wallet_stats")).toBe(false)
  })

  it("a wallet genuinely empty in BOTH sources still logs the clean empty path", async () => {
    H.state.fclQuery = async () => []
    studioResponse([], 0)

    const out = await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))

    expect(out.rowsFound).toBe(0)
    expect(out.complete).toBe(true)
    expect(lastLog().p_extra.terminated_reason).toBe("no_more_moments")
    expect(lastLog().p_ok).toBe(true)
    expect(out.custodyUnread).toBeUndefined()
  })

  // ── delete-not-seen interaction ────────────────────────────────────────────
  // A LOCKED All Day moment is structurally absent from getIDs(), so to a
  // chain-only observer it is indistinguishable from a sold one. These pin the
  // two halves of that: studio is what makes it visible, and a studio walk that
  // DEGRADED must veto the delete entirely rather than let its silence read as
  // "these moments left the wallet".
  it("keeps a LOCKED moment that only studio can see — it was observed, not departed", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"]]
    studioResponse([["200", "43", "8"]])
    // 100 on chain, 200 locked via studio, 300 genuinely gone.
    H.state.cachedRows = [{ moment_id: "100" }, { moment_id: "200" }, { moment_id: "300" }]

    const out = await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG, skipCached: false }))

    expect(H.state.wmcDeletes.flatMap((d: any) => d.ids)).toEqual(["300"])
    expect(out.scanned).toBe(true) // CONTROL: a healthy custody walk is a scan
  })

  it("does NOT delete when the custody walk degraded — its missing ids are not evidence of a sale", async () => {
    H.state.fclQuery = async () => [["100", "42", "7"]]
    H.state.atlas = { status: 503 }
    H.state.cachedRows = [{ moment_id: "100" }, { moment_id: "200" }]

    const out = await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG, skipCached: false }))

    // 2026-10-27: the same incompleteness means the wallet was not fully read — not a scan.
    expect(out.scanned).toBe(false)
    const extra = lastLog().p_extra
    expect(extra.studio_ok).toBe(false)
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(extra.unseen_deleted).toBe(0)
    expect(extra.unseen_delete_skipped).toBe("studio_custody_walk_degraded")
  })

  it("a collection with NO custody source is not blocked by the studio gate", async () => {
    // The gate must narrow to collections that actually have locked moments, or
    // it silently disables the prune for Golazos/Pinnacle forever.
    H.state.fclQuery = async () => [["100", "42", "7"]]
    H.state.cachedRows = [{ moment_id: "100" }, { moment_id: "300" }]

    await runAllDayDetailsBackfill(baseArgs({ skipCached: false })) // CFG: no studio

    expect(H.state.wmcDeletes.flatMap((d: any) => d.ids)).toEqual(["300"])
    expect(lastLog().p_extra.unseen_delete_skipped).toBeUndefined()
  })
})

// ── emptied tracked wallets: positive proof retires the cache (2026-10-14) ───
//
// An empty getIDs() is never proof (a nil capability reads the same), and the
// 14-day prune skips seeded wallets — so a TRACKED wallet that sold out kept its
// rows forever (0x8e655887a360cc3f: 137 Top Shot rows; 0x6d1f8c18412c6abc's two
// UFC rows kept the UFC enrichment drain failing every 15 min). Only a separate
// read that finds the collection PRESENT with 0 ids may retire them.
function flowIntResponse(n: number) {
  const b64 = Buffer.from(JSON.stringify({ type: "Int", value: String(n) }), "utf8").toString("base64")
  return { ok: true, status: 200, text: async () => b64 }
}

describe("runIdOnlyBackfill — an emptied wallet is retired only on positive proof", () => {
  const UFC_CFG = { slug: "ufc_strike", collectionUuid: UFC_COLLECTION_UUID, cadenceScript: CADENCE_UFC, pipelineName: "wallet-backfill-ufc" }

  it("collection present with 0 ids: every cached row is deleted, scoped to wallet + UFC + an explicit id list", async () => {
    H.state.cachedRows = [{ moment_id: "516620" }, { moment_id: "225189" }]
    ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockResolvedValueOnce(flowIntResponse(0))
    await runIdOnlyBackfill(baseArgs({ config: UFC_CFG }))
    expect(H.state.wmcDeletes).toHaveLength(1)
    expect(H.state.wmcDeletes[0].ids.sort()).toEqual(["225189", "516620"])
    expect(H.state.wmcDeletes[0].filters.map((f: any) => [f.method, f.args[0], f.args[1]]).slice(0, 2)).toEqual([
      ["eq", "wallet_address", WALLET],
      ["eq", "collection_id", UFC_COLLECTION_UUID],
    ])
    expect(lastLog().p_ok).toBe(true)
    expect(lastLog().p_extra).toMatchObject({ on_chain_count: 0, empty_proof: "proven_empty", unseen_deleted: 2 })
  })

  it("no readable collection (-1) is NOT proof: nothing is deleted and the run says why", async () => {
    H.state.cachedRows = [{ moment_id: "1" }]
    ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockResolvedValueOnce(flowIntResponse(-1))
    await runIdOnlyBackfill(baseArgs({ config: UFC_CFG }))
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(lastLog().p_extra).toMatchObject({ empty_proof: "no_collection", unseen_deleted: 0, unseen_delete_skipped: "empty_no_collection" })
  })

  it("a FAILED proof read deletes nothing — a failed read must not become an empty wallet", async () => {
    H.state.cachedRows = [{ moment_id: "1" }]
    ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockRejectedValueOnce(new Error("network down"))
    await runIdOnlyBackfill(baseArgs({ config: UFC_CFG }))
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(lastLog().p_extra).toMatchObject({ empty_proof: "read_failed", unseen_deleted: 0 })
  })

  it("a collection with no proof script (All Day: locked moments are invisible to getIDs) is never retired", async () => {
    H.state.cachedRows = [{ moment_id: "1" }]
    ;(fetch as any).mockResolvedValue(flowIdsResponse([]))
    await runIdOnlyBackfill(baseArgs()) // CFG = nfl_all_day
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect((fetch as any).mock.calls).toHaveLength(1) // no proof read was even attempted
    expect(lastLog().p_extra).toMatchObject({ empty_proof: "no_proof_script", unseen_deleted: 0 })
  })

  it("a failed retire fails the run — the rows it meant to remove are still there", async () => {
    H.state.cachedRows = [{ moment_id: "1" }]
    H.state.deleteError = { message: "boom" }
    ;(fetch as any).mockResolvedValueOnce(flowIdsResponse([])).mockResolvedValueOnce(flowIntResponse(0))
    await runIdOnlyBackfill(baseArgs({ config: UFC_CFG }))
    expect(lastLog().p_ok).toBe(false)
    expect(lastLog().p_error).toContain("unseen-delete: boom")
  })
})

describe("deleteUnseenWmcRows — emptyProven", () => {
  const call = (over: Partial<Parameters<typeof deleteUnseenWmcRows>[0]> = {}) =>
    deleteUnseenWmcRows({ wallet: WALLET, collectionUuid: UFC_COLLECTION_UUID, observedIds: new Set<string>(), pipelineName: "test", ...over })

  it("retires every cached row, past the >90 % cap (the cap guards a scan bug; this is a second read)", async () => {
    H.state.cachedRows = Array.from({ length: 200 }, (_, i) => ({ moment_id: "m" + i }))
    H.state.cleanWalkUpserts = []
    const out = await call({ emptyProven: true })
    expect(out.deleted).toBe(200)
    expect(H.state.cleanWalkUpserts[0]).toMatchObject({ observed_count: 0 })
  })

  it("without the flag an empty set is still refused", async () => {
    H.state.cachedRows = [{ moment_id: "1" }]
    expect(await call()).toEqual({ deleted: 0, skippedReason: "empty_observed" })
    expect(await call({ emptyProven: false })).toEqual({ deleted: 0, skippedReason: "empty_observed" })
  })

  it("the flag does not lift the cap on a NON-empty walk", async () => {
    H.state.cachedRows = Array.from({ length: 200 }, (_, i) => ({ moment_id: "m" + i }))
    const out = await call({ observedIds: new Set(["m0"]), emptyProven: true })
    expect(out).toEqual({ deleted: 0, skippedReason: "suspiciously_large" })
  })
})

describe("deleteUnseenWmcRows — confirmCompleteness past the cap (2026-10-14)", () => {
  const big = () => Array.from({ length: 200 }, (_, i) => ({ moment_id: "m" + i }))
  const call = (confirm?: () => Promise<number | null>) =>
    deleteUnseenWmcRows({ wallet: WALLET, collectionUuid: UFC_COLLECTION_UUID, observedIds: new Set(["m0", "m1"]), pipelineName: "test", confirmCompleteness: confirm })

  it("an independent count equal to the observed size lets the delete through and says so", async () => {
    H.state.cachedRows = big()
    const out = await call(async () => 2)
    expect(out.deleted).toBe(198)
    expect(out.capConfirmed).toBe(true)
    expect(unseenDeleteExtra(out)).toMatchObject({ unseen_deleted: 198, unseen_delete_cap_confirmed: true })
  })

  it("a different count, a null or a throw keeps the skip", async () => {
    for (const c of [async () => 3, async () => null, async () => { throw new Error("down") }]) {
      H.state.cachedRows = big()
      H.state.wmcDeletes = []
      expect(await call(c as () => Promise<number | null>)).toEqual({ deleted: 0, skippedReason: "suspiciously_large" })
      expect(H.state.wmcDeletes).toHaveLength(0)
    }
  })

  it("is never consulted when the cap does not trip", async () => {
    H.state.cachedRows = [{ moment_id: "m0" }, { moment_id: "m1" }, { moment_id: "x" }]
    let calls = 0
    const out = await call(async () => { calls++; return 2 })
    expect(out.deleted).toBe(1)
    expect(calls).toBe(0)
  })
})


// ── #191: All Day partial sell-off on a tracked wallet (2026-10-14) ──────────
// 0x6d1f8c18412c6abc: 147 All Day rows cached, 2 held (both studio-custodied),
// skipped as suspiciously_large forever. Confirmed only when the custody walk is
// complete AND an independent on-chain getIDs() count equals the walk's on-chain half.
describe("runAllDayDetailsBackfill — cap confirmation (#191)", () => {
  const STUDIO_CFG = { ...CFG, studioCustodyHoldings: true }
  const route = (onChainCount: number | Error, studioNodes: Array<[string, string, string]>, totalCount?: number) => {
    let countCalls = 0
    ;(fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("rest-mainnet.onflow.org/v1/scripts")) {
        countCalls++
        if (onChainCount instanceof Error) throw onChainCount
        return flowIntResponse(onChainCount)
      }
      return { ok: false, status: 599, text: async () => "unexpected fetch" }
    })
    H.state.atlas = { nodes: studioNodes, total: totalCount ?? studioNodes.length }
    return () => countCalls
  }
  const cached150 = () => Array.from({ length: 150 }, (_, i) => ({ moment_id: String(1000 + i), edition_key: "e" }))

  it("custody walk complete + independent on-chain count equal → the sold rows are retired", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedRows = [...cached150(), { moment_id: "1", edition_key: "e" }, { moment_id: "2", edition_key: "e" }]
    const calls = route(0, [["1", "10", "5"], ["2", "11", "6"]])
    H.state.upsertResult = { data: { written: 2 }, error: null }
    await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))
    expect(calls()).toBe(1)
    const ids = H.state.wmcDeletes.flatMap((d: any) => d.ids)
    expect(ids).toHaveLength(150)
    expect(ids).not.toContain("1")
    expect(lastLog().p_extra).toMatchObject({ unseen_deleted: 150, unseen_delete_cap_confirmed: true })
  })

  it("an on-chain count that differs from the walk keeps the skip", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedRows = cached150()
    route(3, [["1", "10", "5"]])
    await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(lastLog().p_extra).toMatchObject({ unseen_deleted: 0, unseen_delete_skipped: "suspiciously_large" })
  })

  it("a TRUNCATED custody walk (studio.ok = false) deletes nothing and the chain is not even asked", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedRows = cached150()
    const calls = route(0, [["1", "10", "5"]], 5000) // totalCount far above what was returned
    await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))
    expect(H.state.wmcDeletes).toHaveLength(0)
    expect(calls()).toBe(0)
  })

  it("a failed count read keeps the skip", async () => {
    H.state.fclQuery = async () => []
    H.state.cachedRows = cached150()
    route(new Error("down"), [["1", "10", "5"]])
    await runAllDayDetailsBackfill(baseArgs({ config: STUDIO_CFG }))
    expect(H.state.wmcDeletes).toHaveLength(0)
  })
})
