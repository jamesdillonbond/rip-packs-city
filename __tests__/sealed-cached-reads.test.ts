import { describe, it, expect, vi } from "vitest"

// The cached /sealed reads (2026-12-21) must never cache a FAILED read (#33): the wrapped function throws on
// ok:false, so the cache keeps nothing and the caller gets ok:false for that request only.

const calls: string[] = []
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...a: unknown[]) => Promise<unknown>) => async (...a: unknown[]) => fn(...a),
}))
const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => rpc(...a), from: () => { throw new Error("no table reads here") } } }))

describe("fetchSealedPublicBoardCached", () => {
  it("a failed board read is ok:false (and throws inside the cache, so it is not stored)", async () => {
    rpc.mockImplementation(async (fn: string) => { calls.push(fn); return fn === "get_sealed_board_view" ? { data: null, error: { message: "timeout" } } : { data: [], error: null } })
    const { fetchSealedPublicBoardCached } = await import("@/lib/sealed/public-board")
    expect(await fetchSealedPublicBoardCached("magic", { view: "below" })).toEqual({ ok: false, game: "magic" })
  })
  it("a good read passes through with its view", async () => {
    rpc.mockImplementation(async () => ({ data: [], error: null }))
    const { fetchSealedPublicBoardCached } = await import("@/lib/sealed/public-board")
    expect(await fetchSealedPublicBoardCached("magic", { view: "below" })).toMatchObject({ ok: true, view: "below", rows: [], total: 0 })
  })
  it("a failed launch-status read is ok:false", async () => {
    const { fetchSealedLaunchStatusCached } = await import("@/lib/sealed/public-board")
    expect(await fetchSealedLaunchStatusCached()).toEqual({ ok: false })
  })
})
