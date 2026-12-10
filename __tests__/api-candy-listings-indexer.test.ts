import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeInstrumentedSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type RecordedRpcCall,
} from "./helpers/route-harness"

// Deep-drive of GET/POST /api/candy-listings-indexer — the Candy (Solana / Magic
// Eden) secondary-LISTINGS (ask) indexer. The sweep runs inside after(). We mock
// the two Solana seams (@/lib/chains/solana/das solUsd, @/lib/chains/solana/normalize
// consts + candyMeSymbolReady) so the ME-listings -> wmc/edition resolution ->
// candy_listings upsert -> deactivation ladder runs unmodified. Pinned:
//   - auth: no token -> 401, defers nothing;
//   - discovery gate: while candyMeSymbolReady() is false the route 202s
//     discovery_pending and logs skip_reason WITHOUT running after();
//   - happy ask: exact candy_listings row (USD from price*rate, is_active true,
//     edition resolved via wmc->editions), sweep_complete true (a short page ends
//     the sweep so deactivation runs), log ok=true with found/upserted=1;
//   - skips: a price<=0 listing is dropped before any wmc lookup, and a non-Candy
//     mint (wmc miss) is dropped — neither is found/upserted;
//   - a fatal ME listings error logs ok=false with the HTTP message.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
  ready: true,
  rate: 150 as number | null,
  sets: [{ key: "base26", meSymbol: "candy-mlb-icons", editionKeyPrefix: null }] as any[],
  packSyncCalls: [] as any[],
  packSync: (async () => ({ seen: 0, live: 0 })) as (opts: any) => Promise<{ seen: number; live: number }>,
  // Card-ask chain verdict (lib/candy/magic-eden-card-ask-chain.ts, 2026-12-09). Default: the chain
  // judged nothing (every mint unknown) — the pre-rule behaviour every older test here pins.
  chainCalls: [] as string[][],
  chain: ((mints: string[]) => ({ live: new Set<string>(), dead: new Set<string>(), unknown: mints.length, calls: mints.length ? 1 : 0, error: null as string | null })) as (mints: string[]) => any,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
// Base set only by default (later sets: 2026-11-08 tests below).
vi.mock("@/lib/chains/solana/candy-sets", () => ({ get CANDY_SETS() { return state.sets } }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy(
    {},
    { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] },
  ),
}))
// The escrow rule itself is tested in lib-candy-product-pack-asks; here only WHEN the indexer judges a set.
vi.mock("@/lib/candy/product-pack-asks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/candy/product-pack-asks")>()),
  syncProductPackAsks: async (_db: unknown, opts: any) => { state.packSyncCalls.push(opts); return state.packSync(opts) },
}))
vi.mock("@/lib/candy/magic-eden-card-ask-chain", () => ({
  judgeMagicEdenCardAsksOnChain: async (mints: string[]) => { state.chainCalls.push([...mints]); return state.chain([...mints]) },
}))
vi.mock("@/lib/chains/solana/das", () => ({
  solUsd: async () => state.rate,
}))
vi.mock("@/lib/chains/solana/normalize", () => ({
  CANDY_MLB_ME_SYMBOL: "candy-mlb-icons",
  CANDY_MLB_SLUG: "candy_mlb",
  CANDY_MLB_UUID: "209ade70-32c5-4470-bc7c-4793d660f713",
  candyMeSymbolReady: () => state.ready,
}))

process.env.INGEST_SECRET_TOKEN = "candy-token"
const { GET, POST } = await import("@/app/api/candy-listings-indexer/route")

const CANDY_UUID = "209ade70-32c5-4470-bc7c-4793d660f713"

interface MeListing {
  pdaAddress?: string
  tokenMint?: string
  seller?: string
  auctionHouse?: string
  price?: number
  tokenSize?: number
  expiry?: number
}

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
const SOLD_RPC = "rpc:candy_retire_listings_sold_since_seen"
const MOVED_RPC = "rpc:candy_retire_listings_owner_moved"
const MOVED_PDAS_RPC = "rpc:candy_listing_owner_moved_pdas"
function install(fixtures: Fixtures) {
  // Default: the sold-since-seen pass ran and retired nothing. Tests that
  // exercise it pass their own `rpc:candy_retire_listings_sold_since_seen`.
  const spy = makeInstrumentedSupabaseFixture({
    [SOLD_RPC]: { data: { cards_retired: 0, packs_retired: 0 }, error: null },
    [MOVED_RPC]: { data: { cards_retired: 0, packs_retired: 0, cards_cleared: 0, packs_cleared: 0 }, error: null },
    [MOVED_PDAS_RPC]: { data: [], error: null },
    ...fixtures,
  })
  state.sb = spy.fixture
  return spy
}

function req(headers?: Record<string, string>): NextRequest {
  return new NextRequest("https://t/api/candy-listings-indexer", {
    method: "POST",
    headers: new Headers(headers ?? { authorization: "Bearer candy-token" }),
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

let fetchMock: ReturnType<typeof installFetchMock> | null = null
afterEach(() => {
  fetchMock?.restore()
  fetchMock = null
})
beforeEach(() => {
  state.sets = [{ key: "base26", meSymbol: "candy-mlb-icons", editionKeyPrefix: null }]
  state.packSyncCalls = []
  state.packSync = async () => ({ seen: 0, live: 0 })
  state.chainCalls = []
  state.chain = (mints: string[]) => ({ live: new Set<string>(), dead: new Set<string>(), unknown: mints.length, calls: mints.length ? 1 : 0, error: null })
  process.env.INGEST_SECRET_TOKEN = "candy-token"
  state.afterCbs.length = 0
  state.ready = true
  state.rate = 150
})

describe("candy-listings-indexer — discovery gate + auth", () => {
  it("401s without the token and defers nothing", async () => {
    install({})
    const res = await POST(new NextRequest("https://t/api/candy-listings-indexer", { method: "POST" }))
    expect(res.status).toBe(401)
    expect(state.afterCbs).toHaveLength(0)
  })

  it("202s discovery_pending (no after() sweep) while the ME symbol is not ready", async () => {
    state.ready = false
    const spy = install({})
    const res = await POST(req())
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ accepted: false, skipped: "discovery_pending", collection: "candy_mlb" })
    expect(state.afterCbs).toHaveLength(0)
    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_collection_slug: "candy_mlb" })
    expect((log?.p_extra as Record<string, unknown>).skip_reason).toBe("discovery_pending")
  })
})

