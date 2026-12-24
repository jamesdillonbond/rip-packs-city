import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/cost-basis. No auth gate — pins the
// `wallet` 400 guard, the empty happy path, the RPC-error → 500, AND (added in
// the 2026-07-28 Gap-C error-leg pass) the previously-dark branches: collection
// resolution to a p_collection_id, the acquisition-enrichment join with its
// first-wins dedup, and the missing-0x normalization. Mocks
// @supabase/supabase-js createClient (the route builds its own service client):
// resolveCollectionId uses .from().select().eq().single(); the reads are
// rpc("get_wallet_cost_basis") + rpc("get_wallet_acquisition_data_scoped").

const state: {
  costBasis: { data: any; error: any }
  acq: { data: any; error: any }
  configRow: any
  configError: any
  rpcCalls: Array<{ fn: string; params: any }>
  ufcAptos: { data: any; error: any }
} = {
  costBasis: { data: [], error: null },
  acq: { data: null, error: null },
  configRow: null,
  configError: null,
  rpcCalls: [],
  ufcAptos: { data: [], error: null },
}

vi.mock("@supabase/supabase-js", () => {
  const b: any = {
    select: () => b,
    eq: () => b,
    single: async () => ({ data: state.configRow, error: state.configError }),
  }
  return {
    createClient: () => ({
      from: () => b,
      rpc: async (fn: string, params: any) => {
        state.rpcCalls.push({ fn, params })
        if (fn === "get_wallet_acquisition_data_scoped") return state.acq
        if (fn === "get_ufc_aptos_cost_basis") return state.ufcAptos
        return state.costBasis
      },
    }),
  }
})

// 2026-10-11 — the route is OWNER-ONLY through requireOwnedKey (its resolution
// is pinned in the guard's own tests and in api-wallet-reads). Allowed by
// default so the read contract below stays the subject; the gate block flips it
// to prove the route returns the denial and reads nothing.
const gate = vi.hoisted(() => ({ deny: null as Response | null, calls: [] as string[] }))
vi.mock("@/lib/auth/owner-key-guard", () => ({
  requireOwnedKey: async (key: string) => {
    gate.calls.push(key)
    return gate.deny ?? { user: { id: "u1" } }
  },
}))

import { GET } from "@/app/api/cost-basis/route"

const req = (url: string) => ({ nextUrl: new URL(url) }) as any

beforeEach(() => {
  state.costBasis = { data: [], error: null }
  state.acq = { data: null, error: null }
  state.configRow = null
  state.configError = null
  state.rpcCalls = []
  state.ufcAptos = { data: [], error: null }
  gate.deny = null
  gate.calls = []
})

describe("GET /api/cost-basis — owner-only", () => {
  it("returns the gate's denial verbatim and never reads the RPC", async () => {
    gate.deny = new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
    const res = await GET(req("https://t/api/cost-basis?wallet=0xdeadbeef00000000&collection=nba-top-shot"))
    expect(res.status).toBe(403)
    expect(state.rpcCalls).toEqual([])
  })
  it("gates on the wallet as given, and the 400 guard fires before the gate", async () => {
    await GET(req("https://t/api/cost-basis"))
    expect(gate.calls).toEqual([])
    await GET(req("https://t/api/cost-basis?wallet=0xdeadbeef00000000"))
    expect(gate.calls).toEqual(["0xdeadbeef00000000"])
  })
})

