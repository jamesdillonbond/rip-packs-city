// Two kept answers that carry a claim and are read at request time (the packs route, the holdings route, the
// concierge) must not be served at any age. `unstable_cache` hands a request-time caller a stale value and refreshes
// behind it; the mock below does exactly that. 2026-12-28, audit item 33.
import { beforeEach, describe, expect, it, vi } from "vitest"

const store = vi.hoisted(() => ({ value: undefined as unknown, reads: 0 }))
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (k: string) => Promise<unknown>) => async (k: string) =>
    store.value === undefined ? (store.value = await fn(k)) : store.value,
}))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { rpc: () => { store.reads += 1; return Promise.resolve({ data: null, error: { message: "no answer" } }) } },
}))

import { CANDY_PACK_VALUE_MAX_AGE_MS, readCandyPackPulls } from "@/lib/candy/pack-pull-server"
import { readIssuePacks } from "@/lib/candy/issue-packs-server"
import { STREETBALL_MAX_AGE_MS, readStreetballSummary } from "@/lib/flow-items/streetball"

beforeEach(() => { store.value = undefined; store.reads = 0; vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}) })

describe("a kept answer past its age is read again, never served", () => {
  it("Candy single-comic packs: young is served without a read; old is not served when the read fails", async () => {
    store.value = { packs: [{ setSlug: "x" }], readAt: Date.now() - 60_000 }
    expect(await readIssuePacks()).toEqual([{ setSlug: "x" }])
    expect(store.reads).toBe(0)
    store.value = { packs: [{ setSlug: "x" }], readAt: Date.now() - 3 * 60 * 60_000 }
    expect(await readIssuePacks()).toBeNull()
    expect(store.reads).toBe(1)
  })
  it("Candy pack values: an old answer is not served when the read fails", async () => {
    store.value = { pulls: {}, readAt: Date.now() - CANDY_PACK_VALUE_MAX_AGE_MS - 1000 }
    expect(await readCandyPackPulls({ setSlug: undefined, db: { from: () => ({ select: () => ({ in: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) } })).toEqual({ ok: false, packs: null })
    expect(store.reads).toBe(1)
  })
  it("Streetball: young is served as it is; old waits for the chain, and says so when the chain does not answer", async () => {
    const young = { readAt: new Date(Date.now() - 60_000).toISOString() }
    store.value = young
    expect(await readStreetballSummary()).toEqual({ ok: true, value: young })
    store.value = { readAt: new Date(Date.now() - STREETBALL_MAX_AGE_MS - 1000).toISOString() }
    const f = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))
    expect((await readStreetballSummary()).ok).toBe(false)
    expect(f).toHaveBeenCalled()
  })
})