describe("candy-listings-indexer — sweep ladder", () => {
  it("upserts an exact USD candy_listings row for a resolvable Candy ask + logs a complete sweep", async () => {
    const listings: MeListing[] = [
      // price<=0 is dropped BEFORE any wmc lookup (guard branch).
      { pdaAddress: "pda0", tokenMint: "mint0", price: 0 },
      { pdaAddress: "pda1", tokenMint: "mint1", price: 0.5, seller: "0xsell", auctionHouse: "ah", tokenSize: 1, expiry: 0 },
    ]
    fetchMock = installFetchMock([jsonRoute("/listings", listings), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "mint1", edition_key: "candy-mlb:trout" }], error: null },
      editions: { data: [{ id: "ed-trout", external_id: "candy-mlb:trout" }], error: null },
      // upsert (error null) -> deactivation update (data []) -> expiry update (data []).
      candy_listings: [{ error: null }, { data: [] }, { data: [] }],
    })

    const res = await POST(req())
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ accepted: true, collection: "candy_mlb" })
    await runDeferred()

    const upsert = (spy.writes.candy_listings ?? []).find((w) => w.method === "upsert")
    expect(upsert?.rows).toHaveLength(1)
    expect(upsert?.rows[0]).toMatchObject({
      pda_address: "pda1",
      token_mint: "mint1",
      edition_id: "ed-trout",
      collection_id: CANDY_UUID,
      seller: "0xsell",
      auction_house: "ah",
      price_sol: 0.5,
      price_usd: 84, // 0.5 SOL * 150 * 1.12 — an ask at what its buyer pays (royalty + ME fee on top; buyer-paid basis 2026-11-21)
      token_size: 1,
      expiry: null, // expiry 0 -> null
      is_active: true,
    })

    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({
      p_ok: true,
      p_rows_found: 1, // the price<=0 listing excluded
      p_rows_written: 1,
      p_collection_slug: "candy_mlb",
    })
    expect((log?.p_extra as Record<string, unknown>).sweep_complete).toBe(true)
    expect((log?.p_extra as Record<string, unknown>).sol_usd).toBe(150)
  })

  // R123 (2026-09-20): rejected writes used to be console.logged (the upserts) or
  // read as "[] = nothing to deactivate" (the three deactivation updates were
  // destructured as `{ data }` only), and the run row said ok=true either way.
  // Mutation-checked: restoring the hardcoded `true, null` reds both arms on p_ok.
  it("R123: a rejected candy_listings upsert fails the run row and names the table (the sweep still completes)", async () => {
    const listings: MeListing[] = [
      { pdaAddress: "pda1", tokenMint: "mint1", price: 0.5, seller: "0xsell", auctionHouse: "ah", tokenSize: 1, expiry: 0 },
    ]
    fetchMock = installFetchMock([jsonRoute("/listings", listings), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "mint1", edition_key: "candy-mlb:trout" }], error: null },
      editions: { data: [{ id: "ed-trout", external_id: "candy-mlb:trout" }], error: null },
      // upsert REJECTED -> deactivation update (data []) -> expiry update (data []).
      candy_listings: [{ data: null, error: { message: "upsert boom" } }, { data: [] }, { data: [] }],
    })
    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: false, p_rows_written: 0, p_rows_skipped: 1 })
    expect(String(log?.p_error)).toContain("candy_listings upsert: upsert boom")
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.write_errors).toBe(1)
    expect(extra.sweep_complete).toBe(true) // the sweep ran to the end; the WRITE failed
  })

  it("R123: a rejected expiry deactivation is not \"nothing expired\": deactivated stays 0 and the run fails", async () => {
    const listings: MeListing[] = [
      { pdaAddress: "pda1", tokenMint: "mint1", price: 0.5, seller: "0xsell", auctionHouse: "ah", tokenSize: 1, expiry: 0 },
    ]
    fetchMock = installFetchMock([jsonRoute("/listings", listings), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "mint1", edition_key: "candy-mlb:trout" }], error: null },
      editions: { data: [{ id: "ed-trout", external_id: "candy-mlb:trout" }], error: null },
      // upsert ok -> (no ended mints, so no per-slice deactivation) -> expiry update REJECTED.
      candy_listings: [{ error: null }, { data: null, error: { message: "expire boom" } }],
    })
    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: false, p_rows_written: 1 })
    expect(String(log?.p_error)).toContain("candy_listings expire: expire boom")
    expect((log?.p_extra as Record<string, unknown>).deactivated).toBe(0)
  })

  it("drops a non-Candy mint (wmc miss) — nothing found or upserted", async () => {
    const listings: MeListing[] = [
      { pdaAddress: "pdaX", tokenMint: "mintX", price: 1.2 },
    ]
    fetchMock = installFetchMock([jsonRoute("/listings", listings), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [], error: null }, // not a Candy mint
      candy_listings: [{ data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    expect((spy.writes.candy_listings ?? []).some((w) => w.method === "upsert")).toBe(false)
    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0, p_rows_written: 0 })
  })

  it("a fatal ME listings error logs ok=false with the HTTP message", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", { error: "boom" }, { status: 500, ok: false }), jsonRoute("/activities", [])])
    const spy = install({})

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("ME listings HTTP 500")
  })

  it("GET is a supported entrypoint (same sweep as POST)", async () => {
    const res = await GET(new NextRequest("https://t/api/candy-listings-indexer", { method: "GET" }))
    expect(res.status).toBe(401) // no auth header -> 401, exercises the GET export
  })
})

