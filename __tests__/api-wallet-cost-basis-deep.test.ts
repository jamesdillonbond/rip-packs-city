import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { makeSupabaseFixture } from "./helpers/route-harness"

// Deep-drive of GET /api/wallet-cost-basis — per-moment P&L for a TopShot wallet.
// No existing suite. We drive the full fold and assert the COMPUTED contract:
//   - summary (tracked_count / total_cost_basis / total_current_fmv / total_pnl_usd
//     / total_pnl_pct / win_count / loss_count) derived from buy_price vs FMV;
//   - top_movers gainers/losers ordering + the sample_size_note tracked/total ratio;
//   - non-TopShot collections short-circuit to reason 'cost_basis_unavailable';
//   - a TopShot wallet with no tracked acquisitions -> 'no_tracked_acquisitions';
//   - the wallet-missing (400) and unknown-collection (400) guards;
//   - username resolution routed through the TopShot GQL profile lookup.

const state = vi.hoisted(() => ({
  sb: null as unknown,
  gql: (() => ({})) as () => unknown,
}))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy(
    {},
    { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] },
  ),
}))
vi.mock("@/lib/chains/flow/topshot", () => ({ topshotGraphql: async () => state.gql() }))
// 2026-10-11 — owner-only through requireOwnedKey (its resolution is pinned in
// the guard's own tests and in api-wallet-reads). Allowed here so the fold
// contract below stays the subject; one case flips it to prove the route
// returns the denial and reads nothing.
const gate = vi.hoisted(() => ({ deny: null as Response | null, calls: [] as string[] }))
vi.mock("@/lib/auth/owner-key-guard", () => ({
  requireOwnedKey: async (key: string) => {
    gate.calls.push(key)
    return gate.deny ?? { user: { id: "u1" } }
  },
}))

const { GET } = await import("@/app/api/wallet-cost-basis/route")

const WALLET = "0xbd94cade097e50ac" // 18 chars -> resolveWallet returns as-is

function req(qs: string): NextRequest {
  return new NextRequest("https://t/api/wallet-cost-basis?" + qs)
}
function install(fixtures: Parameters<typeof makeSupabaseFixture>[0]) {
  state.sb = makeSupabaseFixture(fixtures)
}

beforeEach(() => {
  state.gql = () => ({})
  gate.deny = null
  gate.calls = []
})

describe("wallet-cost-basis — owner-only", () => {
  it("returns the gate's denial verbatim and reads NOTHING, even for the non-TopShot short-circuit", async () => {
    // A thrower, so any read past the gate is a loud failure, not a quiet null.
    state.sb = new Proxy({}, { get: () => { throw new Error("read past the gate") } })
    gate.deny = new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
    const res = await GET(req(`wallet=${WALLET}&collection=nfl-all-day`))
    expect(res.status).toBe(403)
    expect(gate.calls).toEqual([WALLET])
  })
  it("gates on the RESOLVED address, so a username and its wallet are judged by the same rows", async () => {
    state.gql = () => ({ getUserProfileByUsername: { publicInfo: { flowAddress: WALLET } } })
    install({ moment_acquisitions: [{ data: [], error: null }, { count: 0, error: null } as never] })
    await GET(req("wallet=dame&collection=nba-top-shot"))
    expect(gate.calls).toEqual([WALLET])
  })
})

