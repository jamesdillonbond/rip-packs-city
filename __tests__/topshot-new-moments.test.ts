// 2026-12-30: between a big wallet's walks, the Moments that just arrived are read by id. What may be written, and when.
import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ claim: vi.fn(), release: vi.fn(), upsert: vi.fn(), cards: vi.fn() }))
vi.mock("@/lib/chains/flow/flow", () => ({ default: { query: vi.fn() } }))
vi.mock("@/lib/wallet-backfill-lock", () => ({ claimPipelineLockDetailed: m.claim, releasePipelineLock: m.release, walletBackfillLockKey: (s: string, w: string) => `${s}:${w}` }))
vi.mock("@/lib/chains/flow/wmc-chunk-upsert", () => ({
  newChunkTally: () => ({ chunkErrors: 0 }),
  chunkFailureError: (t: { chunkErrors: number }) => (t.chunkErrors ? "lost" : null),
  upsertWmcChunkWithRetry: m.upsert,
}))
vi.mock("@/lib/wallet/saved-card-refresh", () => ({ refreshSavedCardsForWallet: m.cards }))

import { MAX_NEW_IDS, TOPSHOT_UUID, addNewTopShotMoments } from "@/lib/chains/flow/topshot-new-moments"

const W = "0xf77bf547fccf6656"
const meta = { player: "Herbert Jones", setName: "Base Set", series: "3", serial: "10102", playID: "2500", setID: "73" }
function db(error: string | null = null) {
  const rpcs: Array<[string, Record<string, unknown>]> = []
  return { rpcs, rpc: async (n: string, a: Record<string, unknown>) => { rpcs.push([n, a]); return { data: null, error: error ? { message: error } : null } } }
}
const held = async () => meta
const sleep = async () => {}

beforeEach(() => {
  vi.clearAllMocks()
  m.claim.mockResolvedValue({ claimed: true, reason: "claimed" })
  m.upsert.mockImplementation(async (rows: unknown[]) => rows.length)
  m.cards.mockResolvedValue({ owners: 1, refreshed: 1, error: null })
})

describe("addNewTopShotMoments", () => {
  it("writes what the wallet's collection hands back, names it, lists it as new and refreshes the card", async () => {
    const d = db()
    expect(await addNewTopShotMoments(d, W, ["5", "5", "6"], { read: held, sleep })).toEqual({ added: 2, gone: 0, busy: false, errors: [] })
    const rows = m.upsert.mock.calls[0][0] as Array<Record<string, unknown>>
    expect(rows.map((r) => r.moment_id).sort()).toEqual(["5", "6"])
    expect(rows[0]).toMatchObject({ wallet_address: W, collection_id: TOPSHOT_UUID, edition_key: "73:2500", serial_number: 10102, series_number: 3, fmv_usd: null })
    expect(d.rpcs.map(([n]) => n)).toEqual(["backfill_wmc_metadata_from_editions", "record_binder_arrivals"])
    expect(d.rpcs[0][1]).toEqual({ p_wallet_address: W, p_collection_id: TOPSHOT_UUID })
    expect(d.rpcs[1][1]).toMatchObject({ p_wallet: W, p_collection_id: TOPSHOT_UUID })
    expect(m.cards).toHaveBeenCalledWith(W, 2, d)
    expect(m.release).toHaveBeenCalledTimes(1)
  })
  it("a Moment the wallet no longer holds is never written, whatever the event said", async () => {
    const read = async (_w: string, id: string) => { if (id === "6") throw new Error("[Error Code: 1101] error: panic: no nft"); return meta }
    expect(await addNewTopShotMoments(db(), W, ["5", "6"], { read, sleep })).toMatchObject({ added: 1, gone: 1, errors: [] })
    expect((m.upsert.mock.calls[0][0] as Array<{ moment_id: string }>).map((r) => r.moment_id)).toEqual(["5"])
    m.upsert.mockClear()
    const none = db()
    expect(await addNewTopShotMoments(none, W, ["6"], { read, sleep })).toMatchObject({ added: 0, gone: 1 })
    expect(m.upsert).not.toHaveBeenCalled()
    expect(none.rpcs).toEqual([])
  })
  it("a read that failed is an error, not a Moment that left", async () => {
    const read = async () => { throw new Error("HTTP 503") }
    expect(await addNewTopShotMoments(db(), W, ["5"], { read, sleep })).toMatchObject({ added: 0, gone: 0, errors: ["5: HTTP 503"] })
    expect(m.release).toHaveBeenCalledTimes(1)
  })
  it("waits for a running walk, and writes nothing while one holds the lock", async () => {
    m.claim.mockResolvedValueOnce({ claimed: false, reason: "in_progress" })
    expect((await addNewTopShotMoments(db(), W, ["5"], { read: held, sleep })).added).toBe(1)
    m.claim.mockResolvedValue({ claimed: false, reason: "in_progress" })
    m.upsert.mockClear(); m.release.mockClear()
    expect(await addNewTopShotMoments(db(), W, ["5"], { read: held, sleep })).toEqual({ added: 0, gone: 0, busy: true, errors: [] })
    expect(m.upsert).not.toHaveBeenCalled()
    expect(m.release).not.toHaveBeenCalled()
    m.claim.mockClear()
    await addNewTopShotMoments(db(), W, ["5"], { read: held, sleep, waitMs: 10_000 })
    expect(m.claim).toHaveBeenCalledTimes(3)
    m.claim.mockClear()
    await addNewTopShotMoments(db(), W, ["5"], { read: held, sleep, waitMs: -5 })
    expect(m.claim).toHaveBeenCalledTimes(1)
  })
  it("a bulk move is left to the walk", async () => {
    expect((await addNewTopShotMoments(db(), W, Array.from({ length: MAX_NEW_IDS + 1 }, (_, i) => String(i)), { read: held, sleep })).added).toBe(0)
    expect(m.claim).not.toHaveBeenCalled()
  })
  it("a lost write and a failed follow-up are named", async () => {
    expect((await addNewTopShotMoments(db("down"), W, ["5"], { read: held, sleep })).errors).toEqual(["names: down", "arrivals: down"])
    m.upsert.mockImplementation(async (_r: unknown, _p: string, t: { chunkErrors: number }) => { t.chunkErrors = 1; return 0 })
    const d = db()
    expect((await addNewTopShotMoments(d, W, ["5"], { read: held, sleep })).errors).toEqual(["lost"])
    expect(d.rpcs).toEqual([])
  })
})