// ---------------------------------------------------------------------------
// Evidence-based deactivation (rewritten 2026-07-27, after a live incident).
//
// The original rule was "any active row this sweep did not see is dead", which
// is only sound if the sweep is a census. Magic Eden's listings endpoint is not
// one: it answered 420 for this collection at 21:38Z, SEVEN at 00:35Z and 22 at
// 03:35Z, while the chain showed only 6 delists and 8 sales in that window. The
// 00:35Z tick deactivated 419 standing asks and collapsed candy_listing_floor
// to 7 rows. A ratio guard was tried and was ALSO not enough — after one bad
// tick the "book we already hold" that a ratio compares against is itself the
// damaged number.
//
// So a listing is only deactivated on POSITIVE evidence: an explicit `delist`
// or a fill in the activities feed, or its own expiry.
// ---------------------------------------------------------------------------
describe("candy-listings-indexer — mint resolution is BATCHED per page, not per listing", () => {
  // 🚨 WHY THIS IS PINNED. This sweep's cost is ROUND-TRIP COUNT, not query cost.
  // Each wmc probe is an Index Only Scan at ~1.4ms / 3 buffers — cheap — but
  // issued one-per-listing it became ~1,600 SEQUENTIAL Vercel→Supabase round
  // trips. Measured: every successful run on record took 375–391s against a 300s
  // maxDuration, i.e. over budget by design, which is why terminal rows were rare
  // and the PUBLIC /insights/candy-mlb board went 44 h stale.
  //
  // ⚠ Nothing else can catch a regression here. Reverting to per-listing lookups
  // keeps every other test green — the DATA is identical, only the number of
  // trips changes — so this counts the trips directly. A correctness test cannot
  // see a performance contract.
  it("issues ONE wallet_moments_cache query for a whole page of distinct mints", async () => {
    const N = 25
    const listings: MeListing[] = Array.from({ length: N }, (_, i) => ({
      pdaAddress: `pda${i}`,
      tokenMint: `mint${i}`,
      price: 1 + i,
    }))
    fetchMock = installFetchMock([jsonRoute("/listings", listings), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [], error: null }, // none are Candy cards
      candy_packs: { data: [], error: null },
      candy_listings: [{ data: [] }, { data: [] }],
    })

    // Count from() calls per table by wrapping the installed fixture.
    const fromCalls: Record<string, number> = {}
    const f = spy.fixture as { from: (t: string) => unknown }
    const baseFrom = f.from.bind(f)
    f.from = (t: string) => {
      fromCalls[t] = (fromCalls[t] ?? 0) + 1
      return baseFrom(t)
    }

    await POST(req())
    await runDeferred()

    // Not vacuous: the page really did carry N distinct mints.
    expect(listings.length).toBe(N)
    // One page → one wmc query. Per-listing resolution would make this N.
    expect(
      fromCalls["wallet_moments_cache"] ?? 0,
      `expected ONE batched wmc query for ${N} mints, got ${fromCalls["wallet_moments_cache"]} — ` +
        `resolution has regressed to per-listing round trips`,
    ).toBe(1)
    // Same contract for the sealed-pack fallback.
    expect(fromCalls["candy_packs"] ?? 0).toBeLessThanOrEqual(1)
  })
})

describe("candy-listings-indexer — every Magic Eden call is time-bounded", () => {
  // 🚨 WHY. `fetch()` has NO default timeout. Both ME calls were bare fetches, so
  // an upstream that accepts the connection and holds it open consumed the whole
  // 300s `maxDuration` — and a KILLED lambda writes no terminal `pipeline_runs`
  // row at all, so the failure was invisible and read as "the cron never fired".
  // Measured 2026-08-27: 15 invocation heartbeats in 48h, ONE terminal row, and a
  // Vercel `Task timed out after 300 seconds`, while the PUBLIC /insights/candy-mlb
  // board served asks 44 HOURS stale.
  //
  // ⚠ The property is asserted on the REQUEST INIT, not on the source text. A
  // source grep would be satisfied by the comment you are reading — this file's
  // sibling guard was enrolled in exactly that trap the same day.
  it("passes an abort signal on the listings AND activities requests", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    install({
      candy_listings: [{ data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    const meCalls = fetchMock.calls.filter((c) => /\/listings|\/activities/.test(c.url))
    // Not vacuous: if the sweep made no ME calls the loop below asserts nothing.
    expect(meCalls.length).toBeGreaterThan(0)
    const unbounded = meCalls.filter((c) => !c.init?.signal).map((c) => c.url)
    expect(
      unbounded,
      "every Magic Eden request must carry an AbortSignal — an unbounded one " +
        "consumes the entire 300s lambda budget and the tick dies unlogged",
    ).toEqual([])
  })

  it("the sweep still logs a terminal row when an ME call aborts", async () => {
    // The point of bounding the wait is that the failure becomes VISIBLE. An
    // abort must land in the after() catch and write ok=false — never vanish.
    fetchMock = installFetchMock([
      {
        match: (u) => /\/listings/.test(u),
        respond: () => {
          throw Object.assign(new Error("The operation was aborted due to timeout"), {
            name: "TimeoutError",
          })
        },
      },
      jsonRoute("/activities", []),
    ])
    const spy = install({ candy_listings: [{ data: [] }, { data: [] }] })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: false })
    expect(String((log as Record<string, unknown>)?.p_error)).toMatch(/abort/i)
  })
})

describe("candy-listings-indexer — a stalled listings page is retried once (2026-10-26)", () => {
  // 3 of 8 sweeps on 10-26 died on ONE timed-out page holding 300–1,100 listings already read,
  // and wrote none of them. A single retry turns a transient Magic Eden stall into a full sweep.
  it("a page that times out once and then answers yields a COMPLETE, ok sweep that writes its rows", async () => {
    let listingCalls = 0
    const listings: MeListing[] = [
      { pdaAddress: "pda1", tokenMint: "mint1", price: 0.5, seller: "s", auctionHouse: "ah", tokenSize: 1, expiry: 0 },
    ]
    fetchMock = installFetchMock([
      {
        match: (u) => /\/listings/.test(u),
        respond: () => {
          listingCalls++
          if (listingCalls === 1) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })
          return { json: listingCalls === 2 ? listings : [] }
        },
      },
      jsonRoute("/activities", []),
    ])
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "mint1", edition_key: "candy-mlb:trout" }], error: null },
      editions: { data: [{ id: "ed-trout", external_id: "candy-mlb:trout" }], error: null },
      candy_listings: [{ error: null }, { data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    expect(listingCalls).toBeGreaterThanOrEqual(2)
    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_written: 1 })
    expect((log?.p_extra as Record<string, unknown>).sweep_complete).toBe(true)
  }, 15_000)

  it("a page that fails TWICE still fails the run (ok=false) — the retry never hides a real outage", async () => {
    let listingCalls = 0
    fetchMock = installFetchMock([
      {
        match: (u) => /\/listings/.test(u),
        respond: () => {
          listingCalls++
          throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })
        },
      },
      jsonRoute("/activities", []),
    ])
    const spy = install({ candy_listings: [{ data: [] }, { data: [] }] })
    await POST(req())
    await runDeferred()
    expect(listingCalls).toBe(2)
    expect(logRun(spy.rpcCalls)).toMatchObject({ p_ok: false })
  }, 15_000)
})