describe("wallet-cost-basis — P&L fold", () => {
  it("computes the summary + top movers from buy_price vs FMV", async () => {
    install({
      moment_acquisitions: [
        { data: [{ nft_id: "111", buy_price: 10 }, { nft_id: "222", buy_price: 100 }], error: null },
        { count: 5, error: null } as never, // total-acq count for the sample note
      ],
      wallet_moments_cache: {
        data: [
          { moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 },
          { moment_id: "222", edition_key: "7:77", player_name: "CJ", set_name: "Base", tier: "COMMON", serial_number: 100 },
        ],
        error: null,
      },
      editions: {
        data: [
          { id: "edA", external_id: "3:45", tier: "RARE", player_name: "Damian", set_name: "Base Set" },
          { id: "edB", external_id: "7:77", tier: "COMMON", player_name: "CJ", set_name: "Base Set" },
        ],
        error: null,
      },
      "rpc:get_fmv_for_editions": {
        data: [
          { edition_id: "edA", fmv_usd: 50 }, // buy 10 -> +40 (+400%) win
          { edition_id: "edB", fmv_usd: 40 }, // buy 100 -> -60 (-60%) loss
        ],
        error: null,
      },
    })

    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.summary).toMatchObject({
      tracked_count: 2,
      total_cost_basis: 110,
      total_current_fmv: 90,
      total_pnl_usd: -20,
      total_pnl_pct: -18.2,
      win_count: 1,
      loss_count: 1,
    })
    expect(body.top_movers.gainers[0]).toMatchObject({ player_name: "Damian", pnl_pct: 400 })
    expect(body.top_movers.losers[0]).toMatchObject({ pnl_pct: -60 })
    expect(body.sample_size_note).toContain("tracked on 2 of 5 moments")
    // pnl_usd is stripped from the mover rows (internal sort key only).
    expect("pnl_usd" in body.top_movers.gainers[0]).toBe(false)
  })

  it("counts a Moment ONCE when its purchase was recorded twice under two synthetic tx ids (2026-12-02)", async () => {
    // The smm:/ws: backfill pair: same Moment, same date, same price. Before the
    // fix the fold summed both rows — cost 20 and FMV 100 for one Moment.
    install({
      moment_acquisitions: [
        {
          data: [
            { nft_id: "111", buy_price: 10, acquired_date: "2021-05-12T23:23:32Z" },
            { nft_id: "111", buy_price: "10", acquired_date: "2021-05-12T23:23:32Z" },
          ],
          error: null,
        },
        { count: 2, error: null } as never,
      ],
      wallet_moments_cache: {
        data: [{ moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 }],
        error: null,
      },
      editions: { data: [{ id: "edA", external_id: "3:45", tier: "RARE", player_name: "Damian", set_name: "Base Set" }], error: null },
      "rpc:get_fmv_for_editions": { data: [{ edition_id: "edA", fmv_usd: 50 }], error: null },
    })
    const body = await (await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))).json()
    expect(body.summary).toMatchObject({ tracked_count: 1, total_cost_basis: 10, total_current_fmv: 50, total_pnl_usd: 40 })
  })

  it("a Moment sold and bought back is still ONE held Moment, costed at the latest price paid", async () => {
    install({
      moment_acquisitions: [
        {
          data: [
            { nft_id: "111", buy_price: 30, acquired_date: "2024-01-03T10:00:00Z" },
            { nft_id: "111", buy_price: 10, acquired_date: "2021-05-12T23:23:32Z" },
          ],
          error: null,
        },
        { count: 2, error: null } as never,
      ],
      wallet_moments_cache: {
        data: [{ moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 }],
        error: null,
      },
      editions: { data: [{ id: "edA", external_id: "3:45", tier: "RARE", player_name: "Damian", set_name: "Base Set" }], error: null },
      "rpc:get_fmv_for_editions": { data: [{ edition_id: "edA", fmv_usd: 50 }], error: null },
    })
    const body = await (await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))).json()
    expect(body.summary).toMatchObject({ tracked_count: 1, total_cost_basis: 30, total_current_fmv: 50 })
  })

  it("short-circuits non-TopShot collections to cost_basis_unavailable", async () => {
    install({})
    const res = await GET(req("wallet=" + WALLET + "&collection=nfl-all-day"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ collection: "nfl-all-day", rows: [], reason: "cost_basis_unavailable" })
  })

  it("returns no_tracked_acquisitions when the wallet has no priced buys", async () => {
    install({
      moment_acquisitions: [
        { data: [], error: null }, // no buy_price>0 acquisitions
        { count: 0, error: null } as never,
      ],
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    const body = await res.json()
    expect(body.reason).toBe("no_tracked_acquisitions")
    expect(body.rows).toEqual([])
  })

  it("400s when the wallet param is missing", async () => {
    install({})
    const res = await GET(req("collection=nba-top-shot"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("wallet required")
  })

  it("400s on an unknown collection slug", async () => {
    install({})
    const res = await GET(req("wallet=" + WALLET + "&collection=bogus"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain("unknown collection")
  })

  it("resolves a username through the TopShot GQL profile lookup", async () => {
    state.gql = () => ({ getUserProfileByUsername: { publicInfo: { flowAddress: WALLET } } })
    install({
      moment_acquisitions: [
        { data: [], error: null },
        { count: 0, error: null } as never,
      ],
    })
    const res = await GET(req("wallet=damian&collection=nba-top-shot"))
    const body = await res.json()
    expect(body.wallet).toBe(WALLET) // username -> resolved flow address
    expect(body.reason).toBe("no_tracked_acquisitions")
  })

  it("prepends 0x when the resolved flowAddress lacks the prefix", async () => {
    state.gql = () => ({ getUserProfileByUsername: { publicInfo: { flowAddress: "bd94cade097e50ac" } } })
    install({
      moment_acquisitions: [
        { data: [], error: null },
        { count: 0, error: null } as never,
      ],
    })
    const res = await GET(req("wallet=damian&collection=nba-top-shot"))
    expect((await res.json()).wallet).toBe("0xbd94cade097e50ac")
  })
})

describe("wallet-cost-basis — error + edge legs (the 54%->branch gap)", () => {
  it("400s with actionable copy when a username cannot be resolved to a wallet", async () => {
    state.gql = () => ({ getUserProfileByUsername: { publicInfo: { flowAddress: null } } })
    install({})
    const res = await GET(req("wallet=nobody&collection=nba-top-shot"))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe("not_found")
    expect(body.error).toMatch(/wallet or username/i)
  })

  it("a read that hit its time bound answers a retryable 503, not 500 (2026-12-02: the code survived the rethrow)", async () => {
    install({ moment_acquisitions: { data: null, error: { code: "RPC_READ_TIMEOUT", message: "[api/wallet-cost-basis] read exceeded 8000ms" } } })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(503)
    expect((await res.json()).retryable).toBe(true)
  })

  it("500s when the acquisitions read errors", async () => {
    install({ moment_acquisitions: { data: null, error: { message: "acq boom" } } })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("acq boom")
  })

  it("500s when the wallet_moments_cache read errors", async () => {
    install({
      moment_acquisitions: [
        { data: [{ nft_id: "111", buy_price: 10 }], error: null },
        { count: 1, error: null } as never,
      ],
      wallet_moments_cache: { data: null, error: { message: "cache boom" } },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("cache boom")
  })

  it("500s when the editions read errors", async () => {
    install({
      moment_acquisitions: [
        { data: [{ nft_id: "111", buy_price: 10 }], error: null },
        { count: 1, error: null } as never,
      ],
      wallet_moments_cache: {
        data: [{ moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 }],
        error: null,
      },
      editions: { data: null, error: { message: "editions boom" } },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("editions boom")
  })

  it("500s when the FMV RPC errors", async () => {
    install({
      moment_acquisitions: [
        { data: [{ nft_id: "111", buy_price: 10 }], error: null },
        { count: 1, error: null } as never,
      ],
      wallet_moments_cache: {
        data: [{ moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 }],
        error: null,
      },
      editions: { data: [{ id: "edA", external_id: "3:45", tier: "RARE", player_name: "Dame", set_name: "Base" }], error: null },
      "rpc:get_fmv_for_editions": { data: null, error: { message: "fmv boom" } },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("fmv boom")
  })

  // INVERTED 2026-10-09: this case used to pin the defect — a moment with no cache
  // row (sold, unmapped or unpriced) scored at fmv 0 and published as a -100% loser.
  it("counts fmv==buy as neither win nor loss, and EXCLUDES an unpriced/uncached moment (never a fabricated -100%)", async () => {
    install({
      moment_acquisitions: [
        { data: [
          { nft_id: "111", buy_price: 25 }, // fmv 25 -> pnl 0 (flat, no win/no loss)
          { nft_id: "999", buy_price: 30 }, // no cache row -> no FMV -> excluded, counted as unpriced
        ], error: null },
        { count: 2, error: null } as never,
      ],
      wallet_moments_cache: {
        data: [{ moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 }],
        error: null,
      },
      editions: { data: [{ id: "edA", external_id: "3:45", tier: "RARE", player_name: "Dame", set_name: "Base" }], error: null },
      "rpc:get_fmv_for_editions": { data: [{ edition_id: "edA", fmv_usd: 25 }], error: null },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    const body = await res.json()
    expect(body.summary.win_count).toBe(0)
    expect(body.summary.loss_count).toBe(0) // #999 is NOT a loss: its value is unknown
    expect(body.summary.tracked_count).toBe(1)
    expect(body.summary.unpriced_count).toBe(1)
    expect(body.summary.total_current_fmv).toBe(25) // no $0 folded in for #999
    expect(body.summary.total_cost_basis).toBe(25)
    expect(body.top_movers.gainers).toEqual([])
    expect(body.top_movers.losers).toEqual([])
    expect(body.sample_size_note).toContain("1 with a purchase price but no current FMV")
  })

  it("skips buy_price<=0 rows in the fold and yields total_pnl_pct 0 when cost basis is 0", async () => {
    install({
      moment_acquisitions: [
        { data: [{ nft_id: "111", buy_price: 0 }, { nft_id: "222", buy_price: -5 }], error: null },
        { count: 2, error: null } as never,
      ],
      wallet_moments_cache: { data: [], error: null },
      editions: { data: [], error: null },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    const body = await res.json()
    expect(body.summary.tracked_count).toBe(0)
    expect(body.summary.total_cost_basis).toBe(0)
    expect(body.summary.total_pnl_pct).toBe(0) // totalCost>0 ? ... : 0 branch
  })

  it("walks a second acquisitions page when the first fills PAGE (1000)", async () => {
    const page0 = Array.from({ length: 1000 }, (_, i) => ({ nft_id: `n${i}`, buy_price: 5 }))
    install({
      moment_acquisitions: [
        { data: page0, error: null },      // page 0 full -> loop continues
        { data: [{ nft_id: "extra", buy_price: 5 }], error: null }, // page 1 short -> break
        { count: 1001, error: null } as never,
      ],
      wallet_moments_cache: { data: [], error: null }, // all unpriced -> excluded, counted
      editions: { data: [], error: null },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.summary.unpriced_count).toBe(1001) // both pages walked
    expect(body.summary.tracked_count).toBe(0)
  })
})

// ── 2026-09-03: a failed acquisition count must not become a 100 % coverage claim ──
//
// `sample_size_note` exists to DISCLOSE sample size. supabase-js returns a failed
// count as `{ count: null, error }`, and the old `totalAcq ?? trackedCount` rendered
// "tracked on 2 of 2 moments" — full coverage asserted by the read that failed.
describe("wallet-cost-basis — a failed total-acquisition count", () => {
  it("does not claim 'N of N'; it says the total is unknown", async () => {
    install({
      moment_acquisitions: [
        { data: [{ nft_id: "111", buy_price: 10 }, { nft_id: "222", buy_price: 100 }], error: null },
        { count: null, error: { message: "canceling statement due to statement timeout" } } as never,
      ],
      wallet_moments_cache: {
        data: [
          { moment_id: "111", edition_key: "3:45", player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 5 },
          { moment_id: "222", edition_key: "7:77", player_name: "CJ", set_name: "Base", tier: "COMMON", serial_number: 100 },
        ],
        error: null,
      },
      editions: {
        data: [
          { id: "edA", external_id: "3:45", tier: "RARE", player_name: "Damian", set_name: "Base Set" },
          { id: "edB", external_id: "7:77", tier: "COMMON", player_name: "CJ", set_name: "Base Set" },
        ],
        error: null,
      },
      "rpc:get_fmv_for_editions": {
        data: [{ edition_id: "edA", fmv_usd: 50 }, { edition_id: "edB", fmv_usd: 40 }],
        error: null,
      },
    })
    const res = await GET(req("wallet=" + WALLET + "&collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary.tracked_count).toBe(2)
    expect(body.sample_size_note).not.toContain("2 of 2")
    expect(body.sample_size_note).toMatch(/unknown|could not|couldn't/i)
  })
})
