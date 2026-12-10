import { describe, it, expect, vi, beforeEach } from "vitest"

// POST /api/candy/wallet-refresh — the anon live read behind a pasted Candy Wallet address.

const state = { result: null as any, throws: false, calls: 0, ready: true, logged: [] as any[], warmed: [] as any[], warmOk: true }

vi.mock("@/lib/profile/warm-wallet", () => ({
  warmWalletDeep: async (base: string, token: string, wallet: string, context: string) => {
    state.warmed.push({ base, token, wallet, context })
    return state.warmOk ? { dispatched: true, path: "/api/wallet-backfill-candy" } : { dispatched: false, reason: "http_error" }
  },
}))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { rpc: async (_n: string, args: any) => { state.logged.push(args); return { data: null, error: null } } },
}))
vi.mock("@/lib/candy/refresh-wallet", () => ({
  refreshCandyWallet: async (_db: any, wallet: string, opts: any) => {
    state.calls++
    if (state.throws) throw new Error("boom")
    return { ...state.result, _wallet: wallet, _opts: opts }
  },
}))
vi.mock("@/lib/chains/solana/normalize", () => ({ candyDiscoveryReady: () => state.ready, CANDY_MLB_SLUG: "candy_mlb" }))

import { POST } from "@/app/api/candy/wallet-refresh/route"

const okResult = {
  complete: true, found: 12, written: 12, retired: 2, ghosts_purged: 1, retire_error: null,
  walk_error: null, write_errors: [], escrow_listed_error: null,
}
let ip = 0
const req = (body: any, headers: Record<string, string> = {}) =>
  ({ headers: new Headers({ "x-forwarded-for": `10.0.0.${++ip}`, ...headers }), json: async () => body }) as any
// Distinct valid base58 wallets so the per-wallet cooldown does not couple tests.
// Base58 has no 0, O, I or l — build the varying tail from the alphabet itself.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
const wallet = (n: number) => "9" + "A".repeat(41) + B58[Math.floor(n / B58.length) % B58.length] + B58[n % B58.length]

beforeEach(() => {
  state.result = okResult
  state.throws = false
  state.calls = 0
  state.ready = true
  state.logged = []
  state.warmed = []
  state.warmOk = true
  process.env.INGEST_SECRET_TOKEN = "tok"
})

describe("POST /api/candy/wallet-refresh", () => {
  it("400s a Flow address without walking — a Candy key is base58, never 0x", async () => {
    const res = await POST(req({ wallet: "0x0b2a3299cc857e29" }))
    expect(res.status).toBe(400)
    expect(state.calls).toBe(0)
  })

  it("walks the wallet VERBATIM (case kept) with retirement on, and reports completeness", async () => {
    const w = "99UgF7Tt4HPDpJ7mK63kvucts21mhymgWkzu1EjsLjAy"
    const res = await POST(req({ wallet: "  " + w + " " }))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j).toMatchObject({ ok: true, complete: true, found: 12, retired: 2 })
    expect(state.calls).toBe(1)
    expect(state.logged[0].p_extra.wallet).toBe(w)
    expect(state.logged[0].p_ok).toBe(true)
  })

  it("an incomplete walk answers complete:false (the tab then says it is showing the daily read) and logs ok:false", async () => {
    state.result = { ...okResult, complete: false, retired: null, walk_error: "DAS HTTP 502" }
    const res = await POST(req({ wallet: wallet(1) }))
    const j = await res.json()
    expect(j.complete).toBe(false)
    expect(state.logged[0].p_ok).toBe(false)
    expect(state.logged[0].p_error).toMatch(/502/)
  })

  it("a second search of the same wallet within the cooldown does not re-walk", async () => {
    const w = wallet(2)
    await POST(req({ wallet: w }))
    const res = await POST(req({ wallet: w }))
    expect((await res.json()).skipped).toBe("fresh")
    expect(state.calls).toBe(1)
  })

  it("an incomplete walk does NOT start the cooldown — the reader can retry", async () => {
    state.result = { ...okResult, complete: false }
    const w = wallet(3)
    await POST(req({ wallet: w }))
    await POST(req({ wallet: w }))
    expect(state.calls).toBe(2)
  })

  it("rate-limits one client", async () => {
    const h = { "x-forwarded-for": "203.0.113.9" }
    let last: any
    for (let i = 0; i < 7; i++) last = await POST(req({ wallet: wallet(10 + i) }, h))
    expect(last.status).toBe(429)
  })

  it("a walk that throws is a 503, never an empty answer", async () => {
    state.throws = true
    const res = await POST(req({ wallet: wallet(4) }))
    expect(res.status).toBe(503)
  })

  // 2026-12-09: a wallet too big for one request was re-walked from page 1 on every retry and never completed.
  describe("a walk stopped by the time budget continues in the background", () => {
    const budget = { ...okResult, complete: false, retired: null, walk_error: "time budget reached before the last page" }

    it("hands the wallet (verbatim) to the gated long walk and says so", async () => {
      state.result = budget
      const w = wallet(40)
      const j = await (await POST(req({ wallet: w }))).json()
      expect(j).toMatchObject({ ok: true, complete: false, continuing: true })
      expect(state.warmed).toEqual([expect.objectContaining({ wallet: w, token: "tok" })])
    })

    it("a search while the background walk runs does not walk again", async () => {
      state.result = budget
      const w = wallet(41)
      await POST(req({ wallet: w }))
      const j = await (await POST(req({ wallet: w }))).json()
      expect(j).toMatchObject({ ok: true, complete: false, continuing: true })
      expect(state.calls).toBe(1)
    })

    it("a dispatch that fails does not claim continuing, and the next search walks again", async () => {
      state.result = budget
      state.warmOk = false
      const w = wallet(42)
      const j = await (await POST(req({ wallet: w }))).json()
      expect(j.continuing).toBeUndefined()
      await POST(req({ wallet: w }))
      expect(state.calls).toBe(2)
    })

    it("an escrow read stopped by the budget continues too", async () => {
      state.result = { ...okResult, complete: false, retired: null, escrow_listed_error: "incomplete: time budget reached" }
      const j = await (await POST(req({ wallet: wallet(43) }))).json()
      expect(j.continuing).toBe(true)
    })

    it("a DAS failure is NOT continued — a second walk would fail the same way", async () => {
      state.result = { ...okResult, complete: false, retired: null, walk_error: "DAS HTTP 502" }
      const j = await (await POST(req({ wallet: wallet(44) }))).json()
      expect(j.continuing).toBeUndefined()
      expect(state.warmed.length).toBe(0)
    })

    it("a complete walk is never continued", async () => {
      const j = await (await POST(req({ wallet: wallet(45) }))).json()
      expect(j.continuing).toBeUndefined()
      expect(state.warmed.length).toBe(0)
    })

    it("without the ingest token nothing is dispatched and the answer does not claim it", async () => {
      delete process.env.INGEST_SECRET_TOKEN
      state.result = budget
      const j = await (await POST(req({ wallet: wallet(46) }))).json()
      expect(j.continuing).toBeUndefined()
      expect(state.warmed.length).toBe(0)
    })
  })
})