describe("candy-listings-indexer — deactivation needs evidence, not absence", () => {
  it("does NOT deactivate an unseen ask when the feed returns nothing", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({
      candy_listings: [{ data: null, error: null, count: 426 }, { data: [] }],
      candy_pack_listings: [{ data: [] }],
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    // A short answer is no longer dangerous — it just refreshes fewer prices.
    expect(log?.p_ok).toBe(true)
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.raw_listings_seen).toBe(0)
    expect(extra.active_before).toBe(426)
    expect(extra.feed_looks_truncated).toBe(true)
    expect(extra.deactivated).toBe(0)
    // The only update issued is the expiry sweep — no mass-deactivation exists
    // any more, so 419 asks cannot be destroyed by one bad response.
    expect((spy.writes.candy_listings ?? []).filter((w) => w.method === "update")).toHaveLength(1)
  })

  it("DOES deactivate an ask whose mint shows a delist or a fill", async () => {
    fetchMock = installFetchMock([
      jsonRoute("/listings", []),
      jsonRoute("/activities", [
        { type: "delist", tokenMint: "mintPulled", blockTime: 1_700_000_000 },
        { type: "buyNow", tokenMint: "mintSold", blockTime: 1_700_000_100 },
        // a bid does not end a listing
        { type: "bid", tokenMint: "mintStillListed", blockTime: 1_700_000_200 },
      ]),
    ])
    const spy = install({
      candy_listings: [
        { data: null, error: null, count: 30 }, // active-book count
        { data: [{ pda_address: "pdaPulled" }, { pda_address: "pdaSold" }] }, // evidence-based deactivate
        { data: [] }, // expiry
      ],
      candy_pack_listings: [{ data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true)
    const extra = log?.p_extra as Record<string, unknown>
    // delist + buyNow only — the bid is not listing-ending.
    expect(extra.listing_ending_mints).toBe(2)
    expect(extra.deactivated).toBe(2)
  })

  it("deactivates NOTHING when the activities walk fails (no evidence, no action)", async () => {
    fetchMock = installFetchMock([
      jsonRoute("/listings", [{ pdaAddress: "pda1", tokenMint: "mint1", price: 0.5 }]),
      jsonRoute("/activities", { error: "boom" }, { status: 500, ok: false }),
    ])
    const spy = install({
      wallet_moments_cache: { data: [{ moment_id: "mint1", edition_key: "candy-mlb:trout" }], error: null },
      editions: { data: [{ id: "ed-trout", external_id: "candy-mlb:trout" }], error: null },
      candy_listings: [{ error: null }, { data: null, error: null, count: 30 }, { data: [] }],
      candy_pack_listings: [{ data: [] }],
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true) // the listings half still succeeded
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.listing_ending_mints).toBe(0)
    expect(extra.deactivated).toBe(0)
    // The ask it saw still lands.
    expect((spy.writes.candy_listings ?? []).some((w) => w.method === "upsert")).toBe(true)
  })
})

// Sealed-pack asks (added 2026-07-27). The wmc gate only knows CARD mints, so a
// pack ask was dropped here as "not a Candy mint" — RPC had a card floor and no
// pack floor at all, on a product whose packs trade at 3-4x retail. A wmc miss
// is now re-checked against candy_packs (filled by the daily DAS walk, so no
// extra Magic Eden call).
describe("candy-listings-indexer — sealed-pack asks", () => {
  it("captures a pack ask that the wmc card gate rejects", async () => {
    fetchMock = installFetchMock([
      jsonRoute("/listings", [
        { pdaAddress: "pdaPack", tokenMint: "mintPack", price: 0.4, seller: "0xsell", expiry: 0 },
      ]), jsonRoute("/activities", []),
    ])
    const spy = install({
      wallet_moments_cache: { data: [], error: null }, // not a card
      candy_packs: { data: [{ token_mint: "mintPack" }], error: null }, // it IS a pack
      candy_pack_listings: [{ error: null }, { data: [] }],
      candy_listings: [{ data: null, error: null, count: 0 }, { data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    const upsert = (spy.writes.candy_pack_listings ?? []).find((w) => w.method === "upsert")
    expect(upsert?.rows).toHaveLength(1)
    expect(upsert?.rows[0]).toMatchObject({
      pda_address: "pdaPack",
      token_mint: "mintPack",
      price_sol: 0.4,
      price_usd: 60, // 0.4 SOL * 150
      is_active: true,
    })
    // A pack ask is NOT a card ask — it must never land in candy_listings.
    expect((spy.writes.candy_listings ?? []).some((w) => w.method === "upsert")).toBe(false)
    const extra = logRun(spy.rpcCalls)?.p_extra as Record<string, unknown>
    expect(extra.pack_asks_upserted).toBe(1)
  })

  it("still drops a mint that is neither a card nor a pack", async () => {
    fetchMock = installFetchMock([
      jsonRoute("/listings", [{ pdaAddress: "pdaX", tokenMint: "mintX", price: 1.2 }]), jsonRoute("/activities", []),
    ])
    const spy = install({
      wallet_moments_cache: { data: [], error: null },
      candy_packs: { data: [], error: null },
      candy_listings: [{ data: null, error: null, count: 0 }, { data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    // No pack ask upserted (the deactivation UPDATE still runs on a complete
    // sweep, which is correct — an unseen pack ask is a pulled pack ask).
    expect((spy.writes.candy_pack_listings ?? []).some((w) => w.method === "upsert")).toBe(false)
    const log = logRun(spy.rpcCalls)
    expect(log).toMatchObject({ p_ok: true, p_rows_found: 0 })
    expect((log?.p_extra as Record<string, unknown>).pack_asks_upserted).toBe(0)
  })
})


// ── INVOCATION HEARTBEAT ────────────────────────────────────────────────────
//
// Added 2026-08-20 alongside `lib/pipeline/heartbeat.ts`. This route HAD a
// heartbeat and no test for it, which is how its shape drifted from the other
// four copies unnoticed: it wrote through `log_pipeline_run`, whose missing
// `p_finished_at` let `duration_ms` (GENERATED from finished_at - started_at)
// publish the RPC call's own latency — measured live at up to 47,462 ms on this
// pipeline's markers.
//
// ⚠ These cases pin the row SHAPE and the fact that the marker precedes the
// work. They do NOT detect a maxDuration kill, and no vitest case can; the
// detection is a correlation query over `pipeline_runs`.
describe("candy-listings-indexer — invocation heartbeat", () => {
  const heartbeat = (spy: ReturnType<typeof install>) =>
    (spy.writes.pipeline_runs ?? [])
      .filter((w) => w.method === "insert")
      .flatMap((w) => w.rows)
      .find((r) => r.pipeline === "candy-listings-indexer-heartbeat")

  it("writes the marker under a SEPARATE pipeline name, never an extra own-name row", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [], error: null },
      candy_packs: { data: [], error: null },
      candy_listings: [{ data: null, error: null, count: 0 }, { data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    // ⚠ Load-bearing, not cosmetic: this pipeline is on
    // `pipeline_cadence_watchlist`, so a marker under the REAL name would
    // refresh `last_run` every tick and silence `detect_stalled_pipelines()` on
    // exactly the outage the marker exists to expose.
    const hb = heartbeat(spy)
    expect(hb, "no heartbeat row was written").toBeTruthy()
    expect(hb!.pipeline).not.toBe("candy-listings-indexer")
    expect(hb!.collection_slug).toBe("candy_mlb")
    expect((hb!.extra as Record<string, unknown>).phase).toBe("started")
  })

  it("leaves every rows_* column NULL and pins the duration to zero", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({
      wallet_moments_cache: { data: [], error: null },
      candy_packs: { data: [], error: null },
      candy_listings: [{ data: null, error: null, count: 0 }, { data: [] }, { data: [] }],
    })

    await POST(req())
    await runDeferred()

    const hb = heartbeat(spy)!
    // ⚠ NULL, not the column default 0. A marker measures nothing, so a 0 is a
    // number nobody read — the shape that made a live pipeline look inert in the
    // 2026-08-16 retirement sweep.
    expect(hb.rows_found).toBeNull()
    expect(hb.rows_written).toBeNull()
    expect(hb.rows_skipped).toBeNull()
    expect(hb.finished_at, "duration_ms is GENERATED from the pair").toBe(hb.started_at)
    expect(hb.ok, "a marker must not inflate v_pipeline_failure_rates").toBe(true)
  })

  it("an unauthorized request writes NO heartbeat — 'neither row' must keep meaning 'never reached'", async () => {
    const spy = install({})

    await POST(req({}))
    await runDeferred()

    // The three-state reading collapses if an unauthenticated probe can mint a
    // marker: "heartbeat only" would stop meaning "killed mid-flight".
    expect(heartbeat(spy)).toBeUndefined()
  })
})

// ── 2026-09-03: a FAILED baseline count is unknown, not zero ─────────────────
//
// supabase-js returns a timed-out count as `{ count: null, error }`. The old
// `activeBefore ?? 0` published `active_before: 0` as a fact and made
// `feed_looks_truncated` read false — a 0-baseline can never be under-fetched —
// so the one metric that says "the feed answered short" was silenced by the
// exact outage that makes a short feed likely. Sibling `ingest/candy-offers`
// carries `bookSizeUnknown` for the same shape; this was the un-swept twin.
describe("candy-listings-indexer — a failed active_before count is reported as unknown", () => {
  it("logs active_before null, feed_looks_truncated null and names the error — and still deactivates nothing", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({
      candy_listings: [
        { data: null, error: { message: "canceling statement due to statement timeout" }, count: null },
        { data: [] },
      ],
      candy_pack_listings: [{ data: [] }],
    })

    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true)
    const extra = log?.p_extra as Record<string, unknown>
    // The ABSENCE of the false claims, not merely the presence of the error field.
    expect(extra.active_before).toBeNull()
    expect(extra.active_before).not.toBe(0)
    expect(extra.feed_looks_truncated).toBeNull()
    expect(extra.feed_looks_truncated).not.toBe(false)
    expect(String(extra.active_before_error)).toContain("statement timeout")
    expect(extra.deactivated).toBe(0)
    expect((spy.writes.candy_listings ?? []).filter((w) => w.method === "update")).toHaveLength(1)
  })
})

// Superseded listings (known-issues #131, ingest half, 2026-09-23). A Candy card
// is a 1-of-1 token, so a listing this sweep SAW and WROTE for a mint is positive
// evidence that any older active row for that mint is dead — the token moved or
// was relisted under a new account. The activities feed had missed exactly that
// for 3 mints, each still carrying a July ask from a different seller at a
// fraction of the live price (a phantom floor on the boards).
describe("candy-listings-indexer — superseded listings", () => {
  const oneAsk: MeListing[] = [
    { pdaAddress: "pdaNew", tokenMint: "mint1", price: 0.5, seller: "0xnew", auctionHouse: "ah", tokenSize: 1, expiry: 0 },
  ]
  const resolvable = {
    wallet_moments_cache: { data: [{ moment_id: "mint1", edition_key: "candy-mlb:trout" }], error: null },
    editions: { data: [{ id: "ed-trout", external_id: "candy-mlb:trout" }], error: null },
  }
  const updates = (spy: ReturnType<typeof install>) =>
    (spy.writes.candy_listings ?? []).filter((w) => w.method === "update")

  it("retires an older active row for a mint whose current listing this sweep wrote, and reports it", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", oneAsk), jsonRoute("/activities", [])])
    const spy = install({
      ...resolvable,
      candy_listings: [
        { error: null }, // upsert pdaNew
        { data: null, error: null, count: 30 }, // active-book count
        { data: [] }, // expiry
        { data: [{ pda_address: "pdaOld" }] }, // supersede
      ],
    })
    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true)
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.superseded).toBe(1)
    expect(extra.deactivated).toBe(1)
    expect(updates(spy).at(-1)?.rows[0]).toEqual({ is_active: false })
  })

  it("a mint whose upsert FAILED supersedes nothing (its old last_seen_at would read as stale)", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", oneAsk), jsonRoute("/activities", [])])
    const spy = install({
      ...resolvable,
      candy_listings: [
        { data: null, error: { message: "upsert boom" } },
        { data: null, error: null, count: 30 },
        { data: [] }, // expiry
        { data: [{ pda_address: "SHOULD-NOT-BE-REACHED" }] },
      ],
    })
    await POST(req())
    await runDeferred()

    const extra = logRun(spy.rpcCalls)?.p_extra as Record<string, unknown>
    expect(extra.superseded).toBe(0)
    expect(extra.deactivated).toBe(0)
    expect(updates(spy)).toHaveLength(1) // the expiry update only
  })

  it("a FAILED supersede reports superseded: null (not 0) and fails the run", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", oneAsk), jsonRoute("/activities", [])])
    const spy = install({
      ...resolvable,
      candy_listings: [
        { error: null },
        { data: null, error: null, count: 30 },
        { data: [] },
        { data: null, error: { message: "supersede boom" } },
      ],
    })
    await POST(req())
    await runDeferred()

    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("candy_listings supersede: supersede boom")
    expect((log?.p_extra as Record<string, unknown>).superseded).toBeNull()
  })
})

// 2026-09-25 — asks whose token SOLD after we last saw them. The activities feed
// is a 1,000-event window, so a fill it never showed left 163 card asks and 14
// pack asks "active" for up to two months, setting 20 edition floors. The retire
// pass reads our own sales tables (migration 20260926020528).
describe("candy-listings-indexer — sold-since-seen retirement", () => {
  function sweepFixtures(extra: Fixtures = {}): Fixtures {
    return {
      wallet_moments_cache: { data: [] },
      candy_packs: { data: [] },
      candy_listings: { data: [], count: 0 },
      candy_pack_listings: { data: [] },
      ...extra,
    }
  }

  it("runs every sweep and counts what it retired into the run row", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install(
      sweepFixtures({ [SOLD_RPC]: { data: { cards_retired: 7, packs_retired: 2 }, error: null } }),
    )
    await POST(req())
    await runDeferred()
    expect(spy.rpcCalls.some((c) => c.name === "candy_retire_listings_sold_since_seen")).toBe(true)
    const log = logRun(spy.rpcCalls)
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.sold_since_seen_cards).toBe(7)
    expect(extra.sold_since_seen_packs).toBe(2)
    expect(extra.deactivated as number).toBeGreaterThanOrEqual(7)
    expect(extra.pack_asks_deactivated as number).toBeGreaterThanOrEqual(2)
  })

  it("a FAILED retire pass fails the run and reports null, never 0", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install(sweepFixtures({ [SOLD_RPC]: { data: null, error: { message: "boom" } } }))
    await POST(req())
    await runDeferred()
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.sold_since_seen_cards).toBeNull()
    expect(extra.sold_since_seen_packs).toBeNull()
  })
})


