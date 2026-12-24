// app/api/public/insights/pinnacle-set-locks/route.ts — the wallet is validated before any read, a wallet's answer is
// never shared by a cache, and a failed read is an outage, never "no set qualifies".
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ fetchSetLocks: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { tag: "db" }, supabase: {} }))
vi.mock("@/lib/pinnacle/set-locks", () => ({ fetchSetLocks: h.fetchSetLocks }))

import { GET } from "@/app/api/public/insights/pinnacle-set-locks/route"

const W = "0x0123456789abcdef"
const get = (q = "") => GET(new Request(`http://t/api/public/insights/pinnacle-set-locks${q}`) as never)

beforeEach(() => {
  h.fetchSetLocks.mockReset()
  h.fetchSetLocks.mockResolvedValue({ events: [{ id: "e" }], listings_seen_at: "2026-12-24T13:45:00Z", wallet_indexed: null })
})

describe("GET /api/public/insights/pinnacle-set-locks", () => {
  it("answers without a wallet, cacheable for five minutes", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=300")
    expect(h.fetchSetLocks).toHaveBeenCalledWith({ tag: "db" }, { wallet: null })
    expect(await res.json()).toMatchObject({ events: [{ id: "e" }], meta: { listings_seen_at: "2026-12-24T13:45:00Z", wallet_indexed: null } })
  })
  it("reads for a wallet and never lets a cache share it", async () => {
    const res = await get(`?wallet=${W}`)
    expect(h.fetchSetLocks).toHaveBeenCalledWith({ tag: "db" }, { wallet: W })
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
  })
  it.each(["?wallet=trevor", "?wallet=0x123"])("rejects %s before reading anything", async (q) => {
    expect((await get(q)).status).toBe(400)
    expect(h.fetchSetLocks).not.toHaveBeenCalled()
  })
  it("a failed read is not a 200", async () => {
    h.fetchSetLocks.mockRejectedValue(new Error("boom"))
    expect((await get()).status).toBeGreaterThanOrEqual(500)
  })
})
