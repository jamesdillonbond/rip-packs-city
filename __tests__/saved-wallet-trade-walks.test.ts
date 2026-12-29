import { describe, it, expect, beforeEach } from "vitest"
import { existsSync } from "node:fs"
import { TRADE_WALK_PATH, dispatchSavedWalletTradeWalks } from "@/lib/chains/flow/saved-wallet-trade-walks"

const ORIGIN = "https://www.rippackscity.com"
const db = (rows: unknown, error: { message: string } | null = null) => {
  const calls: Array<{ name: string; args: unknown }> = []
  return { calls, rpc: async (name: string, args: unknown) => (calls.push({ name, args }), { data: rows, error }) }
}
const answering = (status: number | Error) => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    if (status instanceof Error) throw status
    return { ok: status < 400, status } as Response
  }) as unknown as typeof fetch
  return { calls, f }
}

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "tok"
})

describe("dispatchSavedWalletTradeWalks", () => {
  it("sends the one collection's ordinary walk, skipping what is cached, with a bound on the wait", async () => {
    const d = db([{ wallet: "0xa", collection_slug: "nba_top_shot" }, { wallet: "0xb", collection_slug: "nfl_all_day" }])
    const { calls, f } = answering(202)
    const r = await dispatchSavedWalletTradeWalks(d, ORIGIN, { fetchImpl: f })
    expect(d.calls).toEqual([{ name: "claim_saved_wallet_trade_walks", args: { p_limit: 3 } }])
    expect(calls.map((c) => c.url)).toEqual([`${ORIGIN}/api/wallet-backfill`, `${ORIGIN}/api/wallet-backfill-allday`])
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ wallet: "0xa", skip_cached: true })
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal)
    expect(r).toEqual({ ok: true, claimed: 2, dispatched: 2, unanswered: 0, errors: [] })
  })

  it("nobody traded: a clean run that sends nothing", async () => {
    const { calls, f } = answering(202)
    expect(await dispatchSavedWalletTradeWalks(db([]), ORIGIN, { fetchImpl: f })).toMatchObject({ ok: true, claimed: 0 })
    expect(calls.length).toBe(0)
  })

  it("a failed claim, a refused walk and a thrown request are each not ok, never a quiet zero", async () => {
    const one = [{ wallet: "0xa", collection_slug: "nba_top_shot" }]
    expect(await dispatchSavedWalletTradeWalks(db(null, { message: "boom" }), ORIGIN)).toMatchObject({ ok: false, errors: ["claim: boom"] })
    expect(await dispatchSavedWalletTradeWalks(db(one), ORIGIN, { fetchImpl: answering(401).f })).toMatchObject({ ok: false, dispatched: 0, errors: ["nba_top_shot 0xa: HTTP 401"] })
    expect(await dispatchSavedWalletTradeWalks(db(one), ORIGIN, { fetchImpl: answering(new Error("refused")).f })).toMatchObject({ ok: false, dispatched: 0, unanswered: 0 })
    expect(await dispatchSavedWalletTradeWalks(db([{ wallet: "0xa", collection_slug: "panini_blockchain" }]), ORIGIN)).toMatchObject({ ok: false })
  })

  it("a walk that outlives the wait was sent: counted apart from an answered one, and not an error", async () => {
    const t = Object.assign(new Error("timed out"), { name: "TimeoutError" })
    expect(await dispatchSavedWalletTradeWalks(db([{ wallet: "0xa", collection_slug: "nfl_all_day" }]), ORIGIN, { fetchImpl: answering(t).f })).toEqual({ ok: true, claimed: 1, dispatched: 0, unanswered: 1, errors: [] })
  })

  it("no token: refuses BEFORE claiming, so no wallet's hour is spent", async () => {
    delete process.env.INGEST_SECRET_TOKEN
    const d = db([{ wallet: "0xa", collection_slug: "nba_top_shot" }])
    expect((await dispatchSavedWalletTradeWalks(d, ORIGIN)).ok).toBe(false)
    expect(d.calls.length).toBe(0)
  })

  it("every path is a route that exists", () => {
    const paths = Object.values(TRADE_WALK_PATH)
    expect(paths.length).toBe(4)
    for (const p of paths) expect(existsSync(`app${p}/route.ts`), p).toBe(true)
  })
})