// audit_20261108 — OWNER-MOVED asks. After Candy's October wallet migration Magic
// Eden kept returning ~1,480 listings whose seller no longer owns the token (ME
// still reports token.owner = seller; the on-chain census shows the new wallet).
// candy_retire_listings_owner_moved() retires them and stamps owner_moved_at; the
// indexer must then SKIP them, or every sweep re-activates the phantom book.
describe("candy-listings-indexer — owner-moved asks (audit_20261108)", () => {
  const ask: MeListing = { pdaAddress: "pdaX", tokenMint: "mintX", price: 0.5, seller: "OldOwner111", tokenSize: 1, expiry: 0 }
  const resolve = {
    wallet_moments_cache: { data: [{ moment_id: "mintX", edition_key: "candy-mlb:x" }], error: null },
    editions: { data: [{ id: "ed-x", external_id: "candy-mlb:x" }], error: null },
    candy_listings: [{ error: null }, { data: [] }, { data: [] }],
  }

  it("does NOT re-activate a listing already retired for a moved owner (same account, same seller)", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", [ask]), jsonRoute("/activities", [])])
    const spy = install({ ...resolve, [MOVED_PDAS_RPC]: { data: [{ pda_address: "pdaX", seller: "OldOwner111" }], error: null } })
    await POST(req())
    await runDeferred()
    const upserts = (spy.writes.candy_listings ?? []).filter((w) => w.method === "upsert")
    expect(upserts.flatMap((u) => u.rows)).toHaveLength(0)
    const extra = logRun(spy.rpcCalls)?.p_extra as Record<string, unknown>
    expect(extra.owner_moved_skipped).toBe(1)
    expect(extra.listings_found).toBe(0)
  })

  // audit_20261125: the mark clear is bounded to the asks skipped THIS run — the unbounded form probed
  // every ever-marked row (11.7k, growing) and timed out. The skipped PDA must reach the retirer, and an
  // ask ME let through (different seller) must not.
  it("hands the retirer exactly the PDAs it skipped as owner-moved this run", async () => {
    const other: MeListing = { ...ask, pdaAddress: "pdaY", tokenMint: "mintY", seller: "NewOwner222" }
    fetchMock = installFetchMock([jsonRoute("/listings", [ask, other]), jsonRoute("/activities", [])])
    const spy = install({
      ...resolve,
      [MOVED_PDAS_RPC]: { data: [{ pda_address: "pdaX", seller: "OldOwner111" }, { pda_address: "pdaY", seller: "OldOwner111" }], error: null },
    })
    await POST(req())
    await runDeferred()
    const call = spy.rpcCalls.find((c) => c.name === "candy_retire_listings_owner_moved")
    expect(call?.args).toEqual({ p_returned_pdas: ["pdaX"] })
  })

  it("lets the same listing account through when ME now names a DIFFERENT seller (new evidence)", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", [{ ...ask, seller: "NewOwner222" }]), jsonRoute("/activities", [])])
    const spy = install({ ...resolve, [MOVED_PDAS_RPC]: { data: [{ pda_address: "pdaX", seller: "OldOwner111" }], error: null } })
    await POST(req())
    await runDeferred()
    const rows = (spy.writes.candy_listings ?? []).filter((w) => w.method === "upsert").flatMap((u) => u.rows)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ pda_address: "pdaX", seller: "NewOwner222", is_active: true })
  })

  // 2026-12-09 — the chain judges each resolvable card ask in the same sweep.
  it("CHAIN: a card held outside Magic Eden's escrow is not written, its row is retired + marked, and the run says so", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", [ask]), jsonRoute("/activities", [])])
    state.chain = () => ({ live: new Set(), dead: new Set(["mintX"]), unknown: 0, calls: 1, error: null })
    const spy = install({ ...resolve, "candy_listings:update": { data: [{ pda_address: "pdaX" }], error: null } })
    await POST(req())
    await runDeferred()
    expect(state.chainCalls).toEqual([["mintX"]])
    const w = spy.writes.candy_listings ?? []
    expect(w.filter((x) => x.method === "upsert").flatMap((u) => u.rows)).toHaveLength(0)
    // The chain-moved retire is the update that carries owner_moved_at (the expiry pass updates too).
    const upd = w.filter((x) => x.method === "update" && "owner_moved_at" in (x.rows[0] ?? {}))
    expect(upd.map((u) => u.rows[0])).toEqual([{ is_active: false, owner_moved_at: expect.any(String) }])
    const args = logRun(spy.rpcCalls)
    expect(args?.p_ok).toBe(true)
    expect(args?.p_extra).toMatchObject({ card_asks_chain_dead: 1, card_asks_chain_retired: 1, card_asks_chain_errors: 0, listings_found: 0 })
  })

  it("CHAIN: an owner-moved mark the chain contradicts (card back in escrow) is lifted and the ask written live", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", [ask]), jsonRoute("/activities", [])])
    state.chain = () => ({ live: new Set(["mintX"]), dead: new Set(), unknown: 0, calls: 1, error: null })
    const spy = install({ ...resolve, [MOVED_PDAS_RPC]: { data: [{ pda_address: "pdaX", seller: "OldOwner111" }], error: null } })
    await POST(req())
    await runDeferred()
    const rows = (spy.writes.candy_listings ?? []).filter((w) => w.method === "upsert").flatMap((u) => u.rows)
    expect(rows).toEqual([expect.objectContaining({ pda_address: "pdaX", is_active: true, owner_moved_at: null })])
    expect((logRun(spy.rpcCalls)?.p_extra as Record<string, unknown>).card_asks_chain_restored).toBe(1)
  })

  it("CHAIN: a FAILED chain read judges nothing — the ask is written as before and the error is reported", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", [ask]), jsonRoute("/activities", [])])
    state.chain = (m) => ({ live: new Set(), dead: new Set(), unknown: m.length, calls: 1, error: "card asks chain read: HTTP 429" })
    const spy = install(resolve)
    await POST(req())
    await runDeferred()
    const w = spy.writes.candy_listings ?? []
    expect(w.filter((x) => x.method === "upsert").flatMap((u) => u.rows)).toEqual([expect.objectContaining({ pda_address: "pdaX", is_active: true })])
    expect(w.filter((x) => x.method === "update" && "owner_moved_at" in (x.rows[0] ?? {}))).toEqual([])
    expect(logRun(spy.rpcCalls)?.p_extra).toMatchObject({ card_asks_chain_errors: 1, card_asks_chain_error: "card asks chain read: HTTP 429", card_asks_chain_dead: 0 })
  })

  it("a FAILED owner-moved lookup fails the sweep — it never guesses the ask is live", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", [ask]), jsonRoute("/activities", [])])
    const spy = install({ ...resolve, [MOVED_PDAS_RPC]: { data: null, error: { message: "lookup boom" } } })
    await POST(req())
    await runDeferred()
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("owner_moved lookup failed")
    expect((spy.writes.candy_listings ?? []).filter((w) => w.method === "upsert")).toHaveLength(0)
  })

  it("runs the owner-moved retire every sweep and counts it into deactivated", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({
      candy_listings: { data: [] },
      candy_pack_listings: { data: [] },
      [MOVED_RPC]: { data: { cards_retired: 5, packs_retired: 1, cards_cleared: 2, packs_cleared: 0 }, error: null },
    })
    await POST(req())
    await runDeferred()
    expect(spy.rpcCalls.some((c) => c.name === "candy_retire_listings_owner_moved")).toBe(true)
    const extra = logRun(spy.rpcCalls)?.p_extra as Record<string, unknown>
    expect(extra.owner_moved_cards).toBe(5)
    expect(extra.owner_moved_packs).toBe(1)
    expect(extra.owner_moved_cleared).toBe(2)
    expect(extra.deactivated as number).toBeGreaterThanOrEqual(5)
  })

  it("a FAILED owner-moved retire fails the run and reports null, never 0", async () => {
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({
      candy_listings: { data: [] },
      candy_pack_listings: { data: [] },
      [MOVED_RPC]: { data: null, error: { message: "retire boom" } },
    })
    await POST(req())
    await runDeferred()
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    const extra = log?.p_extra as Record<string, unknown>
    expect(extra.owner_moved_cards).toBeNull()
    expect(extra.owner_moved_cleared).toBeNull()
  })
})

