import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for GET /api/ufc-set-progress. Wraps get_ufc_set_progress.
// Missing wallet → 400; a valid wallet maps the RPC response into the /api/sets
// shape; an RPC error → 500. Mocks supabaseAdmin.rpc.

const rpc: { data: any; error: any; throws: boolean } = { data: {}, error: null, throws: false }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async () => {
      if (rpc.throws) throw new Error("connection reset")
      return { data: rpc.data, error: rpc.error }
    },
  },
}))

import { GET } from "@/app/api/ufc-set-progress/route"

// Re-pinned 2026-11-14: a wallet that owns NOTHING now asks whether RPC ever
// walked it (lib/sets/set-progress-wallet.ts). These fixtures' premise is an
// INDEXED wallet; the never-walked case is tested in set-progress-wallet-gate.test.ts.
vi.mock("@/lib/wallet-indexed", () => ({ walletIndexState: async () => ({ ok: true, indexed: true }) }))


const req = (u: string) => ({ nextUrl: new URL(u) }) as any

beforeEach(() => { rpc.data = {}; rpc.error = null; rpc.throws = false })

describe("GET /api/ufc-set-progress", () => {
  it("400s without a wallet", async () => {
    expect((await GET(req("https://t/api/ufc-set-progress"))).status).toBe(400)
  })

  it("returns the mapped set-progress shape for a wallet", async () => {
    rpc.data = { sets: [{ setId: "s1", setName: "Set 1", ownedPlays: 2, totalPlays: 5, missingPlays: 3, completionPct: 40 }] }
    const res = await GET(req("https://t/api/ufc-set-progress?wallet=0x0000000000000abc"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.totalSets).toBe(1)
    expect(body.sets[0].completionPct).toBe(40)
  })

  it("500s on an RPC error", async () => {
    rpc.error = { message: "db" }
    expect((await GET(req("https://t/api/ufc-set-progress?wallet=0x0000000000000abc"))).status).toBe(500)
  })

  it("400s when the wallet param is only whitespace (trimmed to empty)", async () => {
    const res = await GET(req("https://t/api/ufc-set-progress?wallet=%20%20"))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("wallet param required")
  })

  // 2026-12-24: re-pinned. The cost used to be a sum of FMV passed through from the RPC; it is now the live Aptos asks.
  const lacking = (missing: unknown[], over: Record<string, unknown> = {}) => ({
    wallet: "0xRPC", resolvedAddress: "0xRESOLVED", generatedAt: "2026-01-01T00:00:00Z", asksCurrent: true,
    sets: [{ setId: "s1", setName: "Set 1", setTier: "CHAMPION", ownedPlays: 3, totalPlays: 3 + missing.length, missingPlays: missing.length, completionPct: 60, estimatedCostToComplete: 250, missing }],
    ...over,
  })
  const A = { editionKey: "FIGHTER A/1", playerName: "Fighter A", tier: "contender", fmvUsd: 12, lowAskUsd: 1.1, thumbnailUrl: "https://ipfs.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG" }
  const B = { ...A, editionKey: "B", playerName: "Fighter B", lowAskUsd: 2.2 }
  const NOBODY = { editionKey: null, playerName: null, tier: null, fmvUsd: 90, lowAskUsd: null, thumbnailUrl: null }
  const setFor = async (data: unknown) => { rpc.data = data; return (await (await GET(req("https://t/api/ufc-set-progress?wallet=0x0000000000000abc"))).json()) }

  it("names each missing Moment, links to its page, and costs the set from live asks", async () => {
    const body = await setFor(lacking([A, B]))
    expect(body).toMatchObject({ wallet: "0xRPC", resolvedAddress: "0xRESOLVED", generatedAt: "2026-01-01T00:00:00Z" })
    const s = body.sets[0]
    expect(s).toMatchObject({ totalMissingCost: 3.3, unpricedMissingCount: 0, listedCount: 2, lowestSingleAsk: 1.1, tier: "almost_there", asksEnriched: true })
    expect(s.missing[0]).toMatchObject({ playId: "FIGHTER A/1", playerName: "Fighter A", tier: "CONTENDER", fmv: 12, lowestAsk: 1.1, topshotUrl: "/ufc/edition/FIGHTER%20A%2F1" })
    expect(s.missing[0].thumbnailUrl).toMatch(/^\/api\/public\/ipfs-thumb\//)
  })

  it("a Moment nobody is selling is counted as unpriced, never priced at its FMV or $0", async () => {
    const s = (await setFor(lacking([A, NOBODY]))).sets[0]
    expect(s).toMatchObject({ totalMissingCost: 1.1, unpricedMissingCount: 1, listedCount: 1 })
    expect(s.tier).not.toBe("almost_there")
    expect(s.missing[1]).toMatchObject({ playerName: "—", tier: "FANDOM", lowestAsk: null, thumbnailUrl: null, topshotUrl: "" })
    expect((await setFor(lacking([NOBODY]))).sets[0]).toMatchObject({ totalMissingCost: null, unpricedMissingCount: 1, tier: "unpriced" })
  })

  it("a stale listings book prices nothing", async () => {
    for (const asksCurrent of [false, undefined]) {
      const s = (await setFor(lacking([A, B], { asksCurrent }))).sets[0]
      expect(s).toMatchObject({ totalMissingCost: null, lowestSingleAsk: null, tier: "unpriced", asksEnriched: false })
      expect(s.missing[0].lowestAsk).toBeNull()
    }
  })

  it("classifies complete / in-progress / not-started sets across the summary counts", async () => {
    rpc.data = {
      sets: [
        { setId: "done", setName: "Done", ownedPlays: 3, totalPlays: 3, missingPlays: 0, completionPct: 100 },
        { setId: "wip", setName: "WIP", ownedPlays: 1, totalPlays: 4, missingPlays: 3, completionPct: 25 },
        { setId: "none", setName: "None", ownedPlays: 0, totalPlays: 5, missingPlays: 5, completionPct: 0 },
      ],
    }
    const body = await (await GET(req("https://t/api/ufc-set-progress?wallet=0x0000000000000abc"))).json()
    expect(body.totalSets).toBe(3)
    expect(body.completeSets).toBe(1) // tier === "complete" at 100% / 0 missing
    expect(body.inProgressSets).toBe(1) // owned>0 && <100%
    expect(body.notStartedSets).toBe(1) // owned===0
  })

  it("returns an empty set list when the RPC yields no sets array (data null / non-array)", async () => {
    rpc.data = null
    const res = await GET(req("https://t/api/ufc-set-progress?wallet=0x0000000000000abc"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.totalSets).toBe(0)
    expect(body.sets).toEqual([])
    // falls back to the request wallet + a generated timestamp
    expect(body.wallet).toBe("0x0000000000000abc")
    expect(typeof body.generatedAt).toBe("string")
  })

  it("500s (fatal catch) when the RPC call throws rather than returning an error", async () => {
    rpc.throws = true
    const res = await GET(req("https://t/api/ufc-set-progress?wallet=0x0000000000000abc"))
    expect(res.status).toBe(500)
    // The driver message must NOT be published — lib/api-error.ts classifies it.
    expect((await res.json()).error).not.toContain("connection reset")
  })

  // 2026-11-26: UFC lives on Flow and Aptos. An Aptos account address reaches the RPC as itself
  // (lowercased), never through the Flow username gate.
  describe("an Aptos account address", () => {
    const APT = "0x" + "AB".repeat(32)
    it("is passed to the RPC lowercased and its holdings map like any wallet", async () => {
      const seen: any[] = []
      const orig = (await import("@/lib/supabase")).supabaseAdmin as any
      const prev = orig.rpc
      orig.rpc = async (_fn: string, args: any) => { seen.push(args); return { data: { sets: [{ setId: "s1", setName: "UFC 290", totalPlays: 2, ownedPlays: 1 }] }, error: null } }
      try {
        const res = await GET(req("http://x/api/ufc-set-progress?wallet=" + APT))
        expect(res.status).toBe(200)
        expect(seen[0]).toEqual({ p_wallet: APT.toLowerCase() })
      } finally { orig.rpc = prev }
    })
    it("owning nothing is 'not indexed' (409), never 0% of every set", async () => {
      rpc.data = { sets: [{ setId: "s1", setName: "UFC 290", totalPlays: 2, ownedPlays: 0 }] }
      const res = await GET(req("http://x/api/ufc-set-progress?wallet=" + APT))
      expect(res.status).toBe(409)
      const body = await res.json()
      expect(body.code).toBe("wallet_not_indexed")
      expect(body.error).toMatch(/Aptos/)
    })
  })
})