describe("GET /api/cost-basis", () => {
  it("400s without a wallet param", async () => {
    const res = await GET(req("https://t/api/cost-basis"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("wallet param required")
  })

  it("returns an empty acquisitions list when the RPC yields no rows", async () => {
    state.costBasis = { data: [], error: null }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xdeadbeef00000000"))
    expect(res.status).toBe(200)
    expect((await res.json()).acquisitions).toEqual([])
    // no nft_ids → the enrichment RPC must NOT be called
    expect(state.rpcCalls.map((c) => c.fn)).toEqual(["get_wallet_cost_basis"])
  })

  it("500s on an RPC error", async () => {
    state.costBasis = { data: null, error: { message: "db down" } }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xdeadbeef00000000"))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toContain("db down")
  })

  it("normalizes a wallet with no 0x prefix before the RPC", async () => {
    await GET(req("https://t/api/cost-basis?wallet=deadbeef00000000"))
    expect(state.rpcCalls[0].params.p_wallet).toBe("0xdeadbeef00000000")
  })

  it("resolves a known collection slug to p_collection_id", async () => {
    // getCollection("nfl-all-day").flowContractName resolves; config row supplies id.
    state.configRow = { collection_id: "col-allday" }
    await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000&collection=nfl-all-day"))
    expect(state.rpcCalls[0].params.p_collection_id).toBe("col-allday")
  })

  // INVERTED 2026-10-10 — this pinned "does not pass p_collection_id for an
  // unknown collection slug": the RPC then ran UNSCOPED and every collection's
  // acquisitions came back under the requested label. Refuse instead.
  for (const slug of ["not-a-collection", "constructor"]) {
    it(`refuses an unknown collection slug (${slug}) instead of running unscoped`, async () => {
      const res = await GET(req(`https://t/api/cost-basis?wallet=0xabc0000000000000&collection=${slug}`))
      expect(res.status).toBe(400)
      expect(state.rpcCalls).toHaveLength(0)
    })
  }

  it("does NOT silently widen the scope when the collection lookup fails", async () => {
    // The defect this pins is not an empty answer, it is a DIFFERENT one.
    // resolveCollectionId returned `string | null`, and the caller reads null as
    // "no collection filter was asked for" — so a failed collection_config read
    // dropped p_collection_id and the RPC returned EVERY collection the wallet
    // holds, rendered inside a single-collection tab, about the reader's own money.
    //
    // The load-bearing assertion is the second one: a 500 alone would also be
    // satisfied by code that still fired the unscoped query first.
    state.configError = { message: "statement timeout" }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000&collection=nfl-all-day"))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(
      state.rpcCalls.find((c) => c.fn === "get_wallet_cost_basis"),
      "the unscoped cost-basis RPC must never be issued after a failed scope lookup",
    ).toBeUndefined()
  })

  it("still answers unscoped when NO collection was requested at all", async () => {
    // The control that keeps the fix honest. Without it, "500 when id is null"
    // would break the legitimate all-collections call the same helper serves —
    // turning a real feature into an error page.
    const res = await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000"))
    expect(res.status).toBe(200)
    expect(state.rpcCalls[0].params.p_collection_id).toBeUndefined()
  })

  it("enriches each row with acquisition_method, first-wins on duplicate moment_id", async () => {
    state.costBasis = {
      data: [
        { nft_id: "n1", cost_usd: 10 },
        { nft_id: "n2", cost_usd: 20 },
        { nft_id: null, cost_usd: 5 }, // filtered out of the id list
      ],
      error: null,
    }
    state.acq = {
      data: [
        { moment_id: "n1", acquisition_method: "pack_pull" },
        { moment_id: "n1", acquisition_method: "secondary" }, // dup — ignored (first wins)
        { moment_id: "n2", acquisition_method: "gift" },
      ],
      error: null,
    }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000"))
    const body = await res.json()
    expect(body.acquisitions[0].acquisition_method).toBe("pack_pull")
    expect(body.acquisitions[1].acquisition_method).toBe("gift")
    // a row whose moment_id had no acquisition row gets null, not undefined
    expect(body.acquisitions[2].acquisition_method).toBeNull()
    // enrichment RPC only receives the non-null nft_ids
    const acqCall = state.rpcCalls.find((c) => c.fn === "get_wallet_acquisition_data_scoped")
    expect(acqCall?.params.p_moment_ids).toEqual(["n1", "n2"])
    // no ?collection → the wallet-wide read, stated explicitly (NULL), not omitted
    expect(acqCall?.params.p_collection_id).toBeNull()
  })

  // 2026-11-01 (#142): the enrichment read must carry the SAME collection scope as
  // the cost-basis read. Matched on (wallet, nft_id) alone, an All Day moment took
  // its Top Shot namesake's acquisition method (ids collide inside one wallet).
  it("scopes the acquisition enrichment to the requested collection", async () => {
    state.configRow = { collection_id: "col-allday" }
    state.costBasis = { data: [{ nft_id: "n1", cost_usd: 10 }], error: null }
    state.acq = { data: [], error: null }
    await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000&collection=nfl-all-day"))
    const acqCall = state.rpcCalls.find((c) => c.fn === "get_wallet_acquisition_data_scoped")
    expect(acqCall?.params.p_collection_id).toBe("col-allday")
  })

  it("still returns rows when the acquisition enrichment yields nothing", async () => {
    state.costBasis = { data: [{ nft_id: "n1", cost_usd: 10 }], error: null }
    state.acq = { data: null, error: null }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000"))
    const body = await res.json()
    expect(res.status).toBe(200)
    // 2026-11-14 re-pin: the enrichment is now a chunked read (readAcquisitionData). A read that
    // SUCCEEDED and found no acquisition row says so (null); only a FAILED read adds nothing.
    expect(body.acquisitions[0].acquisition_method).toBeNull()
  })

  it("adds NO acquisition_method when the enrichment read fails (a failure is not 'no row')", async () => {
    state.costBasis = { data: [{ nft_id: "n1", cost_usd: 10 }], error: null }
    state.acq = { data: null, error: { message: "timeout" } }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000"))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.acquisitions[0].acquisition_method).toBeUndefined()
  })

  it("sends a private cache header on the success path", async () => {
    const res = await GET(req("https://t/api/cost-basis?wallet=0xabc0000000000000"))
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=60")
  })
})

// ⛔ 2026-09-19 — AN UNTYPED EMPTY IS A DIFFERENT CLAIM FROM A TYPED ONE. A
// collection we track no acquisitions for used to get `{ acquisitions: [] }`,
// which reads as "you have no tracked acquisitions" when the truth is "we do
// not track acquisitions for this collection at all". Measured that day:
// moment_acquisitions holds 1,010,656 rows and every one belongs to a Flow
// collection (Top Shot 895,785 · All Day 80,917 · Pinnacle 18,757 · Golazos
// 13,920 · UFC 1,277); Candy has zero and nothing produces them.
describe("a collection with no acquisition data says so, rather than answering empty", () => {
  it("returns a typed reason for Candy instead of a bare empty list", async () => {
    const res = await GET(req("https://t/api/cost-basis?wallet=12J1uhKQcBYauomKvXDP2MA6msT3k8wx8oHHhV8gENAK&collection=candy-mlb"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.reason).toBe("cost_basis_unavailable")
    expect(body.acquisitions).toEqual([])
    // Returns before any read — no corrupted wallet key reaches the RPC.
    expect(state.rpcCalls).toEqual([])
  })

  it("no-change control: a Flow collection still reads the RPC and gets no reason", async () => {
    // The branch is keyed on the COLLECTION, so every collection we actually
    // track must be untouched by it.
    state.costBasis = { data: [], error: null }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xbd94cade097e50ac&collection=nba-top-shot"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.reason).toBeUndefined()
    expect(state.rpcCalls.map((c) => c.fn)).toContain("get_wallet_cost_basis")
  })

  it("no-change control: no collection param at all still reads the RPC", async () => {
    // A wallet-wide call names no collection and must keep working.
    state.costBasis = { data: [], error: null }
    const res = await GET(req("https://t/api/cost-basis?wallet=0xbd94cade097e50ac"))
    expect((await res.json()).reason).toBeUndefined()
    expect(state.rpcCalls.map((c) => c.fn)).toContain("get_wallet_cost_basis")
  })
})


// 2026-12-24 — UFC Strike moved to Aptos: what the owner paid follows the Moment there.
describe("GET /api/cost-basis — UFC Strike's Aptos half", () => {
  const W = "0xAF78a4360000fe85"
  const paid = { nft_id: "aptos:0xt1", buy_price: 12, acquired_date: "2026-01-01", acquisition_method: "marketplace", bought_on: "aptos" }

  it("adds the linked Aptos accounts' purchases to a UFC answer", async () => {
    state.configRow = { collection_id: "ufc-uuid" }
    state.costBasis = { data: [{ nft_id: "1", buy_price: 3 }], error: null }
    state.ufcAptos = { data: [paid], error: null }
    const j = await (await GET(req(`http://x/api/cost-basis?wallet=${W}&collection=ufc`))).json()
    expect(j.acquisitions.map((a: any) => a.nft_id)).toEqual(["1", "aptos:0xt1"])
    expect(state.rpcCalls.find((c) => c.fn === "get_ufc_aptos_cost_basis")?.params).toEqual({ p_flow_address: W.toLowerCase() })
  })

  it("a failed Aptos read keeps the Flow half and claims no price for the rest", async () => {
    state.configRow = { collection_id: "ufc-uuid" }
    state.costBasis = { data: [{ nft_id: "1", buy_price: 3 }], error: null }
    state.ufcAptos = { data: null, error: { message: "boom" } }
    const res = await GET(req(`http://x/api/cost-basis?wallet=${W}&collection=ufc`))
    expect(res.status).toBe(200)
    expect((await res.json()).acquisitions).toEqual([{ nft_id: "1", buy_price: 3, acquisition_method: null }])
  })

  it("no other collection reads it, and a stranger's wallet reads nothing", async () => {
    state.configRow = { collection_id: "ts-uuid" }
    await GET(req(`http://x/api/cost-basis?wallet=${W}&collection=nba-top-shot`))
    expect(state.rpcCalls.some((c) => c.fn === "get_ufc_aptos_cost_basis")).toBe(false)
    state.rpcCalls = []
    gate.deny = new Response("{}", { status: 403 })
    expect((await GET(req(`http://x/api/cost-basis?wallet=${W}&collection=ufc`))).status).toBe(403)
    expect(state.rpcCalls).toEqual([])
  })
})