// 2026-11-08 — every Candy set's book is swept; the sweep is complete only when
// EVERY set's book was read to its end (a truncated later set must not unlock
// absence-style conclusions about the whole collection).
describe("candy-listings-indexer — every Candy set (2026-11-08)", () => {
  it("reads the listings AND activities of each set's own symbol", async () => {
    state.sets = [
      { key: "base26", meSymbol: "candy-mlb-icons", editionKeyPrefix: null },
      { key: "gold26", meSymbol: "gold-symbol", editionKeyPrefix: "gold26" },
    ]
    fetchMock = installFetchMock([jsonRoute("/listings", []), jsonRoute("/activities", [])])
    const spy = install({ candy_listings: { data: [] }, candy_pack_listings: { data: [] } })
    await POST(req())
    await runDeferred()
    const urls = fetchMock.calls.map((c) => c.url)
    expect(urls.some((u) => u.includes("/collections/gold-symbol/listings"))).toBe(true)
    expect(urls.some((u) => u.includes("/collections/gold-symbol/activities"))).toBe(true)
    expect(urls.some((u) => u.includes("/collections/candy-mlb-icons/listings"))).toBe(true)
    expect((logRun(spy.rpcCalls)?.p_extra as Record<string, unknown>).sweep_complete).toBe(true)
  })
})

// 2026-12-06 — sealed packs of the registry sets that have no pack registry (All-Star Game, Gold, …)
// were dropped as "not a Candy asset". Their asks are judged per set against the chain
// (lib/candy/product-pack-asks.ts), only behind a book read to its end that returned something.
describe("candy-listings-indexer — sealed-pack asks of the non-Base registry sets (2026-12-06)", () => {
  const BASE = { key: "base26", meSymbol: "candy-mlb-icons", editionKeyPrefix: null, writesPacks: true, collectionAddress: "BASECOL" }
  const GOLD = { key: "gold26", meSymbol: "gold-symbol", editionKeyPrefix: "gold26", writesPacks: false, collectionAddress: "GOLDCOL" }
  const packAsk = (pda: string, mint: string) => ({ pdaAddress: pda, tokenMint: mint, seller: "S", price: 0.5, tokenSize: 1, token: { attributes: [{ trait_type: "Item Type", value: "Pack" }] } })
  const stranger = (pda: string, mint: string) => ({ pdaAddress: pda, tokenMint: mint, seller: "S", price: 0.5, tokenSize: 1, token: { attributes: [{ trait_type: "Item Type", value: "Collectible" }] } })

  it("hands a set's pack-typed asks to the escrow check under that set's collection, and reports what was confirmed", async () => {
    state.sets = [BASE, GOLD]
    state.packSync = async () => ({ seen: 2, live: 1 })
    fetchMock = installFetchMock([
      jsonRoute("/collections/gold-symbol/listings", [packAsk("K1", "PK1"), packAsk("K2", "PK2"), stranger("X1", "NOT_CANDY")]),
      jsonRoute("/collections/candy-mlb-icons/listings", [packAsk("B1", "BASE_UNKNOWN")]),
      jsonRoute("/activities", []),
    ])
    const spy = install({ candy_listings: { data: [] }, candy_pack_listings: { data: [] } })
    await POST(req())
    await runDeferred()
    // The Base Series has its own pack registry: it is never judged here, whatever its book holds.
    expect(state.packSyncCalls).toHaveLength(1)
    expect(state.packSyncCalls[0].address).toBe("GOLDCOL")
    expect(state.packSyncCalls[0].asks.map((l: MeListing) => l.pdaAddress)).toEqual(["K1", "K2"])
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(true)
    expect(log?.p_extra).toMatchObject({ product_pack_asks_seen: 2, product_pack_asks_live: 1, product_pack_sets_judged: 1 })
  })

  it("a set with listings but no pack ask is still judged (so a sold ask is retired); an EMPTY book judges nothing", async () => {
    state.sets = [GOLD, { ...GOLD, key: "quest26", meSymbol: "quest-symbol", collectionAddress: "QUESTCOL" }]
    fetchMock = installFetchMock([
      jsonRoute("/collections/gold-symbol/listings", [stranger("X1", "NOT_CANDY")]),
      jsonRoute("/collections/quest-symbol/listings", []),
      jsonRoute("/activities", []),
    ])
    install({ candy_listings: { data: [] }, candy_pack_listings: { data: [] } })
    await POST(req())
    await runDeferred()
    expect(state.packSyncCalls.map((c) => [c.address, c.asks.length])).toEqual([["GOLDCOL", 0]])
  })

  it("a failed escrow check fails the run and names the set — it never reads as 'no asks'", async () => {
    state.sets = [GOLD]
    state.packSync = async () => { throw new Error("pack asks chain read: chain getMultipleAccounts HTTP 429") }
    fetchMock = installFetchMock([jsonRoute("/collections/gold-symbol/listings", [packAsk("K1", "PK1")]), jsonRoute("/activities", [])])
    const spy = install({ candy_listings: { data: [] }, candy_pack_listings: { data: [] } })
    await POST(req())
    await runDeferred()
    const log = logRun(spy.rpcCalls)
    expect(log?.p_ok).toBe(false)
    expect(String(log?.p_error)).toContain("product pack asks gold26: pack asks chain read: chain getMultipleAccounts HTTP 429")
    expect(log?.p_extra).toMatchObject({ product_pack_sets_judged: 0, product_pack_asks_live: 0 })
  })
})
